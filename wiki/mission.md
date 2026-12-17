# Mission

Envtest helps people verify that a machine is set up as intended and find the check that explains a failure.
They can run checks in a terminal, keep a local history of changes, and inspect results from several machines in Obsidian.

## Running checks

The calling project defines the expected environment, selects checks, and names its repositories and suites.
Envtest evaluates those expectations and explains failures at the level of a specific link, file, executable, or command.
Keep the runner usable on its own, including when reporting is disabled or the report directory is unavailable.
Leave installation and repair to the caller.

## Reading results

A report records a change in a suite's results.
Keep the history useful for diagnosis without storing raw command output.
Use recorded timestamps to describe observations and avoid inferring machine availability or the last time a check ran.

Envstatus, the optional Obsidian plugin, lets readers trace a machine's status through repositories and suites to a check and its diagnostics.
Keep failures visible when other suites update and distinguish unreadable data from passing results.
Read reports without changing them and display diagnostics as plain text.
The vault owner controls synchronization, machine access, and any external actions.
