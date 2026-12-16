"""Shared helpers for the data pipeline: paths, HTTP session, JSON output."""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
CACHE_DIR = ROOT / ".cache"

log = logging.getLogger("pipeline")

# Identify the project honestly, but avoid the word "bot": some firewalls
# (e.g. UNHCR's data portal) reject any User-Agent containing it.
USER_AGENT = "syria-in-numbers/2.0 (+https://github.com/usesnames/syria-economic-dashboard)"


def http_session(retries: int = 4) -> requests.Session:
    """A requests session with sane retries for flaky public APIs."""
    s = requests.Session()
    retry = Retry(total=retries, backoff_factor=1.5, status_forcelist=(429, 500, 502, 503, 504))
    s.mount("https://", HTTPAdapter(max_retries=retry))
    s.headers.update({"User-Agent": USER_AGENT, "Accept-Language": "en-US,en;q=0.9"})
    return s


def write_json(name: str, payload: dict[str, Any]) -> bool:
    """Write ``data/<name>`` deterministically. Returns True if the file changed.

    Output is stable (sorted keys are *not* used, insertion order is preserved
    on purpose) so the weekly job only commits when the data really changes.
    """
    path = DATA_DIR / name
    new = json.dumps(payload, indent=1, ensure_ascii=False) + "\n"
    old = path.read_text(encoding="utf-8") if path.exists() else None
    if old == new:
        log.info("  = %s unchanged", name)
        return False
    path.write_text(new, encoding="utf-8")
    log.info("  ★ %s updated (%.0f KB)", name, len(new) / 1024)
    return True
