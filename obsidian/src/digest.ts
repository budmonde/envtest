import { isFailure, type CheckResult, type Issue, type ReportFile, type Status } from "./model.ts";
import type { Branch, Test, Totals } from "./tree.ts";

export type DrawIcon = (element: HTMLElement, name: string) => void;

export interface TestContext {
  machine: string;
  repository: string;
  suite: string;
  path: string;
  observedAt: string;
  result: CheckResult;
}

export type TestActions = (context: TestContext, container: HTMLElement) => void;

export function add<K extends keyof HTMLElementTagNameMap>(
  parent: HTMLElement, tag: K, className = "", text = "",
): HTMLElementTagNameMap[K] {
  const el = parent.ownerDocument.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  parent.appendChild(el);
  return el;
}

const symbols: Record<Status, string> = {
  passed: "check-circle-2", failed: "x-circle", error: "alert-octagon",
  skipped: "minus-circle", unknown: "help-circle",
};

export const labels: Record<Status, string> = {
  passed: "Passed", failed: "Failed", error: "Error", skipped: "Skipped", unknown: "Unknown",
};

export function indicator(parent: HTMLElement, status: Status, icon: DrawIcon, showLabel = false): void {
  const mark = add(parent, "span", "envstatus-mark");
  mark.dataset.status = status;
  mark.title = labels[status];
  const symbol = add(mark, "span");
  symbol.setAttribute("aria-hidden", "true");
  icon(symbol, symbols[status]);
  if (showLabel) mark.append(labels[status]);
}

function elapsed(seconds: number): string {
  if (seconds < 1) return seconds > 0 && seconds < 0.001 ? "<1 ms" : Math.round(seconds * 1000) + " ms";
  return Number(seconds.toFixed(2)) + " s";
}

const tallyIcons = { failure: symbols.failed, passed: symbols.passed, warning: "alert-triangle", skipped: symbols.skipped };

export function tally(parent: HTMLElement, icon: DrawIcon, kind: keyof typeof tallyIcons, count: number): string {
  const el = add(parent, "span", "envstatus-tally");
  const plural = (kind === "failure" || kind === "warning") && count !== 1;
  el.dataset.kind = kind;
  el.title = count + " " + kind + (plural ? "s" : "");
  el.setAttribute("role", "img");
  el.setAttribute("aria-label", el.title);
  if (!count) el.classList.add("is-zero");
  icon(add(el, "span"), tallyIcons[kind]);
  el.append(String(count));
  return el.title;
}

function summary(parent: HTMLElement, totals: Totals, icon: DrawIcon): HTMLElement {
  const row = add(parent, "div", "envstatus-meta");
  const counts = add(row, "span", "envstatus-counts");
  tally(counts, icon, "failure", totals.failed + totals.error);
  tally(counts, icon, "passed", totals.passed);
  tally(counts, icon, "warning", totals.warnings);
  if (totals.skipped) tally(counts, icon, "skipped", totals.skipped);
  return row;
}

function timing(parent: HTMLElement, observedAt: string, duration?: number): void {
  const group = add(parent, "span", "envstatus-timing");
  const time = add(group, "time", "", timestamp.format(new Date(observedAt)));
  time.dateTime = observedAt;
  time.title = observedAt;
  if (duration !== undefined) add(group, "span", "envstatus-time", elapsed(duration)).title = "Run time";
}

function reportWarning(parent: HTMLElement, file: ReportFile): void {
  if (file.warning) add(parent, "div", "envstatus-warning", "Current result unknown. " + file.warning);
}

const noDiagnostic = "No diagnostic was recorded.";

function diagnostic(kind: string, issue: Issue) {
  const heading = [kind, issue.primitive, issue.identifier].filter(Boolean).join(" / ");
  return { heading, text: issue.diagnostic || "No diagnostic text." };
}

export function failureText({ machine, repository, suite, observedAt, result }: TestContext): string {
  const header = `Envtest · ${machine} · ${observedAt}\n${repository} / ${suite} / ${result.identifier} · ${labels[result.status]}`;
  const errors = result.issues.map((issue) => {
    const { heading, text } = diagnostic("Issue", issue);
    return heading + "\n" + text;
  });
  return header + "\n\n" + (errors.join("\n\n") || noDiagnostic);
}

function messages(parent: HTMLElement, check: CheckResult): void {
  if (isFailure(check) && !check.issues.length) add(parent, "p", "envstatus-muted", noDiagnostic);
  for (const [kind, items] of [["Issue", check.issues], ["Warning", check.warnings]] as const) {
    for (const issue of items) {
      const box = add(parent, "div", "envstatus-message");
      box.dataset.kind = kind;
      const { heading, text } = diagnostic(kind, issue);
      add(box, "div", "envstatus-reason", heading);
      add(box, "pre", "", text);
    }
  }
}

const day = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const timestamp = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });

const batchLimit = 10;

export interface DigestState {
  selections: Map<string, string>;
  firstColumn?: string;
}

