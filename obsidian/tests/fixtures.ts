import type { CheckStatus } from "../src/model.ts";

export function entry(status: CheckStatus = "passed", overrides: Record<string, unknown> = {}) {
  return {
    schema_version: 1,
    producer: { name: "envtest", version: "1.0.0" },
    machine_id: "workstation",
    repository: "dotfiles",
    suite: "base",
    observed_at: "2026-12-16T12:00:00Z",
    result: {
      successful: status !== "failed" && status !== "error",
      counts: { passed: Number(status === "passed"), failed: Number(status === "failed"), error: Number(status === "error"), skipped: Number(status === "skipped") },
      checks: [{
        identifier: "python",
        status,
        issues: status === "failed" || status === "error" ? [{ primitive: "commands", identifier: "version", diagnostic: "Expected Python 3.14" }] : [],
        warnings: [],
      }],
    },
    ...overrides,
  };
}

export const reportPath = "envstatus/workstation/dotfiles/base.jsonl";
