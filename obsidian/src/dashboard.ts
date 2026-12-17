import { add, indicator, labels, renderDigest, tally, type DigestState, type DrawIcon, type TestActions } from "./digest.ts";
import { isFailure, type Machine, type Snapshot } from "./model.ts";
import { matchingItems, repositories, type Branch } from "./tree.ts";

interface Navigation {
  selected: string;
  expanded: Set<string>;
}

let nextView = 0;

export class Dashboard {
  private readonly id = "envstatus-" + ++nextView;
  private readonly tabs: HTMLElement;
  private readonly panel: HTMLElement;
  private readonly tree: HTMLElement;
  private readonly digest: HTMLElement;
  private readonly feedback: HTMLElement;
  private readonly version: HTMLElement;
  private machines: Machine[] = [];
  private roots: Branch[] = [];
  private displayed?: Branch;
  private history: DigestState = { selections: new Map() };
  private active = "";
  private readonly navigation = new Map<string, Navigation>();
  private query = "";
  private attention = false;
  private folder = "";
  private lastSnapshot = "";
  readonly tools: HTMLElement;
  readonly actions: HTMLElement;

  constructor(
    private readonly container: HTMLElement, private readonly icon: DrawIcon, private readonly testActions?: TestActions,
  ) {
    container.replaceChildren();
    container.classList.add("envstatus-dashboard");
    const bar = add(container, "div", "envstatus-bar");
    this.tabs = add(bar, "div", "envstatus-tabs");
    this.tabs.setAttribute("role", "tablist");
    this.tabs.setAttribute("aria-label", "Machines");
    this.actions = add(bar, "div", "envstatus-actions");
    this.version = add(this.actions, "span", "envstatus-version");
    this.version.title = "Envtest version from this machine's most recent readable report";
    this.feedback = add(container, "div", "envstatus-feedback");
    this.feedback.setAttribute("role", "status");

    this.panel = add(container, "div", "envstatus-panel");
    this.panel.id = this.id;
    this.panel.setAttribute("role", "tabpanel");
    const sidebar = add(this.panel, "div", "envstatus-sidebar");
    this.tools = add(sidebar, "div", "envstatus-tools");
    this.tree = add(sidebar, "div", "envstatus-tree");
    this.tree.setAttribute("role", "tree");
    this.tree.setAttribute("aria-label", "Repositories, suites and tests");
    this.digest = add(this.panel, "div", "envstatus-digest");
    this.digest.setAttribute("role", "region");
    this.digest.setAttribute("aria-label", "Result details");
    this.digest.tabIndex = 0;
    this.panel.hidden = true;
  }

  update(snapshot: Snapshot, folder: string): void {
    // Polling unchanged reports must leave text selections, focus and scroll alone.
    const signature = JSON.stringify(snapshot);
    if (this.folder === folder && signature === this.lastSnapshot) return;
    if (this.folder !== folder) {
      this.navigation.clear();
      this.displayed = undefined;
      this.active = "";
      this.folder = folder;
    }
    this.lastSnapshot = signature;
    this.machines = snapshot.machines;
    if (!this.machines.some((m) => m.name === this.active)) {
      this.active = this.machines[0]?.name ?? "";
      this.displayed = undefined;
    }
    this.feedback.replaceChildren();
    for (const warning of snapshot.warnings) add(this.feedback, "div", "envstatus-warning", warning);
    this.panel.hidden = !this.machines.length;
    if (!this.machines.length) {
      this.version.textContent = "";
      this.roots = [];
      this.displayed = undefined;
      this.tree.replaceChildren();
      this.digest.replaceChildren();
      this.tabs.replaceChildren();
      if (snapshot.folderMissing) {
        add(this.feedback, "p", "", `No report folder at ${folder}. Check the report folder in Envstatus settings.`);
      } else if (!snapshot.warnings.length) {
        add(this.feedback, "p", "", `No reports found in ${folder}/<machine>/<repository>/<suite>.jsonl.`);
      }
      return;
    }
    const restoreFocus = this.tabs.contains(this.container.ownerDocument.activeElement);
    const left = this.tabs.scrollLeft;
    this.tabs.replaceChildren();
    this.machines.forEach((machine, i) => this.makeTab(machine, i));
    this.tabs.scrollLeft = left;
    this.selectMachine(this.active, restoreFocus);
  }

