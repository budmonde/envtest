import {
  App, ButtonComponent, debounce, type Events, ItemView, Notice, Plugin, PluginSettingTab,
  SearchComponent, setIcon, Setting, TAbstractFile, WorkspaceLeaf,
} from "obsidian";
import { Dashboard } from "./dashboard.ts";
import { failureText } from "./digest.ts";
import { isFailure, normalizeFolder } from "./model.ts";
import { ReportRefresh } from "./reader.ts";

const VIEW_TYPE = "envstatus-dashboard";
const DEFAULT_FOLDER = "envstatus";

export default class EnvstatusPlugin extends Plugin {
  folder = DEFAULT_FOLDER;
  private readonly reports = new ReportRefresh(this.app.vault.adapter, (snapshot, folder) => {
    for (const view of this.views()) {
      view.dashboard?.update(snapshot, folder);
      view.setLoading(false);
    }
  });

  private views(): EnvstatusView[] {
    return this.app.workspace.getLeavesOfType(VIEW_TYPE)
      .map((leaf) => leaf.view).filter((view): view is EnvstatusView => view instanceof EnvstatusView);
  }

  async onload(): Promise<void> {
    const saved: unknown = await this.loadData();
    if (saved && typeof saved === "object" && "folder" in saved && typeof saved.folder === "string") {
      try { this.folder = normalizeFolder(saved.folder); }
      catch { new Notice("Envstatus: invalid saved folder; using envstatus."); }
    }
    this.registerView(VIEW_TYPE, (leaf) => new EnvstatusView(leaf, this));
    this.addRibbonIcon("activity", "Open Envstatus dashboard", () => { void this.openDashboard(); });
    this.addCommand({ id: "open-dashboard", name: "Open dashboard", callback: () => { void this.openDashboard(); } });
    this.addSettingTab(new EnvstatusSettings(this.app, this));

    const events: Events = this.app.workspace;
    this.registerEvent(events.on("envstatus:actions-changed", () => {
      for (const view of this.views()) view.dashboard?.refreshActions();
    }));

    const refresh = debounce(() => { void this.refresh(); }, 500, true);
    this.register(() => refresh.cancel());
    const relevant = (path: string) => path === this.folder || path.startsWith(this.folder + "/");
    const changed = (file: TAbstractFile) => { if (relevant(file.path)) refresh(); };
    this.registerEvent(this.app.vault.on("create", changed));
    this.registerEvent(this.app.vault.on("modify", changed));
    this.registerEvent(this.app.vault.on("delete", changed));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      if (relevant(file.path) || relevant(oldPath)) refresh();
    }));
    this.registerInterval(window.setInterval(() => { void this.refresh(); }, 30_000));
  }

  onunload(): void {
    this.reports.stop();
  }

  async openDashboard(): Promise<void> {
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = this.app.workspace.getLeaf("tab");
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    await this.app.workspace.revealLeaf(leaf);
  }

  async refresh(): Promise<void> {
    const views = this.views();
    if (!views.length) return;
    for (const view of views) view.setLoading(true);
    await this.reports.refresh(this.folder);
  }
}

class EnvstatusView extends ItemView {
  dashboard: Dashboard | null = null;
  private refreshButton?: ButtonComponent;

  constructor(leaf: WorkspaceLeaf, private readonly plugin: EnvstatusPlugin) { super(leaf); }
  getViewType(): string { return VIEW_TYPE; }
  getDisplayText(): string { return "Envstatus"; }
  getIcon(): string { return "activity"; }

  async onOpen(): Promise<void> {
    const dashboard = new Dashboard(this.contentEl, setIcon, (context, container) => {
      this.app.workspace.trigger("envstatus:test-actions", context, container);
      if (!isFailure(context.result)) return;
      const label = `Copy failure details · ${context.suite} / ${context.result.identifier}`;
      const copy = new ButtonComponent(container)
        .setClass("clickable-icon").setIcon("copy").setTooltip(label)
        .onClick(async () => {
          try {
            await container.win.navigator.clipboard.writeText(failureText(context));
            new Notice("Failure details copied.", 1500);
          } catch {
            new Notice("Envstatus could not copy the failure details. Check clipboard access.");
          }
        });
      copy.buttonEl.setAttribute("aria-label", label);
    });
    this.dashboard = dashboard;
    this.refreshButton = new ButtonComponent(dashboard.actions)
      .setClass("clickable-icon").setIcon("refresh-cw").setTooltip("Refresh reports")
      .onClick(() => this.plugin.refresh());
    this.refreshButton.buttonEl.setAttribute("aria-label", "Refresh reports");

    let attention = false;
    const search = new SearchComponent(dashboard.tools).setPlaceholder("Filter tests");
    search.inputEl.setAttribute("aria-label", "Filter repositories, suites and tests");
    search.onChange((value) => dashboard.filter(value, attention));
    const filter = new ButtonComponent(dashboard.tools)
      .setClass("clickable-icon").setIcon("list-filter").setTooltip("Needs attention only")
      .onClick(() => {
        attention = !attention;
        filter.buttonEl.setAttribute("aria-pressed", String(attention));
        dashboard.filter(search.getValue(), attention);
      });
    filter.buttonEl.setAttribute("aria-label", "Needs attention only");
    filter.buttonEl.setAttribute("aria-pressed", "false");
    await this.plugin.refresh();
  }

  setLoading(loading: boolean): void {
    this.refreshButton?.setDisabled(loading);
    this.contentEl.setAttribute("aria-busy", String(loading));
  }

  async onClose(): Promise<void> {
    this.dashboard = null;
    this.refreshButton = undefined;
  }
}

class EnvstatusSettings extends PluginSettingTab {
  constructor(app: App, private readonly plugin: EnvstatusPlugin) { super(app, plugin); }

  display(): void {
    this.containerEl.empty();
    let folder = this.plugin.folder;
    new Setting(this.containerEl)
      .setName("Report folder")
      .setDesc("Folder relative to this vault. Reports are read from <folder>/<machine>/<repository>/<suite>.jsonl.")
      .addText((text) => text.setPlaceholder(DEFAULT_FOLDER).setValue(folder).onChange((value) => { folder = value; }))
      .addButton((button) => button.setButtonText("Apply").onClick(async () => {
        try {
          const normalized = normalizeFolder(folder);
          await this.plugin.saveData({ folder: normalized });
          this.plugin.folder = normalized;
          await this.plugin.refresh();
          new Notice("Envstatus report folder updated.");
        } catch (error) {
          new Notice(error instanceof Error ? error.message : "Could not save report folder.");
        }
      }));
  }
}