class BatchWindow {
  private readonly positions = new Map<string, number>();
  private readonly rows: (() => void)[] = [];
  readonly times: string[];
  private readonly ids: string[];
  start: number;
  readonly size: number;

  constructor(files: ReportFile[], readonly state: DigestState) {
    const times = new Map<string, string>();
    for (const file of files) {
      for (const { batchId, observedAt } of file.report?.batches ?? []) times.set(batchId, observedAt);
    }
    this.ids = [...times.keys()].sort(new Intl.Collator("en", { numeric: true }).compare);
    this.times = this.ids.map((id, index) => {
      this.positions.set(id, index);
      return timestamp.format(new Date(times.get(id)!));
    });
    this.size = Math.min(batchLimit, times.size);
    const latest = times.size - this.size;
    this.start = Math.min(latest, this.positions.get(state.firstColumn ?? "") ?? latest);
    if (this.start === latest) state.firstColumn = undefined;
  }

  position(batch: string): number { return this.positions.get(batch)!; }
  get end(): number { return this.start + this.size; }
  get older(): boolean { return this.start > 0; }
  get newer(): boolean { return this.end < this.positions.size; }

  register(draw: () => void): void {
    this.rows.push(draw);
    draw();
  }

  reveal(position: number): void {
    const max = this.positions.size - this.size;
    if (position < this.start) this.start = Math.max(0, position - this.size + 1);
    else if (position >= this.end) this.start = Math.min(max, position);
    else return;
    this.state.firstColumn = this.newer ? this.ids[this.start] : undefined;
    for (const draw of this.rows) draw();
  }
}

function testHistory(
  parent: HTMLElement, header: HTMLElement, test: Test, batches: BatchWindow,
  icon: DrawIcon, actions?: TestActions,
): void {
  const { file, check, key } = test;
  const { history } = check;
  const last = history.length - 1;
  const controls = actions && !file.warning ? add(header, "span", "envstatus-test-actions") : null;
  const timeline = add(parent, "div", "envstatus-timeline");
  timeline.setAttribute("role", "group");
  timeline.setAttribute("aria-label", "Recorded results for " + check.identifier);
  const track = add(timeline, "div", "envstatus-track");
  const resultLine = add(parent, "div", "envstatus-result");
  const details = add(parent, "div", "envstatus-details");
  const first = history[0].observedAt;
  const latest = history[last].observedAt;
  const format = day.format(new Date(first)) === day.format(new Date(latest)) ? timestamp : day;
  const positions = history.map(item => batches.position(item.batchId));
  const ordered = positions.map((position, index) => ({ position, index })).sort((a, b) => a.position - b.position);
  const byPosition = new Map(ordered.map(({ position, index }) => [position, index]));
  const nodes = new Map<number, HTMLButtonElement>();
  const saved = batches.state.selections.get(key);
  let current = saved ? history.findIndex(item => item.batchId === saved) : last;
  if (current < 0) current = last;

  function title(index: number): string {
    const { observedAt, result } = history[index];
    const warnings = result.warnings.length;
    const label = [timestamp.format(new Date(observedAt)), labels[result.status]];
    if (index === 0) label.unshift("First seen");
    else if (index === last) label.unshift("Latest");
    if (warnings) label.push(warnings + (warnings === 1 ? " warning" : " warnings"));
    if (result.duration !== undefined) label.push(elapsed(result.duration));
    return label.join(" · ");
  }

  function point(index: number, column: number): void {
    const { result } = history[index];
    const node = add(track, "button", "envstatus-point");
    node.style.gridColumn = String(column);
    node.title = title(index);
    node.setAttribute("aria-label", node.title);
    node.dataset.status = result.status;
    const warnings = result.warnings.length > 0;
    if (warnings) node.classList.add("has-warnings");
    icon(node, warnings && result.status === "passed" ? "alert-triangle" : symbols[result.status]);
    node.onclick = () => select(index);
    node.onkeydown = (event) => {
      const column = ordered.findIndex(item => item.index === index);
      const targets: Record<string, number> = { ArrowLeft: column - 1, ArrowRight: column + 1, Home: 0, End: last };
      const target = ordered[targets[event.key]];
      if (!target) return;
      event.preventDefault();
      jump(target.index);
    };
    nodes.set(index, node);
  }

  function more(column: number, index: number, count: number, direction: string): void {
    const button = add(track, "button", "envstatus-more", "…");
    button.style.gridColumn = String(column);
    button.title = `${count} ${direction} ${count === 1 ? "result" : "results"} for ${check.identifier} · Jump to ${batches.times[positions[index]]}`;
    button.setAttribute("aria-label", button.title);
    button.onclick = () => jump(index);
  }

  batches.register(() => {
    track.replaceChildren();
    nodes.clear();
    const offset = batches.older ? 2 : 1;
    const columns = batches.size + Number(batches.older) + Number(batches.newer);
    timeline.style.setProperty("--envstatus-columns", String(columns));
    const older = ordered.filter(item => item.position < batches.start);
    const newer = ordered.filter(item => item.position >= batches.end);
    if (older.length) more(1, older[older.length - 1].index, older.length, "older");
    for (let pos = batches.start; pos < batches.end; pos++) {
      const column = pos - batches.start + offset;
      const index = byPosition.get(pos);
      if (index !== undefined) point(index, column);
      else {
        const gap = add(track, "span", "envstatus-gap");
        gap.style.gridColumn = String(column);
        gap.title = "No result recorded · " + batches.times[pos];
      }
    }
    if (newer.length) more(columns, newer[0].index, newer.length, "newer");
    const start = older.length ? 1 : ordered[0].position - batches.start + offset;
    const end = newer.length ? columns : ordered[last].position - batches.start + offset;
    if (start < end) {
      const line = add(track, "span", "envstatus-connector");
      line.style.gridColumn = `${start} / ${end + 1}`;
    }
    markSelection();
  });

  function jump(index: number): void {
    batches.reveal(positions[index]);
    select(index);
    nodes.get(index)!.focus();
  }

  function endpoint(dates: HTMLElement, index: number, label: string): void {
    const { observedAt } = history[index];
    const target = add(dates, "button", "envstatus-jump");
    target.onclick = () => jump(index);
    const time = add(target, "time", "", label + " " + format.format(new Date(observedAt)));
    time.dateTime = observedAt;
    time.title = title(index);
  }
  if (last) {
    const dates = add(timeline, "div", "envstatus-dates");
    endpoint(dates, 0, "First seen");
    endpoint(dates, last, "Latest");
  }

  function markSelection(): void {
    const focus = nodes.has(current) ? current : nodes.keys().next().value;
    for (const [i, node] of nodes) {
      node.tabIndex = i === focus ? 0 : -1;
      node.setAttribute("aria-pressed", String(i === current));
    }
  }

  function select(index: number): void {
    current = index;
    if (index === last) batches.state.selections.delete(key);
    else batches.state.selections.set(key, history[index].batchId);
    markSelection();
    const { observedAt, result } = history[index];
    resultLine.replaceChildren();
    indicator(resultLine, result.status, icon, true);
    timing(resultLine, observedAt, result.duration);
    details.replaceChildren();
    if (controls) {
      // Keep the title's footprint when a historical result has no actions.
      if (index === last) {
        controls.style.minWidth = "";
        controls.style.minHeight = "";
        controls.replaceChildren();
        const { machine, repository, suite, path } = file;
        actions?.({ machine, repository, suite, path, observedAt, result }, controls);
      } else if (controls.childElementCount) {
        const { width, height } = controls.getBoundingClientRect();
        controls.style.minWidth = width + "px";
        controls.style.minHeight = height + "px";
        controls.replaceChildren();
      }
    }
    messages(details, result);
  }
  select(current);
}

