# /// script
# requires-python = ">=3.8"
# dependencies = ["PyYAML>=6,<7"]
# ///

import argparse
import sys
from pathlib import Path
from typing import Optional, Sequence


PROJECT_ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(PROJECT_ROOT))

from envtest import __version__
from envtest.configuration import ConfigurationError, load_configuration
from envtest.publication import ResultLogError, result_log
from envtest.suite import (
    print_environment_check,
    print_environment_summary,
    run_environment_checks,
)


def parse_args(arguments: Optional[Sequence[str]] = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Run YAML-defined environment checks.",
        allow_abbrev=False,
        epilog="When ENVTEST_MACHINE_ID and ENVTEST_LOG_DIRECTORY are set, full runs "
        "require --repository and --suite. Targeted checks and listings never publish.",
    )
    parser.add_argument("--version", action="version", version="envtest " + __version__)
    parser.add_argument(
        "-c",
        "--config",
        action="append",
        required=True,
        type=Path,
        help="YAML configuration file; later files override earlier files.",
    )
    parser.add_argument(
        "-r",
        "--root",
        type=Path,
        default=Path.cwd(),
        help="Consumer root for relative sources, files, and command execution.",
    )
    parser.add_argument(
        "--check",
        action="append",
        default=[],
        metavar="IDENTIFIER",
        help="Run only this named YAML check group; may be repeated.",
    )
    parser.add_argument(
        "--list-checks",
        action="store_true",
        help="List resolved YAML check groups without running them.",
    )
    parser.add_argument(
        "--verbose",
        action="store_true",
        help="Show detailed diagnostics, durations, and unexpected tracebacks.",
    )
    parser.add_argument(
        "--repository",
        metavar="IDENTIFIER",
        help="Logical repository name for result logging.",
    )
    parser.add_argument(
        "--suite",
        metavar="IDENTIFIER",
        help="Logical suite name used for optional result change logging.",
    )
    return parser.parse_args(arguments)


def main(arguments: Optional[Sequence[str]] = None) -> int:
    args = parse_args(arguments)
    log = None
    try:
        configuration = load_configuration(args.config)
        if args.check:
            groups = configuration.select_checks(args.check)
        elif args.list_checks:
            groups = configuration.checks
        else:
            groups = configuration.active_checks()
            log = result_log(args.repository, args.suite)
    except (ConfigurationError, ResultLogError) as error:
        print("configuration error: {}".format(error), file=sys.stderr)
        return 2

    if args.list_checks:
        for group in groups:
            states = ["active" if group.enabled else "inactive"]
            if group.enabled and group.condition is not None:
                states.append("conditional")
            print("{} ({})".format(group.identifier, ", ".join(states)))
        return 0

    result = run_environment_checks(
        groups,
        args.root.resolve(),
        lambda check: print_environment_check(check, verbose=args.verbose),
    )
    print_environment_summary(result)
    if log is not None:
        try:
            log.append(result)
        except ResultLogError as error:
            print("result log error: {}".format(error), file=sys.stderr)
    return 0 if result.successful else 1


if __name__ == "__main__":
    raise SystemExit(main())
