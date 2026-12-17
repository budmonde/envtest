import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { Dashboard } from "../src/dashboard.ts";
import { failureText, type TestActions, type TestContext } from "../src/digest.ts";
import { groupMachines, parseHistory, reportIdentity, type CheckStatus, type ReportFile } from "../src/model.ts";
import { entry, reportPath } from "./fixtures.ts";

function result(machine: string, repo: string, suite: string, name: string, status: CheckStatus) {
  const data = entry(status, { machine_id: machine, repository: repo, suite });
  const check = data.result.checks[0];
  check.identifier = name;
  if (check.issues.length) check.issues[0].diagnostic = name + " failed\n<img src=x>";
  Object.assign(check, { duration_seconds: 0.125 });
  const identity = reportIdentity(`envstatus/${machine}/${repo}/${suite}.jsonl`, "envstatus")!;
  return parseHistory(JSON.stringify(data), identity);
}

const dev = result("desktop", "tools", "dev", "python", "failed");
const base = result("desktop", "tools", "base", "python", "passed");
const docs = result("desktop", "notes", "default", "latex", "skipped");
const laptop = result("laptop", "tools", "dev", "python", "error");

function counts(parent: Element) {
  return [...parent.querySelector(".envstatus-counts")!.querySelectorAll(".envstatus-tally")]
    .map(el => el.getAttribute("aria-label"));
}

function open(...files: ReportFile[]) {
  return openWithActions(undefined, ...files);
}

function openWithActions(actions: TestActions | undefined, ...files: ReportFile[]) {
  const { document, window } = parseHTML("<html><body><main></main></body></html>");
  const container = document.querySelector("main")!;
  const dashboard = new Dashboard(container, () => {}, actions);
  const update = (...files: ReportFile[]) => dashboard.update({
    machines: groupMachines(files), warnings: [], folderMissing: false,
  }, "envstatus");
  update(...files);
  const tabs = () => [...container.querySelectorAll<HTMLElement>('[role="tab"]')];
  const node = (key: string) => {
    const item = container.querySelector<HTMLElement>(`[data-key="${key}"]`);
    assert.ok(item, "Missing tree item " + key);
    return item;
  };
  const pick = (key: string) => node(key).querySelector<HTMLElement>(".tree-item-self")!.click();
  const keydown = (element: HTMLElement, key: string) =>
    element.dispatchEvent(Object.assign(new window.Event("keydown", { bubbles: true }), { key }));
  const tree = container.querySelector('[role="tree"]')!;
  const digest = container.querySelector('[role="region"]')!;
  return { container, dashboard, update, tabs, tree, digest, node, pick, keydown };
}

test("failure text includes only the selected machine, test, observation and complete errors", () => {
  const file = result("desktop", "tools", "dev", "python", "failed");
  const report = file.report!;
  const check = report.checks[0];
  const context = { ...file, observedAt: report.observedAt, result: check };
  check.issues.push({ primitive: "paths", identifier: "binary", diagnostic: "Missing\n  expected path" });
  check.warnings.push({ primitive: "commands", identifier: "other", diagnostic: "Unrelated warning" });
  assert.equal(failureText(context), [
    "Envtest · desktop · 2026-12-16T12:00:00Z",
    "tools / dev / python · Failed",
    "",
    "Issue / commands / version",
    "python failed\n<img src=x>",
    "",
    "Issue / paths / binary",
    "Missing\n  expected path",
  ].join("\n"));

  const error = { ...check, status: "error" as const, issues: [] };
  assert.equal(failureText({ ...context, result: error }),
    "Envtest · desktop · 2026-12-16T12:00:00Z\ntools / dev / python · Error\n\nNo diagnostic was recorded.");
});

