# Architecture

The Python engine runs one suite per invocation.
The optional Envstatus plugin reads [result change logs](../README.md#result-change-logs) from a vault without invoking Python.
The two components share the report format and have independent versions and build requirements.

## Check execution

The caller chooses the consumer root, ordered configuration files, and logical names for reporting.
The [CLI](../envtest.py) separates listing, targeted checks, and full runs before execution.
The [configuration loader](../envtest/configuration.py) normalizes executable lists before merging [schema 3 configuration](../README.md#configuration) so an overlay can refine one executable without losing the rest.
Each group in a suite produces one check result, even when several primitives fail.
Full runs omit disabled groups, explicit selection reports them as skipped, and a failed `if` condition skips the group at runtime.

The [suite runner](../envtest/suite.py) evaluates groups in order and reports each result as it finishes.
[Executable lookup and shell invocation](../envtest/contracts.py) use the caller's environment.
Commands run under `--root` in PowerShell on Windows or Bash on Unix.
The engine distinguishes a launch failure, timeout, and nonzero exit before evaluating output patterns and [version constraints](../envtest/versioning.py).
Keep shell commands in trusted configuration and raw command output out of diagnostics.

An unmet expectation yields `failed` and an unexpected exception during a primitive yields `error`.
Either gives the suite exit code 1.
Warnings can accompany a passing check and skipped checks alone do not fail a run.
Invalid configuration or report identifiers stop execution with exit code 2.

## Report publication

Only full runs with nonempty `ENVTEST_MACHINE_ID` and `ENVTEST_LOG_DIRECTORY` values can publish.
The [writer](../envtest/publication.py) uses the caller's explicit `--repository` and `--suite` to locate `<log-directory>/<machine>/<repository>/<suite>.jsonl`.
Each suite has its own history so a single-suite run can update it without dropping the other suites.
A targeted `--check` run cannot replace the complete picture of a suite.

The writer emits schema 1 and checks the last entry's format, producer, and identity before extending a file.
It compares the suite outcome, counts, and ordered check identifiers, statuses, issues, and warnings.
A change appends a complete snapshot by atomically replacing the file.
Timestamps, durations, and producer version alone never trigger a write.
An unchanged rerun can therefore leave both the timestamp and the displayed engine version unchanged.
A write failure goes to standard error and preserves the suite exit code.

## Dashboard

### Latest results

The [reader model](../obsidian/src/model.ts) accepts the writer's schema 1 reports.
It checks each entry against its path, validates the timestamp and check identifiers, and reconciles counts and success with individual outcomes.
An issue on a passing check invalidates the entry.
Passing checks can have warnings, and skipped checks can carry their reason in the issues list.
Extra fields are allowed.
The suite is the only grouping between repository and test.
The tree and digest sort suites by name to keep numbered recipes in order.
The tree initially expands the first failing suite in the selected repository, or its first suite when none fail.

Each suite contributes its last valid entry, so an update to one suite cannot hide another suite's failure.
If newer entries are unreadable, the dashboard shows a warning and keeps any earlier failure visible.
A suite with only skipped checks, no checks, or an unverifiable pass has unknown status.
Any failure takes precedence over unknown results when computing machine status.
The machine passes only when every suite passes.

### Timeline

For each test in the latest readable entry, the timeline includes every valid observation for that identifier in the same file.
Each valid suite snapshot contributes a column to the shared timeline, even if none of its tests appear in the latest result.
All timelines order columns by instant, breaking ties by occurrence within the file.
The repository view combines matching columns across suites.
Suite and individual test views use their suite's columns.
Arrow keys, Home, and End follow the displayed columns.
First seen and Latest refer to the first and last observations in file order, so a clock correction can put Latest to the left of an earlier run.
The digest initially shows the 10 most recent columns with equal spacing independent of elapsed time.
Navigating beyond the visible range redraws the shared window and preserves the other tests' selections.
The first recorded observation can be later than the test's introduction.
The digest remembers a historical selection by test path and batch, including its occurrence within a repeated timestamp.
Refreshing the same branch or reloading a companion preserves the selected history and page while tests left on Latest follow new entries.
Invalid entries contribute no column.
A tick marks a missing observation and remains distinct from an explicit skipped result.
Selecting an observation updates the same status, time, and duration row above the diagnostics.
The tree and suite summaries continue to describe the latest readable results.
Failure totals include errors, warning totals count individual messages, and skipped totals appear when nonzero.
The version beside Refresh follows the selected machine's most recent readable report, even when viewing an older suite.
The dashboard makes no online, offline, or staleness claims.

### Vault and view lifecycle

The parser and aggregation have no Obsidian dependency.
The [vault reader](../obsidian/src/reader.ts) uses the vault adapter for JSONL files that may be absent from Obsidian's file index.
Directory and file failures are isolated and shown as warnings so other machines remain available.
An unreadable machine or repository directory keeps the machine visible with unknown status unless another readable suite establishes a failure.

The [plugin entry point](../obsidian/src/main.ts) supplies the Obsidian vault adapter, command, view, settings, events, and refresh timer.
The reader runs one scan at a time and combines overlapping requests into a single follow-up scan.
It publishes a completed scan even if another poll arrived while reading, so a slow vault can still make progress.
Changing the report folder discards results from the old folder, and unloading the plugin cancels pending work and suppresses publication.
The 30-second refresh covers adapter-visible JSONL updates that may not produce normal vault events.
Registered timers and listeners are cleaned up through the plugin lifecycle.

The [tree](../obsidian/src/tree.ts) groups the selected machine's reports by repository, suite, and test.
The tree and digest share totals from each suite's latest readable result.
The tree combines failed and errored tests in one column and counts each Envtest warning message in the other.
Report read errors remain separate from test warnings.
Matching items point to complete branches so filtering cannot change a repository's totals or omit a diagnostic from its digest.
The [dashboard](../obsidian/src/dashboard.ts) remembers selection and expansion per machine, keyed by the path through the tree.
The Obsidian view supplies the native search field, buttons and icons.
The tree uses Obsidian's navigation styles and exposes its hierarchy and item states to keyboard and screen reader users.
The [digest](../obsidian/src/digest.ts) renders report content as text, including multiline errors.
The build bundles local source into CommonJS `main.js` and leaves the Obsidian API external.

### Test actions

The [workspace event](../obsidian/README.md#test-actions) gives enabled companion plugins the current machine, repository, suite, vault-relative path, observation time and individual check result.
Envstatus supplies a fresh control container for the latest valid selection and removes the controls on historical selections.
An unreadable newer entry suppresses actions even when an earlier failure is still displayed.
Companions emit `envstatus:actions-changed` after adding or removing their listeners so open dashboards can rebuild their controls.
The companion owns target validation, execution, and any platform-specific dependencies.
Keep program configuration and executable code out of the report format.

The view adds a native copy button after companion controls for current failures and errors.
On click it writes plain text to the clipboard of the window containing the test.
The digest formats the selected check's identity, timestamp, outcome and issues using the same diagnostic text as the view.
