"""Compare an extracted CSV and a saved API response to direct single-row inference."""

import argparse
import csv
import json
from pathlib import Path

from backend.app.csv_input import TITLE
from backend.app.model_runtime import BUNDLE_PATH
from backend.app.prediction_schemas import MODEL_COLUMNS
from ml.inference import StratumInferenceEngine


def verify(csv_path: Path, result: dict, engine):
    with csv_path.open(encoding="utf-8-sig", newline="") as source:
        historical = source.readline().rstrip("\r\n") == TITLE
        if not historical:
            source.seek(0)
        reader = csv.DictReader(source, delimiter=";" if historical else ",", strict=True)
        count = 0
        for count, (row, saved) in enumerate(zip(reader, result["records"], strict=True), 1):
            inputs = {key: float(row[key]) if row[key].strip() else None
                      for key in MODEL_COLUMNS if key != "equipment"}
            inputs["equipment"] = row["equipment"].strip() or None
            direct = engine.predict_one(inputs)
            reference = direct["records"][0]
            if (saved["source_row"] != count or saved["row_index"] != count - 1
                    or any(saved[k] != reference[k] for k in ("predictions", "warnings", "equipment"))
                    or any(result[k] != direct[k] for k in ("model_version", "interpretation", "output_scale"))):
                raise ValueError(f"Direct inference mismatch at source row {count}")
        if not count or count != result["record_count"]:
            raise ValueError("Record count mismatch")
        return count


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path)
    parser.add_argument("response", type=Path)
    args = parser.parse_args()
    result = json.loads(args.response.read_text(encoding="utf-8-sig"))
    count = verify(args.csv, result, StratumInferenceEngine(BUNDLE_PATH))
    print(f"Matched both predictions and complete warnings for {count} source rows.")