test("vault actions receive only the latest readable check, run on click, and follow provider changes", () => {
  const identity = reportIdentity(reportPath, "envstatus")!;
  const data = [entry("failed"), entry("error")].map((value) => JSON.stringify(value)).join("\n");
  let enabled = true;
  const invocations: TestContext[] = [];
  const provider: TestActions = (context, container) => {
    if (!enabled || context.result.status !== "error") return;
    const button = container.ownerDocument.createElement("button");
    button.onclick = () => { invocations.push(context); };
    container.append(button);
  };
  const { digest, dashboard, pick, update } = openWithActions(provider, parseHistory(data, identity));
  const buttons = () => digest.querySelectorAll<HTMLButtonElement>(".envstatus-test-actions button");
  for (const key of ["dotfiles", "dotfiles/base", "dotfiles/base/python"]) {
    pick(key);
    assert.equal(buttons().length, 1);
    const nodes = digest.querySelectorAll<HTMLButtonElement>(".envstatus-point");
    nodes[0].click();
    assert.equal(buttons().length, 0);
    nodes[1].click();
  }
  assert.equal(invocations.length, 0);
  buttons()[0].click();
  assert.equal(invocations.length, 1);
  const { machine, repository, suite, path, observedAt, result } = invocations[0];
  assert.deepEqual([machine, repository, suite, path, observedAt], ["workstation", "dotfiles", "base", reportPath, entry().observed_at]);
  assert.equal(result.identifier, "python");
  assert.equal(result.status, "error");
  assert.equal(result.issues[0].diagnostic, "Expected Python 3.14");
  assert.equal("history" in result, false);
  enabled = false;
  dashboard.refreshActions();
  assert.equal(buttons().length, 0);
  enabled = true;
  dashboard.refreshActions();
  assert.equal(buttons().length, 1);
  update(parseHistory(data + "\n{partial", identity));
  assert.equal(buttons().length, 0);
  update(parseHistory(JSON.stringify(entry("passed")), identity));
  assert.equal(buttons().length, 0);
  assert.equal(invocations.length, 1);
});

test("repository and suite rows count failing checks and individual warnings across filters and refreshes", () => {
  const warned = result("desktop", "tools", "base", "git", "passed");
  const broken = result("desktop", "tools", "node", "npm", "error");
  const warning = { primitive: "path", identifier: "git", diagnostic: "Unexpected executable" };
  warned.report!.checks[0].warnings.push(warning, { ...warning, diagnostic: "Multiple versions" });
  broken.report!.checks[0].warnings.push({ ...warning, identifier: "npm" });
  const { dashboard, node, digest, update, keydown } = open(warned, dev, broken, docs, laptop);
  const totals = (key: string) => [...node(key).querySelector(".envstatus-row")!
    .querySelectorAll(".envstatus-tally")].map((el) => el.textContent);

  assert.deepEqual(totals("tools"), ["2", "3"]);
  assert.deepEqual(totals("tools/base"), ["0", "2"]);
  assert.deepEqual(totals("tools/dev"), ["1", "0"]);
  assert.deepEqual(totals("tools/node"), ["1", "1"]);
  assert.deepEqual(totals("notes"), ["0", "0"]);
  assert.deepEqual(totals("tools/dev/python"), []);
  assert.match(node("tools/node").getAttribute("aria-label")!, /1 failure, 1 warning/);
  assert.deepEqual(counts(digest), ["2 failures", "1 passed", "3 warnings"]);
  assert.deepEqual([...digest.querySelectorAll(".envstatus-group")].map(counts), [
    ["0 failures", "1 passed", "2 warnings"],
    ["1 failure", "0 passed", "0 warnings"],
    ["1 failure", "0 passed", "1 warning"],
  ]);
  assert.equal(digest.querySelector(".envstatus-heading .envstatus-mark"), null);
  keydown(node("tools"), "ArrowLeft");
  assert.deepEqual(totals("tools"), ["2", "3"]);
  dashboard.filter("git", true);
  assert.deepEqual(totals("tools"), ["2", "3"]);
  assert.deepEqual(totals("tools/base"), ["0", "2"]);
  dashboard.filter("", false);
  update(base);
  assert.deepEqual(totals("tools"), ["0", "0"]);
  assert.match(node("tools").getAttribute("aria-label")!, /0 failures, 0 warnings/);
});

