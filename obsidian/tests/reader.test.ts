import assert from "node:assert/strict";
import { test } from "node:test";
import { readSnapshot, ReportRefresh, type ReportAdapter } from "../src/reader.ts";
import { entry, reportPath } from "./fixtures.ts";

function adapter(data: Record<string, string | Error>): ReportAdapter {
  return {
    async exists(path) { return Object.keys(data).some((key) => key.startsWith(path + "/")); },
    async list(path) {
      const children = Object.keys(data).filter((key) => key.startsWith(path + "/"));
      return {
        files: children.filter((key) => !key.slice(path.length + 1).includes("/")),
        folders: [...new Set(children.filter((key) => key.slice(path.length + 1).includes("/"))
          .map((key) => path + "/" + key.slice(path.length + 1).split("/")[0]))],
      };
    },
    async read(path) {
      const value = data[path];
      if (value instanceof Error) throw value;
      return value;
    },
  };
}

test("scanner reads nested reports while ignoring unrelated vault files", async () => {
  const data = adapter({
    [reportPath]: JSON.stringify(entry("failed")),
    "envstatus/workstation/dotfiles/notes.md": "not a report",
    "envstatus/workstation/dotfiles/deeper/example.jsonl": "not a report",
    "private/note.md": "never read",
  });
  const snapshot = await readSnapshot(data, "envstatus");
  assert.equal(snapshot.machines.length, 1);
  assert.equal(snapshot.machines[0].files.length, 1);
  assert.equal(snapshot.machines[0].status, "failed");
});

test("one unavailable report does not hide other machines", async () => {
  const data = adapter({
    [reportPath]: new Error("not hydrated"),
    "envstatus/laptop/dotfiles/base.jsonl": JSON.stringify(entry("passed", { machine_id: "laptop" })),
  });
  const snapshot = await readSnapshot(data, "envstatus");
  assert.equal(snapshot.machines.length, 2);
  assert.equal(snapshot.machines.find((machine) => machine.name === "workstation")?.status, "unknown");
  assert.equal(snapshot.machines.find((machine) => machine.name === "laptop")?.status, "passed");
});

test("missing report folders have an explicit empty state", async () => {
  const snapshot = await readSnapshot(adapter({}), "envstatus");
  assert.equal(snapshot.folderMissing, true);
  assert.deepEqual(snapshot.machines, []);
});

test("directory read failures are surfaced rather than appearing as a healthy empty dashboard", async () => {
  const data = adapter({ [reportPath]: "" });
  data.list = async () => { throw new Error("permission denied"); };
  const snapshot = await readSnapshot(data, "envstatus");
  assert.equal(snapshot.warnings.length, 1);
  assert.match(snapshot.warnings[0], /Could not list envstatus/);
});

test("an unreadable directory affects only its machine and never hides a known failure", async () => {
  const data = adapter({
    [reportPath]: JSON.stringify(entry()),
    "envstatus/workstation/tools/base.jsonl": "",
    "envstatus/other/dotfiles/base.jsonl": JSON.stringify(entry("passed", { machine_id: "other" })),
  });
  const list = data.list;
  let blocked = "envstatus/workstation/tools";
  data.list = async path => {
    if (path === blocked) throw new Error("unavailable");
    return list(path);
  };
  const scan = () => readSnapshot(data, "envstatus");
  const partial = await scan();
  assert.deepEqual(partial.machines.map(m => [m.name, m.status]), [["other", "passed"], ["workstation", "unknown"]]);
  assert.equal(partial.warnings.length, 1);
  data.read = async () => JSON.stringify(entry("failed"));
  assert.equal((await scan()).machines[1].status, "failed");
  blocked = "envstatus/workstation";
  const missing = (await scan()).machines[1];
  assert.equal(missing.name, "workstation");
  assert.equal(missing.status, "unknown");
  assert.equal(missing.files.length, 0);
});

test("overlapping refreshes publish each completed scan and coalesce the next read", async () => {
  const data = adapter({});
  const reads: string[] = [];
  const published: boolean[] = [];
  let release!: (exists: boolean) => void;
  data.exists = path => {
    reads.push(path);
    return new Promise(resolve => { release = resolve; });
  };
  const reports = new ReportRefresh(data, snapshot => published.push(snapshot.folderMissing));
  const first = reports.refresh("envstatus");
  const next = reports.refresh("envstatus");
  reports.refresh("envstatus");
  assert.equal(reads.length, 1);
  release(false);
  await first;
  assert.deepEqual(published, [true]);
  assert.equal(reads.length, 2);
  release(true);
  await next;
  assert.deepEqual(published, [true, false]);
  assert.equal(reads.length, 2);
});

test("switching folders discards old results and unloading cancels pending work", async () => {
  const reads: string[] = [];
  const published: string[] = [];
  const data = adapter({});
  data.exists = async path => { reads.push(path); return false; };
  const reports = new ReportRefresh(data, (_, folder) => published.push(folder));
  reports.refresh("old");
  reports.refresh("transient");
  await reports.refresh("new");
  assert.deepEqual(published, ["new"]);
  const pending = reports.refresh("new");
  reports.refresh("next");
  reports.stop();
  await pending;
  assert.deepEqual(reads, ["old", "new", "new"]);
  assert.deepEqual(published, ["new"]);
});
