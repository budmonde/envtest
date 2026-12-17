# Contribution workflow

Read the [mission](mission.md) before changing behavior.
Run engine commands at the Envtest repository root and plugin commands in `obsidian/`.
The engine and plugin have independent versions.
When changing behavior or public interfaces, update the version of each affected component.

## Change the runner

Start with [check execution](architecture.md#check-execution) to identify where the behavior belongs.
Keep machine-specific expectations and suite selection in the calling project's configuration and launcher.

- For configuration changes, cover valid overlays and rejected inputs in the [configuration tests](../tests/test_configuration.py).
  Check the resolved groups with `uv run envtest.py --config test.conf.yaml --list-checks`.
- For check or diagnostic changes, extend the [suite tests](../tests/test_suite.py).
  Exercise the affected shell or executable lookup on the target platform and verify that failures identify the primitive without exposing raw output.
- For CLI selection or exit codes, use the [subprocess tests](../tests/test_publication.py) to check the complete invocation.
  Follow the [report workflow](#change-result-logs) when an edit affects what the writer sees.

Run `python -m unittest discover -s tests` with PyYAML installed.
Run the [self-check](../README.md#self-check) from the checkout with publication disabled or pointed at a temporary directory.
Expect the `envtest` group to pass.
Check `uv run envtest.py --help` against the [usage guide](../README.md#usage) for interface changes and verify `--version` against the [engine version](../envtest/__init__.py).

## Change result logs

Trace the change from [report publication](architecture.md#report-publication) through the [dashboard reader](architecture.md#latest-results).
Update the [report contract](../README.md#result-change-logs) and the affected writer and reader tests together.
Use a temporary log directory and synthetic identifiers.

1. Run the same failing suite twice and verify that the file contains one snapshot.
2. Fix the fixture and rerun the affected check with `--check`.
   The check should pass while the file still shows the failure.
   Confirm that `--list-checks` also leaves the file unchanged.
3. Run the full suite again and read the generated history with the plugin.
   Expect two timeline nodes, a passing current status, and the original diagnostic on the first node.

Run the [engine tests](#change-the-runner) and [plugin checks](#change-the-dashboard) for shared format changes.
Verify that invalid identifiers fail before execution and a mismatched final record survives a write attempt intact.

## Change the dashboard

Consult the [dashboard architecture](architecture.md#dashboard) for aggregation, timelines, vault access, and view lifecycle.
Install dependencies with `npm ci` on a fresh checkout as described in [Build and install](../obsidian/README.md#build-and-install).

Use synthetic JSON Lines fixtures when changing parsing, aggregation, scanning, or display.
Add focused tests for changes that could misrepresent machine status, hide a failing suite, or render unsafe diagnostic content.
Check both the parser contract and displayed wording when changing timestamp or health semantics.
Check that a passing result with issues is rejected and that valid warnings and skip reasons remain readable.
Run `npm test` and `npm run build` after implementation.
For changes to the shared format, follow the [report workflow](#change-result-logs).

### Scanning and refresh

Use the [reader tests](../obsidian/tests/reader.test.ts) to simulate unavailable files and directories.
Verify that an incomplete machine remains visible, known failures take precedence, and another machine's results remain independent.
Hold one read open across several refresh requests.
Expect the first scan to publish and only one follow-up scan to start.
Switch report folders during a read and unload during a queued refresh to check that obsolete results stay out of the view.

### Timelines and navigation

Compare rows with missing observations and late introductions across more than 10 batches.
Verify matching timestamps stay aligned when paging, and check that the first and latest results remain reachable by keyboard.
Include a clock reversal and confirm that arrow keys follow the visual order while the last appended result owns the actions.
Select an older result among repeated timestamps, update a different machine, and reload the companion.
Check that the same observation and page remain visible without action buttons.
Switch between two failures with different durations and verify the error starts in the same place in a narrow pane.
Confirm the version beside Refresh follows the active machine while selecting history changes only the individual test.

For layout, navigation, or view lifecycle changes, load the built plugin in a separate Obsidian test vault.
Use two machines with the same test name in multiple suites and distinct outcomes.
Check that the selected branch controls the digest, error text is visible without opening another panel, and filtering preserves repository totals.
Verify opening the dashboard, changing settings, refreshing, adding and deleting reports, switching views, and disabling the plugin during a read.
Include passing, failing, skipped, malformed, and partially synchronized reports.
Inspect the rendered hierarchy with light and dark themes and a narrow pane.
Prefer Obsidian components and theme variables for controls, icons and navigation.
DOM tests do not replace this host application check.

### Test actions

When changing [test actions](../obsidian/README.md#test-actions), use a test companion with a stand-in for external programs.
Verify that rendering, refreshing, and switching selections never execute an action.
Check that historical and partially synchronized results offer no buttons, and that disabling the companion removes its controls from open dashboards.
Verify that **Copy failure details** still works without a companion and includes all multiline errors for the selected check only.
Use a clipboard stub to check successful and denied writes without changing the operator's clipboard.

### Package and install the plugin

Keep the versions in `package.json`, `package-lock.json`, and `manifest.json` aligned.
Map that version to the minimum Obsidian version in `versions.json`.
The required distributable files are `main.js`, `manifest.json`, and `styles.css`.
Follow the [installation steps](../obsidian/README.md#build-and-install) in a test vault and confirm the dashboard appears under its command.
Generated bundles and actual vault reports are excluded from source control.

## Maintain project guidance

Update the [architecture](architecture.md), this workflow, and the affected [engine](../README.md) or [plugin](../obsidian/README.md) guide when behavior, settings, or packaging change.
Record open support decisions in the [roadmap](roadmap.md).
When moving pages, update the [project index](../AGENTS.md) and incoming links.
For Markdown additions, removals, moves, or link changes, run the installed `development-principles-instructions` skill's `scripts/md-reachability.py` from the Envtest root with `. --config wiki/reachability.json`.
Manually check changed heading anchors.
Review the diff for actual machine identifiers or private diagnostic output before staging or committing.