test("a machine with an unreadable directory cannot retain another machine's digest or actions", () => {
  const { container, dashboard, tabs, tree, digest } = openWithActions((_, box) => {
    box.appendChild(box.ownerDocument.createElement("button"));
  }, dev);
  const update = () => dashboard.update({
    machines: groupMachines([dev], new Set(["laptop"])), warnings: ["Could not list laptop"], folderMissing: false,
  }, "envstatus");
  update();
  assert.ok(digest.querySelector(".envstatus-test-actions button"));
  tabs()[1].click();
  assert.match(tabs()[1].textContent!, /Unknown/);
  assert.match(digest.textContent!, /Could not list reports for laptop/);
  assert.equal(digest.querySelector("button"), null);
  assert.equal(tree.childElementCount, 0);
  assert.match(container.querySelector(".envstatus-feedback")!.textContent!, /Could not list laptop/);
  tabs()[0].click();
  assert.match(digest.textContent!, /python failed/);
});

test("refreshes preserve the selected occurrence and its page while latest follows new reports", () => {
  const lines = Array.from({ length: 15 }, (_, i) => {
    const value = entry("failed");
    value.result.checks[0].issues[0].diagnostic = "Observation " + i;
    return JSON.stringify(value);
  });
  const file = () => parseHistory(lines.join("\n"), reportIdentity(reportPath, "envstatus")!);
  const { dashboard, digest, update } = openWithActions((_, box) => {
    box.appendChild(box.ownerDocument.createElement("button"));
  }, file());
  const historical = () => {
    assert.equal(digest.querySelector("pre")!.textContent, "Observation 2");
    assert.equal(digest.querySelectorAll(".envstatus-test-actions button").length, 0);
    assert.equal(digest.querySelectorAll(".envstatus-point")[2].getAttribute("aria-pressed"), "true");
  };
  digest.querySelector<HTMLButtonElement>(".envstatus-jump")!.click();
  digest.querySelectorAll<HTMLButtonElement>(".envstatus-point")[2].click();
  historical();
  update(file(), laptop);
  historical();
  dashboard.refreshActions();
  historical();
  lines.push(JSON.stringify(entry("error")));
  update(file(), laptop);
  historical();
  digest.querySelectorAll<HTMLButtonElement>(".envstatus-jump")[1].click();
  assert.ok(digest.querySelector(".envstatus-test-actions button"));
  lines.push(JSON.stringify(entry("passed")));
  update(file());
  assert.match(digest.querySelector(".envstatus-result")!.textContent!, /Passed/);
});

test("arrow keys follow visible columns after a clock change and actions stay on the last append", () => {
  const history = [entry("failed", { observed_at: "2026-12-16T12:04:00Z" }), entry("error")];
  const file = parseHistory(history.map(row => JSON.stringify(row)).join("\n"), reportIdentity(reportPath, "envstatus")!);
  const { digest, keydown } = openWithActions((_, box) => {
    box.appendChild(box.ownerDocument.createElement("button"));
  }, file);
  const points = digest.querySelectorAll<HTMLButtonElement>(".envstatus-point");
  const actions = () => digest.querySelector(".envstatus-test-actions button");
  assert.deepEqual([...points].map(point => point.dataset.status), ["error", "failed"]);
  assert.ok(actions());
  keydown(points[0], "ArrowRight");
  assert.equal(points[1].getAttribute("aria-pressed"), "true");
  assert.equal(actions(), null);
  keydown(points[1], "ArrowLeft");
  assert.equal(points[0].getAttribute("aria-pressed"), "true");
  assert.ok(actions());
  keydown(points[0], "End");
  assert.equal(points[1].getAttribute("aria-pressed"), "true");
  keydown(points[1], "Home");
  assert.equal(points[0].getAttribute("aria-pressed"), "true");
});

