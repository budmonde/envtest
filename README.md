# envtest

`envtest` runs YAML-defined checks for installed links, files, executables, and shell commands.
The caller chooses the configuration files and the name of each report.

## Usage

Run the script through uv from a checkout or submodule.
The script declares its Python and PyYAML requirements.

```powershell
uv run envtest.py --root C:\path\to\consumer --config C:\path\to\consumer\test.conf.yaml
```

Use `--root` for the checkout being tested.
It defaults to the current working directory.
Repeat `--config` to layer files in order.
Later mappings merge recursively and lists replace earlier lists after path normalization.

```bash
uv run envtest.py \
  --root /path/to/consumer \
  --config /path/to/consumer/test.conf.yaml \
  --config /path/to/consumer/test.unix.conf.yaml
```

Use `--check <identifier>` repeatedly to select named groups, `--list-checks` to inspect the resolved contract, and `--verbose` for detailed diagnostics and unexpected tracebacks.
Use `--repository <identifier> --suite <identifier>` to identify a result history when logging is enabled.
Use `--help` for command options and `--version` to check the engine version.

## Consumer integration

For example, a launcher can run a recipe's shared and platform checks together under one suite name.

```powershell
uv run "$PSScriptRoot\envtest\envtest.py" `
  --root $PSScriptRoot `
  --repository workstation `
  --suite base `
  --config "$PSScriptRoot\test.conf.yaml" `
  --config "$PSScriptRoot\test.windows.conf.yaml" `
  @args
```

Run each suite separately so that a single-recipe run updates the same file as a full plan.

## Configuration

Configuration files use `schema_version: 3` and a `checks` mapping.
Each check group can use the following fields.

| Field | Purpose |
| --- | --- |
| `links` | Map installed targets to source paths relative to `--root`. |
| `files` | Map required paths to `file` or `directory`. |
| `paths` | Require executables on `PATH` and optionally constrain their selected locations or candidate counts. |
| `commands` | Run named native-shell commands and optionally check output with regular expressions or inclusive numeric version constraints. |

Use `if` to skip a group when a native-shell command exits nonzero.
Use `enabled: false` to disable a group through a later configuration overlay.
File paths, link targets, and executable locations support `~` and environment variable expansion.
Set variables in the calling environment before running Envtest.

```yaml
schema_version: 3

checks:
  git:
    links:
      "~/.config/git": config/git
    paths: [git]
    commands:
      version: [git --version, git version, '>=2.40', '<=3']

  fzf:
    paths:
      fzf:
        locations: ["$XDG_DATA_HOME/fzf/bin"]

  powershell:
    paths:
      pwsh:
        locations: ["%ProgramFiles%/WindowsApps"]
        candidate_count: 2
```

Use the list shorthand when a group only needs executable resolution checks.

```yaml
schema_version: 3
checks:
  go:
    paths: [go, gofmt]
```

Use the mapping form when an executable needs location or candidate-count constraints.
When supplied, `locations` is a nonempty list of directory paths.
Path lists normalize to mappings before configuration overlays merge, so separate configurations can add executables to the same group.

For a command, use a list containing the command followed by its output patterns, or a mapping with `command`, optional `patterns`, and an optional positive integer `timeout` in seconds.
The default timeout is 10 seconds.
Commands and `if` conditions run through Bash on Unix and PowerShell on Windows.
The child shell inherits the caller environment, does not reload profiles, and runs with `--root` as its working directory.
Captured command output is used only for contract evaluation and is never printed.
Diagnostics distinguish a startup error, a timeout with its configured limit, and a nonzero exit code.

Command patterns beginning with `>=` or `<=` are inclusive version constraints.
Envtest compares the first numeric version in the captured output by integer segments and treats omitted trailing segments as zero, so `3.14` and `3.14.0` are equal.
Quote constraints in YAML, as in `'>=3.8'` or `'<=4.0'`.
Other patterns are regular expressions.
Prefix a pattern with `!` to fail when it matches.

The default renderer prints and flushes one color-coded status line as each group finishes, expands failures to the failed primitive names, and ends with an aggregate summary.
Set `NO_COLOR` to disable terminal colors.

## Result change logs

Envtest can maintain an opt-in JSON Lines history of result state changes.
Publication activates only when both `ENVTEST_MACHINE_ID` and `ENVTEST_LOG_DIRECTORY` are nonempty.
When either variable is absent, envtest performs no persistent writes and retains its normal output and exit behavior.

`ENVTEST_MACHINE_ID` supplies a caller-defined machine identifier.
`ENVTEST_LOG_DIRECTORY` supplies the local publication root.
For a full run with logging enabled, supply both `--repository` and `--suite`.
Choose stable identifiers so a change of checkout directory or Git remote keeps the same history.
Identifiers must start and end with a letter or digit and may contain periods, underscores, and hyphens in between.

```bash
export ENVTEST_MACHINE_ID=workstation_linux
export ENVTEST_LOG_DIRECTORY=/path/to/environment-results

uv run envtest.py \
  --root /path/to/consumer \
  --config /path/to/consumer/test.conf.yaml \
  --repository workstation \
  --suite base
```

Envtest writes each named suite to its own file.

```text
<log-directory>/<machine-id>/<repository>/<suite>.jsonl
```

Missing or invalid publication identifiers produce a configuration error (exit code 2) before checks run.
The JSON Lines report format uses `schema_version: 1`.
Each entry contains the UTC observation time, producer version, machine, repository, suite, aggregate counts, and per-check outcomes.
Diagnostics are limited to envtest's structured issues and warnings; captured command output and unexpected tracebacks are not published.

The first completed full-suite run appends an entry.
Later runs append only when the check set, outcome, issue, or warning state changes.
Timestamps and durations are recorded but excluded from change detection.
Targeted `--check` runs and `--list-checks` never publish and require no report identifiers.

The writer checks the last entry's format and identity before appending a change.
An unsupported format or a mismatched machine, repository, or suite leaves the file untouched.
The log is replaced atomically after a changed entry is serialized successfully.
A publication failure is reported separately and does not alter the environment test exit status.

## Obsidian dashboard

[Envstatus](obsidian/README.md) is the optional Obsidian interface for Envtest.
It shows the latest results by machine, repository, and suite, with a timeline and diagnostics for each check.
Set `ENVTEST_LOG_DIRECTORY` to `<vault>/envstatus` or sync your [result change logs](#result-change-logs) into that folder.
Follow the [plugin build and installation guide](obsidian/README.md#build-and-install) to open the dashboard.
Node.js is only needed to build or develop the plugin.

## Self-check

Run the repository's self-check from its root.

```text
uv run envtest.py --config test.conf.yaml --repository envtest --suite self
```

Run the unit tests with `python -m unittest discover -s tests` in an environment with PyYAML installed.

## Contributing

Start with the [project instructions](AGENTS.md) for the repository wiki.
The [contribution workflow](wiki/workflow.md) explains how to test engine, report format, and dashboard changes.