  filter(value: string, attention: boolean): void {
    this.query = value.trim().toLocaleLowerCase();
    this.attention = attention;
    this.renderTree();
  }

  refreshActions(): void {
    if (this.displayed) this.drawDigest(this.displayed);
  }

  private makeTab(machine: Machine, index: number): void {
    const tab = add(this.tabs, "button", "envstatus-tab");
    tab.id = this.id + "-machine-" + index;
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", this.id);
    const top = add(tab, "span", "envstatus-host");
    this.icon(add(top, "span"), "monitor");
    add(top, "span", "", machine.name);
    const summary = add(tab, "span", "envstatus-summary");
    indicator(summary, machine.status, this.icon);
    const checks = machine.files.flatMap((file) => file.report?.checks ?? []);
    const failures = checks.filter(isFailure).length;
    const message = failures ? failures + " failed" : labels[machine.status];
    summary.append(`${message} · ${checks.length} ${checks.length === 1 ? "test" : "tests"}`);
    if (machine.lastChanged) tab.title = "Last result change " + new Date(machine.lastChanged).toLocaleString();
    tab.onclick = () => this.selectMachine(machine.name, true);
    tab.onkeydown = (event) => {
      const n = this.machines.length;
      const target: Record<string, number> = {
        ArrowRight: (index + 1) % n, ArrowLeft: (index + n - 1) % n, Home: 0, End: n - 1,
      };
      if (target[event.key] === undefined) return;
      event.preventDefault();
      this.selectMachine(this.machines[target[event.key]].name, true);
    };
  }

  private selectMachine(name: string, focus: boolean): void {
    const switched = this.active !== name;
    this.active = name;
    Array.from(this.tabs.children).forEach((element, i) => {
      const tab = element as HTMLElement;
      const selected = this.machines[i].name === name;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      if (selected) {
        const machine = this.machines[i];
        const version = machine.files.find(file => file.report?.observedAt === machine.lastChanged)?.report?.version;
        this.version.textContent = version ? "Envtest " + version : "";
        this.roots = repositories(machine);
        this.panel.setAttribute("aria-labelledby", tab.id);
        if (focus) tab.focus();
      }
    });
    if (switched) {
      this.tree.scrollTop = 0;
      this.displayed = undefined;
    }
    this.renderTree();
  }

