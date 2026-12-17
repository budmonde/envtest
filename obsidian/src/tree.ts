import { aggregate, groupFiles, isFailure, reportStatus, type Check, type CheckStatus, type Machine, type ReportFile, type Status } from "./model.ts";

interface Item {
  key: string;
  name: string;
  status: Status;
}

export type Totals = Record<CheckStatus | "warnings", number>;

interface Repository extends Item {
  kind: "repository";
  totals: Totals;
  children: Suite[];
}

interface Suite extends Item {
  kind: "suite";
  file: ReportFile;
  totals: Totals;
  children: Test[];
}

export interface Test extends Item {
  kind: "test";
  file: ReportFile;
  check: Check;
  children: [];
}

export type Branch = Repository | Suite | Test;

const priority = { failed: 0, error: 0, unknown: 1, passed: 2, skipped: 3 };

function byPriority(a: Item, b: Item): number {
  return priority[a.status] - priority[b.status];
}

function totals(files: ReportFile[]): Totals {
  const counts = { passed: 0, failed: 0, error: 0, skipped: 0, warnings: 0 };
  for (const file of files) {
    for (const check of file.report?.checks ?? []) {
      counts[check.status]++;
      counts.warnings += check.warnings.length;
    }
  }
  return counts;
}

function suite(file: ReportFile): Suite {
  const checks = file.report?.checks ?? [];
  const key = file.repository + "/" + file.suite;
  const children = checks.map((check): Test => ({
    kind: "test", name: check.identifier, key: key + "/" + check.identifier,
    status: file.warning && !isFailure(check) ? "unknown" : check.status,
    file, check, children: [],
  }));
  return {
    kind: "suite", key, name: file.suite, status: reportStatus(file),
    file, totals: totals([file]), children: children.sort(byPriority),
  };
}

export function repositories(machine: Machine): Repository[] {
  return Array.from(groupFiles(machine.files, "repository"), ([name, files]): Repository => ({
    kind: "repository", key: name, name, status: aggregate(files),
    totals: totals(files), children: files.map(suite),
  })).sort(byPriority);
}

// Matching ancestors stay navigable. The digest always reads the original branch.
export function matchingItems(roots: Branch[], query: string, attention: boolean): Map<string, Branch> {
  const matches = new Map<string, Branch>();
  function visit(node: Branch, parentMatches: boolean): void {
    const match = parentMatches || node.name.toLocaleLowerCase().includes(query);
    for (const child of node.children) visit(child, match);
    const relevant = (node.status !== "passed" && node.status !== "skipped") ||
      (node.kind === "test" && node.check.warnings.length > 0);
    if ((match && (!attention || relevant)) || node.children.some((child) => matches.has(child.key))) {
      matches.set(node.key, node);
    }
  }
  for (const root of roots) visit(root, false);
  return matches;
}
