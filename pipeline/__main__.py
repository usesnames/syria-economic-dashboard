"""Run the data pipeline.

    python -m pipeline                 # every automatic source
    python -m pipeline psc             # manual source (local Statistical Abstract files)
    python -m pipeline scpr unhcr      # selected sources
    python -m pipeline scpr --offline  # rebuild SCPR from cached PDFs only
"""

import argparse
import logging
import sys

from . import MANUAL, SOURCES


def main() -> int:
    p = argparse.ArgumentParser(prog="python -m pipeline", description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("sources", nargs="*", metavar="SOURCE",
                   help=f"one or more of: {', '.join({**SOURCES, **MANUAL})} (default: {', '.join(SOURCES)})")
    p.add_argument("--offline", action="store_true", help="SCPR: skip scraping, parse cached PDFs")
    args = p.parse_args()
    if unknown := set(args.sources) - set(SOURCES) - set(MANUAL):
        p.error(f"unknown source(s): {', '.join(sorted(unknown))}")
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    log = logging.getLogger("pipeline")

    failed = []
    for name in args.sources or SOURCES:
        log.info("▶ %s", name)
        try:
            mod = {**SOURCES, **MANUAL}[name]
            mod.run(offline=args.offline) if name == "scpr" else mod.run()
        except Exception as e:  # noqa: BLE001 — keep other sources' data fresh
            log.exception("✗ %s failed: %s", name, e)
            failed.append(name)
    if failed:
        log.error("Failed sources: %s", ", ".join(failed))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
