"""Data pipeline for Syria in Numbers: each module writes one data/<source>.json."""

from . import hapi, psc, scpr, unhcr, wfp, worldbank

# Fetched by the weekly GitHub Action
SOURCES = {"scpr": scpr, "worldbank": worldbank, "unhcr": unhcr, "wfp": wfp, "hapi": hapi}
# Processed locally from downloaded files, run by name only (`python -m pipeline psc`)
MANUAL = {"psc": psc}