test("recipe order stays fixed in the tree and digest when failures change", () => {
  const first = result("desktop", "tools", "00-base", "git", "passed");
  const middle = result("desktop", "tools", "04-keyring", "keyring", "passed");
  const last = result("desktop", "tools", "30-agentic", "cli", "failed");
  const { tree, digest, node, update } = open(last, first, middle);
  const expected = ["00-base", "04-keyring", "30-agentic"];
  function checkOrder() {
    const suites = tree.querySelectorAll<HTMLElement>('[data-kind="suite"]');
    assert.deepEqual([...suites].map((item) => item.dataset.key), expected.map((name) => "tools/" + name));
    assert.deepEqual([...digest.querySelectorAll("h3")].map((heading) => heading.textContent), expected);
  }
  checkOrder();
  assert.equal(node("tools/30-agentic").getAttribute("aria-expanded"), "true");
  update(result("desktop", "tools", "04-keyring", "keyring", "failed"), first,
    result("desktop", "tools", "30-agentic", "cli", "passed"));
  checkOrder();
});

test("repository shows the whole digest, suite and test selections scope duplicate test names", () => {
  const { digest, node, pick, tabs } = open(dev, base, docs, laptop);
  assert.equal(tabs().length, 2);
  assert.equal(tabs()[0].getAttribute("aria-selected"), "true");
  assert.match(node("tools").getAttribute("aria-label")!, /Failed/);
  assert.match(node("tools/base").getAttribute("aria-label")!, /Passed/);
  assert.match(node("tools/dev/python").getAttribute("aria-label")!, /Failed/);
  assert.deepEqual(counts(digest), ["1 failure", "1 passed", "0 warnings"]);
  assert.match(digest.textContent!, /python failed\n<img src=x>/);
  assert.equal(digest.querySelector("img"), null);
  assert.equal(digest.querySelectorAll(".envstatus-meta time").length, 2);
  assert.equal(digest.querySelectorAll(".envstatus-timeline").length, 2);
  pick("tools/base");
  assert.equal(digest.querySelectorAll(".envstatus-meta time").length, 1);
  assert.equal(digest.querySelectorAll(".envstatus-timeline").length, 1);
  assert.doesNotMatch(digest.textContent!, /python failed/);
  pick("tools/base/python");
  assert.equal(digest.querySelector("h2")?.textContent, "python");
  assert.match(digest.textContent!, /125 ms/);
  pick("notes");
  assert.deepEqual(counts(digest), ["0 failures", "0 passed", "0 warnings", "1 skipped"]);
  assert.doesNotMatch(digest.textContent!, /python/);
  pick("tools/dev/python");
  assert.match(digest.textContent!, /Issue \/ commands \/ version/);
  assert.match(digest.textContent!, /python failed/);
});

function batches(suite: string, runs: [string, string[]][]) {
  const lines = runs.map(([observed_at, names]) => {
    const data = entry("passed", { suite, observed_at });
    data.result.checks = names.map(identifier => ({ ...data.result.checks[0], identifier }));
    data.result.counts.passed = names.length;
    return JSON.stringify(data);
  });
  const path = `envstatus/workstation/dotfiles/${suite}.jsonl`;
  return parseHistory(lines.join("\n"), reportIdentity(path, "envstatus")!);
}

test("a digest aligns shared batches across suites, with gaps for omissions and late introductions", () => {
  const first = "2026-12-01T12:00:00Z";
  const second = "2026-12-02T12:00:00Z";
  const third = "2026-12-03T12:00:00Z";
  const tools = batches("base", [[first, ["git", "node"]], [second, ["git"]], [third, ["git", "node", "npm"]]]);
  const other = batches("dev", [["2026-12-02T07:00:00-05:00", ["go"]], [third, ["go"]]]);
  const { digest, pick } = open(tools, other);
  const columns = () => [...digest.querySelectorAll(".envstatus-track")].map(track =>
    [...track.querySelectorAll<HTMLElement>(".envstatus-point")].map(point => point.style.gridColumn));
  assert.deepEqual(columns(), [["1", "2", "3"], ["1", "3"], ["3"], ["2", "3"]]);
  assert.equal(digest.querySelectorAll(".envstatus-gap").length, 4);
  assert.equal(digest.querySelector(".envstatus-more"), null);
  pick("dotfiles/base");
  assert.deepEqual(columns(), [["1", "2", "3"], ["1", "3"], ["3"]]);
  pick("dotfiles/base/node");
  assert.deepEqual(columns(), [["1", "3"]]);
  assert.match(digest.querySelector<HTMLElement>(".envstatus-gap")!.title, /No result recorded/);
});

