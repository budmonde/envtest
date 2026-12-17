import json
import os
import re
import tempfile
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Mapping, Optional

from envtest import __version__
from envtest.suite import CheckIssue, SuiteResult


RESULT_LOG_SCHEMA_VERSION = 1
PATH_SEGMENT_PATTERN = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?")


class ResultLogError(RuntimeError):
    pass


@dataclass(frozen=True)
class ResultLog:
    directory: Path
    machine_id: str
    repository: str
    suite: str

    def append(self, result: SuiteResult) -> None:
        path = self.directory / self.machine_id / self.repository / (self.suite + ".jsonl")
        timestamp = datetime.now(timezone.utc).isoformat(timespec="seconds")
        entry = {
            "schema_version": RESULT_LOG_SCHEMA_VERSION,
            "observed_at": timestamp.replace("+00:00", "Z"),
            "producer": {"name": "envtest", "version": __version__},
            "machine_id": self.machine_id,
            "repository": self.repository,
            "suite": self.suite,
            "result": _serialize_result(result),
        }
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            existing = path.read_text(encoding="utf-8") if path.exists() else ""
            if not _unchanged(existing, entry, path):
                _replace_with_appended_entry(path, existing, entry)
        except (OSError, UnicodeError) as error:
            raise ResultLogError("cannot update result log {}".format(path)) from error


def result_log(repository: Optional[str], suite: Optional[str]) -> Optional[ResultLog]:
    machine_id = os.environ.get("ENVTEST_MACHINE_ID", "").strip()
    log_directory = os.environ.get("ENVTEST_LOG_DIRECTORY", "").strip()
    if not machine_id or not log_directory:
        return None
    if not repository or not suite:
        raise ResultLogError("result logging requires --repository and --suite")
    return ResultLog(
        Path(os.path.expandvars(log_directory)).expanduser(),
        _path_segment(machine_id, "ENVTEST_MACHINE_ID"),
        _path_segment(repository, "--repository"),
        _path_segment(suite, "--suite"),
    )


def _path_segment(value: str, name: str) -> str:
    if PATH_SEGMENT_PATTERN.fullmatch(value) is None:
        raise ResultLogError(
            "{} must contain only letters, numbers, '.', '_', or '-'".format(name)
        )
    return value


def _serialize_result(result: SuiteResult) -> Dict[str, Any]:
    return {
        "successful": result.successful,
        "counts": result.counts,
        "duration_seconds": round(result.duration_seconds, 6),
        "checks": [
            {
                "identifier": check.identifier,
                "status": check.status,
                "duration_seconds": round(check.duration_seconds, 6),
                "issues": [_issue(issue) for issue in check.issues],
                "warnings": [_issue(warning) for warning in check.warnings],
            }
            for check in result.checks
        ],
    }


def _issue(issue: CheckIssue) -> Dict[str, str]:
    return {
        "primitive": issue.primitive,
        "identifier": issue.identifier,
        "diagnostic": issue.diagnostic,
    }


def _unchanged(existing: str, entry: Mapping[str, Any], path: Path) -> bool:
    last = existing.rstrip().rsplit("\n", 1)[-1]
    if not last:
        return False
    try:
        previous = json.loads(last)
        version = previous["schema_version"]
        if (
            type(version) is not int
            or version != RESULT_LOG_SCHEMA_VERSION
            or previous["producer"]["name"] != "envtest"
        ):
            raise ResultLogError("unsupported report format: {}".format(path))
        if any(previous[key] != entry[key] for key in ("machine_id", "repository", "suite")):
            raise ResultLogError("report identity does not match its path: {}".format(path))
        return _result_state(previous["result"]) == _result_state(entry["result"])
    except (ValueError, KeyError, TypeError) as error:
        raise ResultLogError("invalid final report entry: {}".format(path)) from error


def _result_state(result: Mapping[str, Any]) -> tuple:
    checks = result["checks"]
    if not isinstance(checks, list):
        raise ValueError("checks must be a list")
    return result["successful"], result["counts"], [
        (check["identifier"], check["status"], check["issues"], check["warnings"])
        for check in checks
    ]


def _replace_with_appended_entry(
    path: Path, existing: str, entry: Mapping[str, Any]
) -> None:
    descriptor, temporary_name = tempfile.mkstemp(
        dir=str(path.parent), prefix=".{}-".format(path.name), suffix=".tmp"
    )
    temporary_path = Path(temporary_name)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8", newline="\n") as stream:
            stream.write(existing)
            if existing and not existing.endswith(("\n", "\r")):
                stream.write("\n")
            stream.write(
                json.dumps(
                    entry,
                    ensure_ascii=False,
                    separators=(",", ":"),
                    sort_keys=True,
                )
            )
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(str(temporary_path), str(path))
    finally:
        if temporary_path.exists():
            temporary_path.unlink()
