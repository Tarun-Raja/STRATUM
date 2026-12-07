"""Print the recorded quality request for one original AlCu v2 source wafer."""

import argparse
import csv
import hashlib
import io
import json
from typing import TextIO

from backend.app.config import ROOT
from backend.app.csv_input import TITLE
from backend.app.measurements import HISTORICAL_REFERENCE
from backend.app.quality import QualityRequest
from scripts.extract_csv import SOURCE

PROPERTY_LABEL = {"good": "good", "bad": "bad"}
ENCODINGS = {
    "quality_thickness": PROPERTY_LABEL,
    "quality_resistance": PROPERTY_LABEL,
    "quality_resistivity": PROPERTY_LABEL,
    "quality_overall": {"0": "good", "1": "bad"},
    "stable_state": {"1": "stable", "0": "unstable"},
}


def read_observation(source: TextIO, wafer_id: str) -> QualityRequest:
    if source.readline().rstrip("\r\n") != TITLE:
        raise ValueError("Unexpected historical source title")
    rows = csv.reader(source, delimiter=";", strict=True)
    header = next(rows, [])
    if len(set(header)) != len(header) or not {"wafer_id", *ENCODINGS}.issubset(header):
        raise ValueError("Expected unique original quality and wafer headers")
    identity_column = header.index("wafer_id")
    match = None
    for row in rows:
        if len(row) != len(header):
            raise ValueError("Unexpected historical row width")
        if row[identity_column] == wafer_id:
            if match is not None:
                raise ValueError("Multiple source rows match wafer_id")
            match = dict(zip(header, row, strict=True))
    if match is None:
        raise ValueError("No source row matches wafer_id")

    values = {}
    for field, mapping in ENCODINGS.items():
        token = match[field]
        if token and token not in mapping:
            raise ValueError(f"Invalid source encoding in {field}")
        values[field] = mapping[token] if token else None
    return QualityRequest(**values, provenance={
        "source_type": "infineon_alcu", "source_reference": HISTORICAL_REFERENCE, "source_wafer_id": wafer_id,
    })


def extract_quality(wafer_id: str) -> QualityRequest:
    evidence = json.loads((ROOT / "ml/results/model_serialization.json").read_text(encoding="utf-8"))
    with SOURCE.open("rb") as raw:
        if hashlib.file_digest(raw, "sha256").hexdigest() != evidence["dataset_sha256"]:
            raise ValueError("Historical source differs from the recorded research dataset")
        raw.seek(0)
        with io.TextIOWrapper(raw, encoding="utf-8-sig", newline="") as source:
            return read_observation(source, wafer_id)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--wafer-id", required=True, help="Exact original source wafer_id")
    args = parser.parse_args()
    try:
        result = extract_quality(args.wafer_id)
    except (OSError, ValueError, csv.Error) as error:
        parser.error(str(error))
    print(result.model_dump_json(indent=2))


if __name__ == "__main__":
    main()