test("an omitted batch stays visible after its only test has been retired", () => {
  const { digest } = open(batches("base", [
    ["2026-12-01T12:00:00Z", ["git"]],
    ["2026-12-02T12:00:00Z", ["retired"]],
    ["2026-12-03T12:00:00Z", ["git"]],
  ]));
  assert.equal(digest.querySelectorAll(".envstatus-point").length, 2);
  assert.equal(digest.querySelector<HTMLElement>(".envstatus-gap")!.style.gridColumn, "2");
  assert.doesNotMatch(digest.textContent!, /retired/);
});

test("two snapshots in the same second retain their own columns even for a late check", () => {
  const time = "2026-12-01T12:00:00Z";
  const { digest } = open(batches("base", [[time, ["git"]], [time, ["git", "node"]]]));
  const points = digest.querySelectorAll<HTMLElement>(".envstatus-point");
  assert.deepEqual([...points].map(point => point.style.gridColumn), ["1", "2", "2"]);
});

test("paging one timeline moves the shared window, keeping sparse results and endpoints reachable", () => {
  const date = (day: number) => `2026-12-${String(day).padStart(2, "0")}T12:00:00Z`;
  const many = batches("base", Array.from({ length: 24 }, (_, i) =>
    [date(i + 1), i >= 21 ? ["git", "node"] : ["git"]]));
  const sparse = batches("dev", [[date(2), ["go"]]]);
  const { digest, keydown } = open(many, sparse);
  const rows = [...digest.querySelectorAll(".envstatus-timeline")];
  const points = (i: number) => [...rows[i].querySelectorAll<HTMLButtonElement>(".envstatus-point")];
  const more = (i: number) => rows[i].querySelector<HTMLButtonElement>(".envstatus-more");
  assert.deepEqual(rows.map((_, i) => points(i).length), [10, 3, 0]);
  assert.match(more(0)!.title, /14 older/);
  assert.equal(more(1), null);
  assert.equal(points(0)[9].style.gridColumn, points(1)[2].style.gridColumn);
  more(0)!.click();
  assert.equal(points(0)[9].getAttribute("aria-pressed"), "true");
  assert.equal(points(1).length, 0);
  assert.match(more(1)!.title, /3 newer/);
  const selected = () => digest.querySelector(".envstatus-result time")!.getAttribute("datetime");
  assert.equal(selected(), date(14));
  keydown(points(0)[9], "Home");
  assert.equal(points(0)[0].getAttribute("aria-pressed"), "true");
  assert.equal(points(0)[1].style.gridColumn, points(2)[0].style.gridColumn);
  keydown(points(0)[0], "End");
  assert.equal(points(0)[9].getAttribute("aria-pressed"), "true");
  assert.equal(points(1).length, 3);
  assert.equal(selected(), date(24));
  more(2)!.click();
  assert.equal(points(2)[0].getAttribute("aria-pressed"), "true");
  more(1)!.click();
  assert.equal(points(1)[0].getAttribute("aria-pressed"), "true");
  assert.equal(points(0)[7].style.gridColumn, points(1)[0].style.gridColumn);
});