export function renderDigest(parent: HTMLElement, selected: Branch, state: DigestState, icon: DrawIcon, actions?: TestActions): void {
  const { kind } = selected;
  const file = kind === "repository" ? selected.children[0].file : selected.file;
  const path = [file.machine];
  if (kind !== "repository") path.push(file.repository);
  if (kind === "test") path.push(file.suite);
  add(parent, "div", "envstatus-crumbs", path.join("  /  "));
  const heading = add(parent, "div", "envstatus-heading");
  const icons = { repository: "git-fork", suite: "layers", test: "test-tube-2" };
  icon(add(heading, "span", "envstatus-type"), icons[kind]);
  add(heading, "h2", "", selected.name);

  if (kind === "test") {
    reportWarning(parent, file);
    testHistory(parent, heading, selected, new BatchWindow([file], state), icon, actions);
    add(parent, "div", "envstatus-source", file.path);
    return;
  }

  const suites = kind === "repository" ? selected.children : [selected];
  const batches = new BatchWindow(suites.map(suite => suite.file), state);
  if (kind === "repository") summary(parent, selected.totals, icon);
  for (const suite of suites) {
    const source = suite.file;
    const section = add(parent, "section", "envstatus-group");
    if (kind === "repository") {
      const title = add(section, "div", "envstatus-heading");
      add(title, "h3", "", suite.name);
    }
    reportWarning(section, source);
    if (!source.report) {
      add(section, "div", "envstatus-source", source.path);
      continue;
    }
    const meta = summary(section, suite.totals, icon);
    meta.title = "Last result change";
    timing(meta, source.report.observedAt, source.report.duration);
    if (!suite.children.length) add(section, "p", "envstatus-muted", "No tests recorded");
    for (const test of suite.children) {
      const row = add(section, "div", "envstatus-test");
      const line = add(row, "div", "envstatus-line");
      add(line, "span", "envstatus-name", test.name);
      testHistory(row, line, test, batches, icon, actions);
    }
    add(section, "div", "envstatus-source", source.path);
  }
}
