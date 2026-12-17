import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "envtest.py"


class PublicationTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.logs = self.root / "logs"
        self.env = dict(os.environ, ENVTEST_MACHINE_ID="host", ENVTEST_LOG_DIRECTORY=str(self.logs))
        (self.root / "test.yaml").write_text(
            "schema_version: 3\nchecks:\n  probe:\n    files:\n      marker: file\n",
            encoding="utf-8",
        )

    def invoke(self, *args, status=0):
        process = subprocess.run(
            [sys.executable, str(SCRIPT), "--config", "test.yaml", *args],
            cwd=self.root, env=self.env, stdin=subprocess.DEVNULL, capture_output=True, text=True,
        )
        self.assertEqual(process.returncode, status, process.stderr)
        return process

    def test_named_history_without_git_records_only_changes(self):
        args = ("--repository", "tools", "--suite", "base")
        self.invoke(*args, status=1)
        self.invoke(*args, status=1)
        (self.root / "marker").touch()
        self.assertIn("1 check in ", self.invoke(*args).stdout)
        path = self.logs / "host" / "tools" / "base.jsonl"
        entries = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]
        self.assertEqual([entry["result"]["successful"] for entry in entries], [False, True])
        for entry in entries:
            self.assertEqual(entry["repository"], "tools")
            self.assertEqual(entry["suite"], "base")

    def test_full_run_requires_safe_explicit_names_when_logging(self):
        for args in (
            (), ("--repository", "tools"), ("--suite", "base"),
            ("--repository", "../other", "--suite", "base"),
            ("--repository", "tools", "--suite", "x/y"),
        ):
            with self.subTest(args=args):
                result = self.invoke(*args, status=2)
                self.assertIn("configuration error", result.stderr)
                self.assertEqual(result.stdout, "")
        self.assertFalse(self.logs.exists())

    def test_partial_and_unlogged_runs_need_no_identifiers(self):
        self.invoke("--check", "probe", status=1)
        self.invoke("--list-checks")
        self.env.pop("ENVTEST_MACHINE_ID")
        self.invoke(status=1)
        self.assertFalse(self.logs.exists())

    def test_io_error_preserves_test_status(self):
        self.logs.touch()
        (self.root / "marker").touch()
        run = self.invoke("--repository", "tools", "--suite", "base")
        self.assertIn("result log error", run.stderr)

    def test_unrelated_or_invalid_history_is_never_extended(self):
        args = ("--repository", "tools", "--suite", "base")
        self.invoke(*args, status=1)
        path = self.logs / "host" / "tools" / "base.jsonl"
        entry = json.loads(path.read_bytes())
        (self.root / "marker").touch()
        for replacement in (
            {"schema_version": 99}, {"schema_version": True}, {"producer": {"name": "other"}},
            {"machine_id": "elsewhere"}, {"repository": "other"}, {"suite": "other"},
            {"result": {}},
        ):
            with self.subTest(replacement=replacement):
                original = json.dumps({**entry, **replacement}).encode("utf-8")
                path.write_bytes(original)
                self.assertIn("result log error", self.invoke(*args).stderr)
                self.assertEqual(path.read_bytes(), original)

    def test_check_selection_and_listing_respect_disabled_groups(self):
        (self.root / "test.yaml").write_text(
            "schema_version: 3\nchecks:\n  held: {enabled: false}\n  probe: {files: {marker: file}}\n",
            encoding="utf-8",
        )
        self.assertIn("held (inactive)", self.invoke("--list-checks").stdout)
        self.assertIn("SKIP held", self.invoke("--check", "held").stdout)
        self.assertIn("unknown check", self.invoke("--check", "missing", status=2).stderr)
        self.assertFalse(self.logs.exists())
        full = self.invoke("--repository", "tools", "--suite", "base", status=1)
        self.assertNotIn("held", full.stdout)
        self.assertIn("FAIL probe", full.stdout)