test("one result row follows the selected timestamp and duration in every digest", () => {
  const records = [entry("error", { observed_at: "2026-12-12T10:00:00Z" }), entry("failed")];
  for (const [i, record] of records.entries()) {
    Object.assign(record.result, { duration_seconds: 4.2 });
    Object.assign(record.result.checks[0], { duration_seconds: i ? 0.18 : 2.42 });
    record.result.checks[0].issues[0].diagnostic = i ? "Current failure" : "Previous error";
  }
  const source = records.map(record => JSON.stringify(record)).join("\n");
  const { digest, pick } = open(parseHistory(source, reportIdentity(reportPath, "envstatus")!));
  for (const key of ["dotfiles", "dotfiles/base", "dotfiles/base/python"]) {
    pick(key);
    const timeline = digest.querySelector(".envstatus-timeline")!;
    const row = digest.querySelector(".envstatus-result")!;
    const points = timeline.querySelectorAll<HTMLButtonElement>(".envstatus-point");
    assert.equal(timeline.nextElementSibling, row);
    assert.ok(row.nextElementSibling?.classList.contains("envstatus-details"));
    assert.equal(digest.querySelectorAll(".envstatus-mark").length, 1);
    assert.equal(digest.querySelector(".envstatus-test-actions .envstatus-mark"), null);
    for (const i of [1, 0, 1]) {
      points[i].click();
      assert.equal(digest.querySelector(".envstatus-result"), row);
      assert.equal(row.querySelector(".envstatus-mark")?.getAttribute("data-status"), i ? "failed" : "error");
      assert.equal(row.querySelector("time")?.getAttribute("datetime"), records[i].observed_at);
      assert.equal(row.querySelector(".envstatus-time")?.textContent, i ? "180 ms" : "2.42 s");
      assert.equal(digest.querySelector("pre")?.textContent, i ? "Current failure" : "Previous error");
      assert.equal(digest.querySelectorAll(".envstatus-mark").length, 1);
      const suite = digest.querySelector(".envstatus-group .envstatus-meta");
      if (key.endsWith("/python")) {
        assert.equal(suite, null);
      } else {
        assert.deepEqual(counts(suite!), ["1 failure", "0 passed", "0 warnings"]);
        assert.equal(suite!.querySelector("time")?.getAttribute("datetime"), records[1].observed_at);
        assert.equal(suite!.querySelector(".envstatus-time")?.textContent, "4.2 s");
      }
    }
  }
});

test("the header follows the latest reporting version on the selected machine", () => {
  const older = result("desktop", "tools", "base", "git", "passed");
  older.report!.observedAt = "2026-12-10T12:00:00Z";
  older.report!.version = "0.6.0";
  const recent = result("desktop", "tools", "dev", "python", "failed");
  const other = result("laptop", "tools", "dev", "python", "error");
  other.report!.version = "2.0.0";
  const { container, digest, tabs, pick, update } = open(older, recent, other);
  const header = container.querySelector(".envstatus-bar .envstatus-actions .envstatus-version")!;
  assert.equal(header.textContent, "Envtest 1.0.0");
  pick("tools/base");
  assert.equal(header.textContent, "Envtest 1.0.0");
  assert.doesNotMatch(digest.textContent!, /Envtest/);
  tabs()[1].click();
  assert.equal(header.textContent, "Envtest 2.0.0");
  update(older);
  assert.equal(header.textContent, "Envtest 0.6.0");
  update();
  assert.equal(header.textContent, "");
});

test("each test header navigates only its own saved results and keeps current totals", () => {
  const records = (["failed", "error", "skipped", "passed", "passed"] as const).map((status, i) =>
    entry(status, { observed_at: `2026-12-0${i + 1}T12:00:00Z` }));
  const warnings = [{ primitive: "path", identifier: "python", diagnostic: "<b>Unexpected path</b>" }];
  for (const index of [0, 3]) Object.assign(records[index].result.checks[0], { warnings });
  const history = records.map((record) => JSON.stringify(record)).join("\n");
  const file = parseHistory(history, reportIdentity(reportPath, "envstatus")!);
  const { digest, pick, node, keydown } = open(file);
  for (const key of ["dotfiles", "dotfiles/base", "dotfiles/base/python"]) {
    pick(key);
    const points = [...digest.querySelectorAll<HTMLButtonElement>(".envstatus-point")];
    assert.deepEqual(points.map((point) => point.dataset.status), ["failed", "error", "skipped", "passed", "passed"]);
    assert.equal(digest.querySelector(".envstatus-dates time")?.getAttribute("datetime"), records[0].observed_at);
    assert.match(points[0].title, /First seen.*Failed.*1 warning/);
    assert.match(points[3].title, /Passed.*1 warning/);
    assert.equal(points[4].getAttribute("aria-pressed"), "true");
    assert.doesNotMatch(digest.textContent!, /Expected Python/);
    const endpoints = digest.querySelectorAll<HTMLButtonElement>(".envstatus-jump");
    endpoints[0].click();
    assert.match(digest.textContent!, /Expected Python 3.14/);
    assert.match(digest.textContent!, /<b>Unexpected path<\/b>/);
    assert.equal(digest.querySelector("b"), null);
    assert.match(node("dotfiles").getAttribute("aria-label")!, /0 failures, 0 warnings/);
    keydown(points[0], "ArrowRight");
    assert.equal(points[1].getAttribute("aria-pressed"), "true");
    assert.match(digest.querySelector(".envstatus-result")!.textContent!, /Error/);
    endpoints[1].click();
    assert.equal(points[4].getAttribute("tabindex"), "0");
    assert.equal(points[4].getAttribute("aria-pressed"), "true");
    assert.match(digest.querySelector(".envstatus-result")!.textContent!, /Passed/);
    assert.doesNotMatch(digest.textContent!, /Expected Python/);
  }
});

