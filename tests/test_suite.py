import io
import os
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

from envtest.configuration import (
    CheckGroup,
    CommandCheck,
    PathCheck,
)
from envtest.contracts import CommandResult, expand_path, path_candidates, path_is_within
from envtest.suite import (
    CheckResult,
    print_environment_check,
    run_environment_checks,
)


class FlushTrackingStream(io.StringIO):
    def __init__(self) -> None:
        super().__init__()
        self.flush_count = 0

    def flush(self) -> None:
        self.flush_count += 1
        super().flush()


class SuiteTests(unittest.TestCase):
    def test_paths_expand_the_callers_environment_once(self) -> None:
        with patch.dict(os.environ, {"TOOLS": "bin", "LITERAL": "$TOOLS"}):
            self.assertEqual(expand_path("$TOOLS/compiler"), Path("bin/compiler"))
            self.assertEqual(expand_path("$LITERAL/compiler"), Path("$TOOLS/compiler"))

    def test_path_search_counts_a_repeated_directory_once(self) -> None:
        executable = Path(sys.executable)
        directory = str(executable.parent)
        with patch.dict(os.environ, {"PATH": os.pathsep.join([directory, directory])}):
            self.assertEqual(path_candidates(executable.name), (executable,))
        self.assertTrue(path_is_within(executable, executable.parent))
        self.assertFalse(path_is_within(executable, executable.parent / "other"))

    def test_reports_each_check_before_starting_the_next_one(self) -> None:
        groups = tuple(
            CheckGroup(identifier, True, None, (), (), (), ())
            for identifier in ("first", "second")
        )
        events = []

        def run_group(group: CheckGroup, root: Path) -> CheckResult:
            events.append("run {}".format(group.identifier))
            return CheckResult(group.identifier, "passed", 0)

        def report(check: CheckResult) -> None:
            events.append("report {}".format(check.identifier))

        with patch("envtest.suite._run_group", side_effect=run_group):
            result = run_environment_checks(groups, Path.cwd(), report)

        self.assertEqual(
            events,
            ["run first", "report first", "run second", "report second"],
        )
        self.assertEqual(
            tuple(check.identifier for check in result.checks),
            ("first", "second"),
        )

    def test_print_environment_check_flushes_output(self) -> None:
        stream = FlushTrackingStream()

        print_environment_check(CheckResult("example", "passed", 0), stream=stream)

        self.assertEqual(stream.getvalue(), "PASS example\n")
        self.assertEqual(stream.flush_count, 1)

    def test_checks_every_executable_in_a_group(self) -> None:
        group = CheckGroup(
            "toolchain",
            True,
            None,
            (),
            (),
            (
                PathCheck("compiler", (), None),
                PathCheck("formatter", (), None),
            ),
            (),
        )

        with patch(
            "envtest.suite.path_candidates",
            side_effect=((Path("/bin/compiler"),), ()),
        ):
            result = run_environment_checks([group], Path.cwd())

        self.assertEqual(result.checks[0].status, "failed")
        self.assertEqual(result.checks[0].issues[0].identifier, "formatter")

    def test_command_diagnostics_distinguish_timeouts_launch_errors_and_exit_codes(self) -> None:
        group = CheckGroup(
            "example", True, None, (), (), (),
            (CommandCheck("command", "probe-command", (), 30),),
        )
        cases = (
            (subprocess.TimeoutExpired("probe-command", 30), "command timed out after 30 seconds"),
            (FileNotFoundError(2, "No such file or directory"), "could not start command: No such file or directory"),
        )
        for error, expected in cases:
            with self.subTest(error=type(error).__name__):
                with patch("envtest.contracts.subprocess.run", side_effect=error):
                    result = run_environment_checks([group], Path.cwd()).checks[0]
                self.assertEqual(result.status, "failed")
                self.assertEqual(result.issues[0].diagnostic, expected)

        completed = subprocess.CompletedProcess([], -1, "", "private command output")
        with patch("envtest.contracts.subprocess.run", return_value=completed):
            result = run_environment_checks([group], Path.cwd()).checks[0]
        self.assertEqual(result.issues[0].diagnostic, "returned exit code -1")

    def test_accepts_versions_at_inclusive_constraint_boundaries(self) -> None:
        group = CheckGroup(
            "python",
            True,
            None,
            (),
            (),
            (),
            (
                CommandCheck(
                    "version",
                    "python3 --version",
                    ("^Python", ">=3.9", ">=3.14", "<=3.14.0"),
                ),
            ),
        )

        with patch(
            "envtest.suite.shell_command_result",
            return_value=CommandResult(0, "Python 3.14.0\n", ""),
        ):
            result = run_environment_checks([group], Path.cwd())

        self.assertEqual(result.checks[0].status, "passed")

    def test_reports_versions_outside_constraints(self) -> None:
        group = CheckGroup(
            "python",
            True,
            None,
            (),
            (),
            (),
            (
                CommandCheck(
                    "version",
                    "python3 --version",
                    (">=3.15", "<=3.13"),
                ),
            ),
        )

        with patch(
            "envtest.suite.shell_command_result",
            return_value=CommandResult(0, "Python 3.14.0\n", ""),
        ):
            result = run_environment_checks([group], Path.cwd())

        self.assertEqual(result.checks[0].status, "failed")
        self.assertEqual(
            result.checks[0].issues[0].diagnostic,
            "version 3.14.0 did not satisfy constraint '>=3.15'; "
            "version 3.14.0 did not satisfy constraint '<=3.13'",
        )

    def test_reports_missing_version_for_constraint(self) -> None:
        group = CheckGroup(
            "tool",
            True,
            None,
            (),
            (),
            (),
            (CommandCheck("version", "tool --version", (">=1.0",)),),
        )

        with patch(
            "envtest.suite.shell_command_result",
            return_value=CommandResult(0, "development build\n", ""),
        ):
            result = run_environment_checks([group], Path.cwd())

        self.assertEqual(result.checks[0].status, "failed")
        self.assertIn(
            "did not find a numeric version",
            result.checks[0].issues[0].diagnostic,
        )


if __name__ == "__main__":
    unittest.main()