  private renderTree(focusKey?: string): void {
    const roots = this.roots;
    if (!roots.length) {
      this.displayed = undefined;
      this.tree.replaceChildren();
      this.digest.replaceChildren();
      add(this.digest, "div", "envstatus-empty", "Could not list reports for " + this.active + ".");
      return;
    }
    const suites = roots[0].children;
    const initial = suites.find((suite) => suite.status === "failed") ?? suites[0];
    const nav = this.navigation.get(this.active) ?? {
      selected: roots[0].key,
      expanded: new Set([...roots.map((repo) => repo.key), initial.key]),
    };
    this.navigation.set(this.active, nav);

    const active = this.container.ownerDocument.activeElement;
    const focus = focusKey ?? (this.tree.contains(active) ? active?.getAttribute("data-key") : null);
    const scroll = this.tree.scrollTop;
    this.tree.replaceChildren();
    const matches = matchingItems(roots, this.query, this.attention);
    const selected = matches.get(nav.selected) ?? roots.find((root) => matches.has(root.key));
    if (!selected) {
      add(this.tree, "div", "envstatus-empty", "No matches");
      this.displayed = undefined;
      this.digest.replaceChildren();
      add(this.digest, "div", "envstatus-empty", "No results match the filters on " + this.active + ".");
      return;
    }

    nav.selected = selected.key;
    const filtering = !!this.query || this.attention;
    const rows = new Map<string, HTMLElement>();
    const draw = (parent: HTMLElement, node: Branch) => {
      if (!matches.has(node.key)) return;
      const item = add(parent, "div", "tree-item envstatus-item");
      item.setAttribute("role", "treeitem");
      item.setAttribute("aria-selected", String(node === selected));
      const label = [node.kind, node.name, labels[node.status]];
      item.tabIndex = -1;
      item.dataset.key = node.key;
      item.dataset.kind = node.kind;
      rows.set(node.key, item);

      const row = add(item, "div", "tree-item-self envstatus-row");
      if (node === selected) row.classList.add("is-active");
      const toggle = add(row, "span", "envstatus-chevron");
      const open = filtering || nav.expanded.has(node.key);
      const expandable = node.children.some((child) => matches.has(child.key));
      const expand = () => {
        if (open) {
          nav.expanded.delete(node.key);
          if (nav.selected.startsWith(node.key + "/")) nav.selected = node.key;
        } else {
          nav.expanded.add(node.key);
        }
        this.renderTree(node.key);
      };
      if (expandable) {
        item.setAttribute("aria-expanded", String(open));
        if (!filtering) {
          this.icon(toggle, open ? "chevron-down" : "chevron-right");
          toggle.title = open ? "Collapse" : "Expand";
          toggle.onclick = (event) => { event.stopPropagation(); expand(); };
        }
      }
      indicator(row, node.status, this.icon);
      add(row, "span", "tree-item-inner envstatus-name", node.name).title = node.name;
      if (node.kind !== "test") {
        const { failed, error, warnings } = node.totals;
        label.push(tally(row, this.icon, "failure", failed + error), tally(row, this.icon, "warning", warnings));
      } else if (node.check.warnings.length) {
        const warning = add(row, "span", "envstatus-alert");
        this.icon(warning, "alert-triangle");
        warning.title = "Warnings";
      }
      item.setAttribute("aria-label", label.join(", "));
      const select = () => {
        nav.selected = node.key;
        // A filter temporarily opens the matching path. Keep it open after selection.
        if (node.kind !== "repository") nav.expanded.add(node.file.repository);
        if (node.kind === "test") nav.expanded.add(node.file.repository + "/" + node.file.suite);
        if (expandable) nav.expanded.add(node.key);
        this.renderTree(node.key);
      };
      row.onclick = select;
      item.onkeydown = (event) => {
        if (event.target !== item) return;
        if (event.key === "Enter" || event.key === " ") select();
        else if (expandable && !filtering && event.key === (open ? "ArrowLeft" : "ArrowRight")) expand();
        else if (!moveFocus(event.key, item, [...rows.values()])) return;
        event.preventDefault();
        event.stopPropagation();
      };
      if (expandable && open) {
        const group = add(item, "div", "tree-item-children envstatus-children");
        group.setAttribute("role", "group");
        for (const child of node.children) draw(group, child);
      }
    };
    for (const node of roots) draw(this.tree, node);
    const target = rows.get(focus ?? selected.key) ?? rows.get(selected.key);
    if (target) target.tabIndex = 0;
    this.tree.scrollTop = scroll;
    if (focus) target?.focus();
    if (this.displayed === selected) return;
    this.drawDigest(selected);
  }

  private drawDigest(selected: Branch): void {
    const sameBranch = this.displayed?.key === selected.key;
    const top = sameBranch ? this.digest.scrollTop : 0;
    if (!sameBranch) this.history = { selections: new Map() };
    this.displayed = selected;
    this.digest.replaceChildren();
    renderDigest(this.digest, selected, this.history, this.icon, this.testActions);
    this.digest.scrollTop = top;
  }
}

function moveFocus(key: string, item: HTMLElement, rows: HTMLElement[]): boolean {
  const index = rows.indexOf(item);
  let target: HTMLElement | null | undefined;
  switch (key) {
    case "ArrowDown": target = rows[index + 1]; break;
    case "ArrowUp": target = rows[index - 1]; break;
    case "Home": target = rows[0]; break;
    case "End": target = rows[rows.length - 1]; break;
    case "ArrowRight":
      if (item.getAttribute("aria-expanded") === "true") target = rows[index + 1];
      break;
    case "ArrowLeft": target = item.parentElement?.closest<HTMLElement>('[role="treeitem"]'); break;
    default: return false;
  }
  if (target) {
    item.tabIndex = -1;
    target.tabIndex = 0;
    target.focus();
  }
  return true;
}
