import assert from "node:assert/strict";
import { test } from "node:test";
import { groupMachines, normalizeFolder, parseHistory, reportStatus, reportIdentity } from "../src/model.ts";
import { entry, reportPath } from "./fixtures.ts";

const base = reportIdentity(reportPath, "envstatus")!;

test("the last appended result replaces earlier failures in the same suite", () => {
  const file = parseHistory([entry("failed"), entry("passed")].map((value) => JSON.stringify(value)).join("\n"), base);
  assert.equal(reportStatus(file), "passed");
  assert.equal(file.warning, null);
  assert.deepEqual(file.report?.checks[0].history.map(({ result }) => result.status), ["failed", "passed"]);
});

test("history starts with the first matching check and skips missing, corrupt and foreign entries", () => {
  const other = entry("passed");
  other.result.checks[0].identifier = "git";
  const first = entry("failed", { observed_at: "2026-10-05T11:00:00Z" });
  const foreign = entry("error", { suite: "dev" });
  const last = entry("passed");
  const text = [other, first, foreign, other, last].map((value) => JSON.stringify(value)).join("\ninvalid\n");
  const file = parseHistory(text, base);
  assert.equal(file.warning, null);
  assert.deepEqual(file.report?.checks.map((check) => check.identifier), ["python"]);
  assert.deepEqual(file.report?.checks[0].history.map(({ observedAt, result }) => [observedAt, result.status]), [
    [first.observed_at, "failed"], [last.observed_at, "passed"],
  ]);
  assert.equal(reportStatus(file), "passed");
});

test("partial synchronization falls back to a valid result without marking the report passing", () => {
  const file = parseHistory(JSON.stringify(entry()) + '\n{"schema_version":', base);
  assert.equal(file.report?.checks[0].status, "passed");
  assert.equal(file.report?.checks[0].history.length, 1);
  assert.equal(reportStatus(file), "unknown");
  assert.match(file.warning!, /1 newer unreadable entry/);
});

test("an unsupported newest schema is flagged even if an older report is readable", () => {
  const file = parseHistory([entry(), entry("passed", { schema_version: 2 })].map((value) => JSON.stringify(value)).join("\n"), base);
  assert.equal(reportStatus(file), "unknown");
  assert.match(file.warning!, /Unsupported report schema/);
});

test("folder and report identity must agree", () => {
  const file = parseHistory(JSON.stringify(entry("passed", { machine_id: "different-machine" })), base);
  assert.equal(file.report, null);
  assert.match(file.warning!, /identity/);
});

test("a pass with issues cannot replace a failure, but warnings and skip reasons are valid", () => {
  const report = entry("passed");
  const problems = entry("failed").result.checks[0].issues;
  report.result.checks[0].issues = problems;
  const file = parseHistory(JSON.stringify(entry("failed")) + "\n" + JSON.stringify(report), base);
  assert.equal(reportStatus(file), "failed");
  assert.match(file.warning!, /Passing check has issues/);
  assert.equal(reportStatus(parseHistory(JSON.stringify(report), base)), "unknown");
  const skipped = entry("skipped");
  skipped.result.checks[0].issues = [{primitive: "check", identifier: "", diagnostic: "disabled"}];
  assert.equal(parseHistory(JSON.stringify(skipped), base).warning, null);
  const warned = entry("passed");
  Object.assign(warned.result.checks[0], { warnings: problems });
  assert.equal(reportStatus(parseHistory(JSON.stringify(warned), base)), "passed");
});

test("invalid outcomes, counts, timestamps, statuses and diagnostics cannot produce a passing result", () => {
  const invalid = [
    { ...entry(), observed_at: "yesterday" },
    { ...entry(), result: { ...entry().result, successful: false } },
    { ...entry(), result: { ...entry().result, counts: { passed: 0, failed: 0, error: 0, skipped: 0 } } },
    { ...entry(), result: { ...entry().result, checks: [{ ...entry().result.checks[0], status: "maybe" }] } },
    { ...entry(), result: { ...entry().result, checks: [{ ...entry().result.checks[0], issues: "invalid" }] } },
  ];
  for (const value of invalid) {
    const file = parseHistory(JSON.stringify(value), base);
    assert.equal(file.report, null);
    assert.equal(reportStatus(file), "unknown");
  }
});

test("a newer healthy suite cannot hide an older failing suite on the same machine", () => {
  const failed = parseHistory(JSON.stringify(entry("failed")), base);
  const healthy = parseHistory(JSON.stringify(entry("passed", { suite: "dev", observed_at: "2026-12-17T12:00:00Z" })), reportIdentity("envstatus/workstation/dotfiles/dev.jsonl", "envstatus")!);
  const [machine] = groupMachines([healthy, failed]);
  assert.equal(machine.status, "failed");
  assert.equal(machine.files.length, 2);
  assert.equal(machine.lastChanged, "2026-12-17T12:00:00Z");
});

test("an entirely skipped suite is unknown, not passing", () => {
  assert.equal(reportStatus(parseHistory(JSON.stringify(entry("skipped")), base)), "unknown");
});

test("empty files and malformed files remain visible as unknown", () => {
  for (const text of ["", "\n\n", "garbage"]) {
    const [machine] = groupMachines([parseHistory(text, base)]);
    assert.equal(machine.status, "unknown");
    assert.equal(machine.lastChanged, null);
  }
});

test("UTF-8 BOM, CRLF and trailing blanks are accepted", () => {
  const file = parseHistory("\uFEFF" + JSON.stringify(entry()) + "\r\n\r\n", base);
  assert.equal(reportStatus(file), "passed");
});

test("settings only accept paths inside the vault", () => {
  assert.equal(normalizeFolder(" status\\envstatus/ "), "status/envstatus");
  for (const value of ["", "/etc", "C:\\reports", "../outside", "status/../../outside", "status//envstatus", "."]) {
    assert.throws(() => normalizeFolder(value));
  }
  assert.equal(reportIdentity("envstatus-other/workstation/dotfiles/base.jsonl", "envstatus"), null);
  assert.equal(reportIdentity("envstatus/workstation/dotfiles/deep/base.jsonl", "envstatus"), null);
});
