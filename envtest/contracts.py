import os
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import List, Optional, Tuple


COMMAND_TIMEOUT_SECONDS = 10


@dataclass(frozen=True)
class CommandResult:
    returncode: Optional[int]
    stdout: str
    stderr: str
    invocation_error: Optional[str] = None


def expand_path(value: str) -> Path:
    return Path(os.path.expandvars(value)).expanduser()


def path_candidates(command: str) -> Tuple[Path, ...]:
    selected = shutil.which(command)
    candidates = []
    if selected:
        candidates.append(Path(os.path.abspath(selected)))

    command_path = Path(command)
    if command_path.parent != Path("."):
        _append_candidate(candidates, command_path)
        return tuple(candidates)

    suffixes = _command_suffixes(command)
    for entry in os.environ.get("PATH", "").split(os.pathsep):
        if not entry:
            continue
        for suffix in suffixes:
            _append_candidate(candidates, Path(entry) / "{}{}".format(command, suffix))
    return tuple(candidates)


def shell_command_result(
    command: str,
    root: Path,
    timeout_seconds: Optional[int] = None,
) -> CommandResult:
    timeout = timeout_seconds or COMMAND_TIMEOUT_SECONDS
    try:
        result = subprocess.run(
            command_argv(command),
            cwd=str(root),
            capture_output=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            check=False,
        )
    except OSError as error:
        reason = error.strerror or type(error).__name__
        return CommandResult(None, "", "", "could not start command: {}".format(reason))
    except subprocess.TimeoutExpired:
        return CommandResult(None, "", "", "command timed out after {} seconds".format(timeout))
    return CommandResult(result.returncode, result.stdout, result.stderr)


def command_argv(command: str) -> Tuple[str, ...]:
    if os.name == "nt":
        return ("pwsh", "-NoProfile", "-NonInteractive", "-Command", command)
    return ("bash", "-c", command)


def _append_candidate(candidates: List[Path], path: Path) -> None:
    if not path.is_file() or not os.access(str(path), os.X_OK):
        return
    absolute = Path(os.path.abspath(path))
    if absolute not in candidates:
        candidates.append(absolute)


def path_is_within(candidate: Path, location: Path) -> bool:
    location = Path(os.path.abspath(location))
    return location == candidate or location in candidate.parents


def _command_suffixes(command: str) -> Tuple[str, ...]:
    if os.name != "nt" or Path(command).suffix:
        return ("",)
    extensions = os.environ.get("PATHEXT", ".COM;.EXE;.BAT;.CMD").split(";")
    return tuple(extension.lower() for extension in extensions)
