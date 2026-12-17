import tempfile
import unittest
from pathlib import Path

from envtest.configuration import ConfigurationError, load_configuration


class ConfigurationTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)

    def tearDown(self) -> None:
        self.temporary.cleanup()

    def load(self, *documents: str):
        paths = []
        for index, document in enumerate(documents):
            path = self.root / "{}.yaml".format(index)
            path.write_text(document, encoding="utf-8")
            paths.append(path)
        return load_configuration(paths)

    def test_parses_paths_shorthand_and_expanded_contracts(self) -> None:
        configuration = self.load(
            """\
schema_version: 3
checks:
  toolchain:
    paths: [go, gofmt]
  powershell:
    paths:
      pwsh:
        locations: [\"%ProgramFiles%/WindowsApps\"]
        candidate_count: 2
"""
        )

        toolchain, powershell = configuration.checks
        self.assertEqual(
            tuple(contract.command for contract in toolchain.paths),
            ("go", "gofmt"),
        )
        self.assertEqual(powershell.paths[0].command, "pwsh")
        self.assertEqual(
            powershell.paths[0].expected_locations,
            ("%ProgramFiles%/WindowsApps",),
        )
        self.assertEqual(powershell.paths[0].candidate_count, 2)

    def test_normalizes_shorthand_before_merging_overlays(self) -> None:
        configuration = self.load(
            """\
schema_version: 3
checks:
  fzf:
    paths: [fzf]
""",
            """\
schema_version: 3
checks:
  fzf:
    paths: [fzf-tmux]
""",
        )

        self.assertEqual(
            tuple(contract.command for contract in configuration.checks[0].paths),
            ("fzf", "fzf-tmux"),
        )

    def test_rejects_schema_version_two(self) -> None:
        with self.assertRaisesRegex(ConfigurationError, "schema_version must be 3"):
            self.load(
                """\
schema_version: 2
checks:
  git:
    paths: [git]
"""
            )

    def test_rejects_singular_path_in_schema_version_three(self) -> None:
        with self.assertRaisesRegex(ConfigurationError, "unknown key 'path'"):
            self.load(
                """\
schema_version: 3
checks:
  git:
    path: [git]
"""
            )

    def test_rejects_duplicate_shorthand_commands(self) -> None:
        with self.assertRaisesRegex(ConfigurationError, "duplicate commands"):
            self.load(
                """\
schema_version: 3
checks:
  go:
    paths: [go, go]
"""
            )

    def test_requires_explicit_mappings_and_list_locations(self) -> None:
        for checks in (
            "null",
            "{git: null}",
            "{git: {paths: [git], files: null}}",
            "{git: {paths: {git: {locations: /bin}}}}",
            "{git: {paths: {git: {locations: []}}}}",
            "{git: {paths: [git], null: old}}",
        ):
            with self.subTest(checks=checks), self.assertRaises(ConfigurationError):
                self.load("schema_version: 3\nchecks: " + checks)

    def test_mixed_path_forms_merge_by_executable(self) -> None:
        config = self.load(
            "schema_version: 3\nchecks: {tools: {paths: [git, rg]}}",
            "schema_version: 3\nchecks: {tools: {paths: {git: {locations: [/bin]}}}}",
        )
        git, rg = config.checks[0].paths
        self.assertEqual((git.command, git.expected_locations), ("git", ("/bin",)))
        self.assertEqual((rg.command, rg.expected_locations), ("rg", ()))

    def test_accepts_command_version_constraints(self) -> None:
        configuration = self.load(
            """\
schema_version: 3
checks:
  python:
    commands:
      version: [python3 --version, '>=3.8', '<=3.14.2']
"""
        )

        self.assertEqual(
            configuration.checks[0].commands[0].patterns,
            (">=3.8", "<=3.14.2"),
        )

    def test_rejects_invalid_command_version_constraints(self) -> None:
        with self.assertRaisesRegex(
            ConfigurationError, "invalid version constraint"
        ):
            self.load(
                """\
schema_version: 3
checks:
  python:
    commands:
      version: [python3 --version, '>=three']
"""
            )


if __name__ == "__main__":
    unittest.main()
