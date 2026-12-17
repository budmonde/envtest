import type { DataAdapter } from "obsidian";
import { groupMachines, normalizeFolder, parseHistory, reportIdentity, type ReportFile, type Snapshot } from "./model.ts";

export type ReportAdapter = Pick<DataAdapter, "exists" | "list" | "read">;

export class ReportRefresh {
  private running?: Promise<void>;
  private pending?: string;
  private stopped = false;

  constructor(
    private readonly adapter: ReportAdapter,
    private readonly publish: (snapshot: Snapshot, folder: string) => void,
  ) {}

  async refresh(folder: string): Promise<void> {
    if (this.stopped) return;
    if (this.running) {
      this.pending = folder;
      await this.running;
    } else {
      this.running = this.scan(folder);
    }
    return this.running;
  }

  stop(): void {
    this.stopped = true;
    this.pending = undefined;
  }

  private async scan(folder: string): Promise<void> {
    try {
      const snapshot = await readSnapshot(this.adapter, folder).catch(() => ({
        machines: [], warnings: ["Could not read the report folder. Check vault synchronization and Envstatus settings."],
        folderMissing: false,
      }));
      // A poll during a slow scan requests another read without invalidating this one.
      if (!this.stopped && (!this.pending || this.pending === folder)) this.publish(snapshot, folder);
    } finally {
      const next = this.pending;
      this.pending = undefined;
      this.running = next ? this.scan(next) : undefined;
    }
  }
}

export async function readSnapshot(adapter: ReportAdapter, input: string): Promise<Snapshot> {
  const folder = normalizeFolder(input);
  const files: ReportFile[] = [];
  const incomplete = new Set<string>();
  const warnings: string[] = [];
  if (!await adapter.exists(folder)) return { machines: [], warnings, folderMissing: true };

  async function list(path: string, machine?: string) {
    try {
      return await adapter.list(path);
    } catch {
      if (machine) incomplete.add(machine);
      warnings.push(`Could not list ${path}. Check file availability and vault synchronization.`);
      return { files: [], folders: [] };
    }
  }

  for (const machine of (await list(folder)).folders) {
    const name = machine.slice(folder.length + 1);
    for (const repo of (await list(machine, name)).folders) {
      for (const path of (await list(repo, name)).files) {
        const identity = reportIdentity(path, folder);
        if (!identity) continue;
        let content: string;
        try {
          content = await adapter.read(path);
        } catch {
          files.push({ ...identity, report: null, warning: "Could not read this report. Check vault synchronization." });
          continue;
        }
        files.push(parseHistory(content, identity));
      }
    }
  }
  return { machines: groupMachines(files, incomplete), warnings, folderMissing: false };
}