test("switching machines and live changes preserve selection without mixing machines", () => {
  const { digest, node, pick, update, tabs, keydown } = open(dev, laptop);
  pick("tools/dev/python");
  keydown(tabs()[0], "ArrowRight");
  assert.match(digest.textContent!, /laptop/);
  assert.match(digest.textContent!, /Error/);
  tabs()[0].click();
  assert.equal(node("tools/dev/python").getAttribute("aria-selected"), "true");
  const fixed = result("desktop", "tools", "dev", "python", "passed");
  update(fixed, laptop);
  assert.equal(node("tools/dev/python").getAttribute("aria-selected"), "true");
  assert.match(digest.textContent!, /Passed/);
  assert.doesNotMatch(digest.textContent!, /python failed/);
  update(base, laptop);
  assert.equal(node("tools").getAttribute("aria-selected"), "true");
  update(laptop);
  assert.match(digest.textContent!, /laptop/);
  assert.doesNotMatch(digest.textContent!, /desktop/);
});

test("a collapsed scope can be searched and selected without losing its ancestors", () => {
  const { dashboard, tree, node, pick, keydown, digest } = open(dev, base, docs);
  const message = digest.querySelector("pre");
  keydown(node("tools"), "ArrowLeft");
  assert.equal(digest.querySelector("pre"), message);
  assert.equal(node("tools").getAttribute("aria-expanded"), "false");
  assert.doesNotMatch(tree.textContent!, /python/);
  dashboard.filter("python", true);
  assert.doesNotMatch(tree.textContent!, /base|notes/);
  assert.deepEqual(counts(digest), ["1 failure", "1 passed", "0 warnings"]);
  pick("tools/dev/python");
  dashboard.filter("", false);
  assert.equal(node("tools/dev/python").getAttribute("aria-selected"), "true");
  dashboard.filter("missing", false);
  assert.match(digest.textContent!, /No results/);
});

test("warnings, unreadable results and missing folders remain visible", () => {
  const report = entry("passed");
  Object.assign(report.result.checks[0], {
    warnings: [{ primitive: "path", identifier: "python", diagnostic: "Wrong interpreter" }],
  });
  const history = JSON.stringify(report);
  const identity = reportIdentity(reportPath, "envstatus")!;
  const { dashboard, update, container, digest } = open(parseHistory(history, identity));
  dashboard.filter("", true);
  assert.match(digest.textContent!, /Wrong interpreter/);
  update(parseHistory(history + "\n{unfinished", identity));
  assert.match(digest.textContent!, /Current result unknown/);
  assert.match(digest.textContent!, /last valid result/);
  update(parseHistory("invalid", identity));
  assert.match(digest.textContent!, /No valid results/);
  dashboard.update({ machines: [], warnings: [], folderMissing: true }, "envstatus");
  dashboard.filter("", false);
  assert.match(container.textContent!, /No report folder/);
  assert.doesNotMatch(container.textContent!, /No valid results/);
});
