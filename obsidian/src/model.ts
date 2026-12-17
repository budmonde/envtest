const statuses = ["passed", "failed", "error", "skipped"] as const;
export type CheckStatus = typeof statuses[number];
export type Status = CheckStatus | "unknown";

export interface Issue {
  primitive: string;
  identifier: string;
  diagnostic: string;
}

export interface CheckResult {
  identifier: string;
  status: CheckStatus;
  duration?: number;
  issues: Issue[];
  warnings: Issue[];
}

interface Batch {
  batchId: string;
  observedAt: string;
}

export interface Check extends CheckResult {
  history: (Batch & { result: CheckResult })[];
}

interface Entry {
  observedAt: string;
  duration?: number;
  version?: string;
  checks: CheckResult[];
}

export interface Report extends Entry {
  batches: Batch[];
  checks: Check[];
}

interface ReportIdentity {
  path: string;
  machine: string;
  repository: string;
  suite: string;
}

export interface ReportFile extends ReportIdentity {
  report: Report | null;
  warning: string | null;
}

export interface Machine {
  name: string;
  files: ReportFile[];
  status: Status;
  lastChanged: string | null;
}

export interface Snapshot {
  machines: Machine[];
  warnings: string[];
  folderMissing: boolean;
}

const segment = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Expected an object");
  }
  return value as Record<string, unknown>;
}

function text(value: unknown): string {
  if (typeof value !== "string") throw new Error("Expected text");
  return value;
}

function issues(value: unknown): Issue[] {
  if (!Array.isArray(value)) throw new Error("Expected diagnostic list");
  return value.map((item) => {
    const issue = object(item);
    return {
      primitive: text(issue.primitive),
      identifier: text(issue.identifier),
      diagnostic: text(issue.diagnostic),
    };
  });
}

export function normalizeFolder(value: string): string {
  const path = value.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  if (!path || path.startsWith("/") || path.includes(":") ||
      path.split("/").some((part) => !part || part === "." || part === "..")) {
    throw new Error("Choose a folder relative to the vault, such as envstatus.");
  }
  return path;
}

export function reportIdentity(path: string, folder: string): ReportIdentity | null {
  if (!path.startsWith(folder + "/")) return null;
  const parts = path.slice(folder.length + 1).split("/");
  if (parts.length !== 3 || !parts[2].endsWith(".jsonl")) return null;
  const [machine, repository] = parts;
  const suite = parts[2].slice(0, -6);
  if (![machine, repository, suite].every((part) => segment.test(part))) return null;
  return { path, machine, repository, suite };
}

function duration(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function parseEntry(value: unknown, identity: ReportIdentity): Entry {
  const entry = object(value);
  const producer = object(entry.producer);
  if (entry.schema_version !== 1 || producer.name !== "envtest") {
    throw new Error("Unsupported report schema or producer");
  }
  if (entry.machine_id !== identity.machine || entry.repository !== identity.repository || entry.suite !== identity.suite) {
    throw new Error("Report identity does not match its folder and filename");
  }
  const observedAt = text(entry.observed_at);
  if (!/^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:\d{2})$/.test(observedAt) || !Number.isFinite(Date.parse(observedAt))) {
    throw new Error("Invalid report timestamp");
  }
  const result = object(entry.result);
  if (!Array.isArray(result.checks)) throw new Error("Missing checks");
  const names = new Set<string>();
  const checks: CheckResult[] = result.checks.map((value) => {
    const check = object(value);
    const status = statuses.find((status) => status === check.status);
    if (!status) throw new Error("Unknown check status");
    const identifier = text(check.identifier);
    if (!identifier.trim() || names.has(identifier)) throw new Error("Missing or duplicate test name");
    names.add(identifier);
    const problems = issues(check.issues);
    if (status === "passed" && problems.length) throw new Error("Passing check has issues");
    return {
      identifier, status,
      duration: duration(check.duration_seconds),
      issues: problems,
      warnings: issues(check.warnings),
    };
  });
  const counts = object(result.counts);
  for (const status of statuses) {
    if (counts[status] !== checks.filter((check) => check.status === status).length) {
      throw new Error("Report counts do not match its checks");
    }
  }
  if (result.successful !== !checks.some(isFailure)) throw new Error("Inconsistent report outcome");
  return {
    observedAt, checks, duration: duration(result.duration_seconds),
    version: typeof producer.version === "string" ? producer.version : undefined,
  };
}

export function parseHistory(content: string, identity: ReportIdentity): ReportFile {
  const histories = new Map<string, Check["history"]>();
  const batches: Batch[] = [];
  const occurrences = new Map<string, number>();
  let latest: Entry | undefined;
  let invalid = 0;
  let lastError = "No report entries";
  for (const line of content.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      latest = parseEntry(JSON.parse(line), identity);
    } catch (error) {
      invalid++;
      lastError = error instanceof Error && !(error instanceof SyntaxError) ? error.message : "Invalid JSON";
      continue;
    }
    invalid = 0;
    // Separate successive snapshots written in the same second, even when a check is absent.
    const instant = new Date(latest.observedAt).toISOString();
    const occurrence = (occurrences.get(instant) ?? 0) + 1;
    occurrences.set(instant, occurrence);
    const batch = { batchId: instant + "#" + occurrence, observedAt: latest.observedAt };
    batches.push(batch);
    for (const result of latest.checks) {
      const history = histories.get(result.identifier) ?? [];
      history.push({ ...batch, result });
      histories.set(result.identifier, history);
    }
  }
  if (!latest) return { ...identity, report: null, warning: `No valid results. ${lastError}` };
  const checks = latest.checks.map((check) => ({ ...check, history: histories.get(check.identifier)! }));
  return {
    ...identity, report: { ...latest, batches, checks },
    warning: invalid ? `${invalid} newer unreadable ${invalid === 1 ? "entry" : "entries"}. Showing the last valid result. ${lastError}` : null,
  };
}

export function isFailure(check: CheckResult): boolean {
  return check.status === "failed" || check.status === "error";
}

export function reportStatus(file: ReportFile): Status {
  if (file.report?.checks.some(isFailure)) return "failed";
  if (!file.report || file.warning || !file.report.checks.some((check) => check.status === "passed")) return "unknown";
  return "passed";
}

export function aggregate(files: ReportFile[], incomplete = false): Status {
  const results = files.map(reportStatus);
  if (results.includes("failed")) return "failed";
  return incomplete || !results.length || results.includes("unknown") ? "unknown" : "passed";
}

export function groupFiles(files: ReportFile[], by: "machine" | "repository"): Map<string, ReportFile[]> {
  const groups = new Map<string, ReportFile[]>();
  for (const file of files) {
    const group = groups.get(file[by]) ?? [];
    group.push(file);
    groups.set(file[by], group);
  }
  return groups;
}

export function groupMachines(files: ReportFile[], incomplete = new Set<string>()): Machine[] {
  const groups = groupFiles(files, "machine");
  for (const name of incomplete) {
    if (!groups.has(name)) groups.set(name, []);
  }
  return Array.from(groups, ([name, files]): Machine => {
    files.sort((a, b) => a.repository.localeCompare(b.repository) || a.suite.localeCompare(b.suite));
    const dates = files.flatMap((file) => file.report ? [file.report.observedAt] : []);
    dates.sort((a, b) => Date.parse(b) - Date.parse(a));
    return { name, files, status: aggregate(files, incomplete.has(name)), lastChanged: dates[0] ?? null };
  }).sort((a, b) => a.name.localeCompare(b.name));
}
