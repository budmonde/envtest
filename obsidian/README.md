# Envstatus

Envstatus is the Obsidian plugin for [Envtest](../README.md).
It displays [result change logs](../README.md#result-change-logs) in an Obsidian tab.
Choose a machine across the top, then select a repository, suite, or test in the tree.
The two columns on the right of each repository and suite show failing tests (including errors) and individual warning messages.
The counts cover the entire repository or suite even when the tree is filtered or collapsed.
The version beside **Refresh reports** comes from the selected machine's most recent readable report.
The detail pane shows the full selection with failed tests first within each suite, including diagnostic messages, warnings, and durations.
Repository and suite summaries show icons for failures, passes, warnings, and any skipped tests.
The suite summary includes its last recorded change and run time when available.

Each test header has a timeline with its latest result selected.
The row below the timeline shows the selected result's status, local date and time, and recorded duration.
Tests in the same view share columns for matching timestamps, including across suites in a repository.
A short tick marks a batch with no recorded result for that test.
The connecting line begins at the first available result and ends at the last.
The view opens on the 10 most recent batches.
Select **…** to jump to the nearest hidden result and move all timelines together.
Hover over **…** to see how many results are hidden for that test.
**First seen** and **Latest** mark the first and last results recorded for that test in the suite.
Hover over a node for its time and outcome, or select it to read the recorded diagnostics.
Select either label to jump to that observation.
Arrow keys, Home, and End follow the timeline's chronological order, even if a clock change places **Latest** before another point.
While you stay on the same branch, refreshes preserve your historical selections and tests left on **Latest** follow new results.
A triangle marks a pass with warnings, and an orange dot marks warnings alongside another outcome.

Set `ENVTEST_LOG_DIRECTORY` to `<vault>/envstatus` or synchronize your log directory there.
For example, a run with `ENVTEST_MACHINE_ID=workstation_linux`, `--repository workstation`, and `--suite base` writes the following history.

```text
envstatus/
  workstation_linux/
    workstation/
      base.jsonl
```

The tree and digest list suites by name, keeping numbered recipes in order as their status changes.

Envstatus reads [schema 1 reports](../README.md#result-change-logs) and flags unreadable entries after the last valid result.
When a machine or repository folder cannot be listed, the machine shows **Unknown** unless a readable suite already shows a failure.
Envtest saves a snapshot when a suite changes, so unchanged runs may be absent and the same test outcome can appear in consecutive snapshots.

## Build and install

Requires Node.js 22 or later, npm, and Obsidian 1.6 or later.
From the Envtest repository root, build the plugin in its own directory.

```sh
cd obsidian
npm ci
npm test
npm run build
```

Copy `main.js`, `manifest.json`, and `styles.css` into `<your-vault>/.obsidian/plugins/envstatus/`.
In Obsidian, enable community plugins, reload plugins if needed, and enable **Envstatus**.
Open **Envstatus: Open dashboard** from the command palette or use the activity icon in the ribbon.
Use the chevrons to expand or collapse branches and the names to select them.
Arrow keys navigate the tree, and Enter or Space selects the focused item.
The search field and **Needs attention only** filter narrow the tree while preserving the full digest for the selection.

The default report folder is `envstatus`, relative to the current vault.
Change the folder under **Settings → Envstatus → Report folder**, then select **Apply**.
The view refreshes after report changes, every 30 seconds while open, or when you select **Refresh reports**.

The plugin makes no network requests and reads reports through Obsidian's vault adapter.
Its only saved setting is the report folder.
Sync, report generation, authentication, and mounting remain the responsibility of the environment producing the reports.

## Test actions

Select **Copy failure details** in a failed or errored test header to copy the machine, timestamp, repository, suite, test name, status, and complete error messages as plain text.
The button works without a companion plugin and omits warnings and other tests.
Check diagnostic text for sensitive information before sharing it.

A companion plugin enabled in your vault can add buttons to test headers.
Envstatus emits the `envstatus:test-actions` workspace event with a [test context](src/digest.ts) and an empty HTML container for controls.
The event fires when rendering the latest readable result in any digest, including after a refresh.
Historical selections and reports with unreadable newer entries have no actions.

This example adds a button to copy a failing check's identifier from a companion plugin's `onload` method.
It uses Obsidian's `ButtonComponent`.

```js
const { workspace } = this.app;
const listener = workspace.on("envstatus:test-actions", ({ result }, container) => {
  if (result.status !== "failed" && result.status !== "error") return;
  new ButtonComponent(container)
    .setButtonText("Copy check name")
    .onClick(() => navigator.clipboard.writeText(result.identifier));
});
this.register(() => {
  workspace.offref(listener);
  workspace.trigger("envstatus:actions-changed");
});
workspace.trigger("envstatus:actions-changed");
```

The companion owns the action and any external program it launches.
Run actions only in response to a click.
Treat report contents as untrusted data, validate the target machine and repository, and keep executable paths and command choices outside reports.

## Development

Run `npm run dev` from `obsidian/` to rebuild `main.js` while editing.
Test development builds in a separate test vault containing synthetic reports before installing them into your working vault.
See the [Envtest project instructions](../AGENTS.md) for the shared wiki and the [dashboard workflow](../wiki/workflow.md#change-the-dashboard) for validation and packaging.

The implementation follows the [Obsidian plugin API](https://docs.obsidian.md/Plugins/Vault) and [manifest contract](https://docs.obsidian.md/Reference/Manifest).
