"""Print a measurement request for one exact wafer_id in the local AlCu CSV."""

import argparse
import csv

from backend.app.csv_input import NUMBER, TITLE
from backend.app.measurements import HISTORICAL_REFERENCE, MeasurementRequest
from scripts.extract_csv import SOURCE


def extract_measurement(wafer_id: str) -> MeasurementRequest:
    columns = ("wafer_id", "mean_thickness", "mean_resistance")
    with SOURCE.open(encoding="utf-8-sig", newline="") as source:
        if source.readline().rstrip("\r\n") != TITLE:
            raise ValueError("Unexpected historical source title")
        records = csv.reader(source, delimiter=";", strict=True)
        headers = next(records, [])
        if len(set(headers)) != len(headers) or not all(name in headers for name in columns):
            raise ValueError("Expected unique historical headers with wafer_id and both measured columns")
        wafer_column, thickness_column, resistance_column = (headers.index(name) for name in columns)
        match = None
        for row in records:
            if len(row) != len(headers):
                raise ValueError("Unexpected historical row width")
            if row[wafer_column] == wafer_id:
                if match is not None:
                    raise ValueError("Multiple source rows match wafer_id")
                match = row

    if match is None:
        raise ValueError("No source row matches wafer_id")

    values = {}
    for name, column in (("mean_thickness", thickness_column), ("mean_resistance", resistance_column)):
        token = match[column].strip()
        if token and not NUMBER.fullmatch(token):
            raise ValueError(f"Invalid source value in {name}")
        values[f"measured_{name}"] = float(token) if token else None
    return MeasurementRequest(**values, provenance={
        "source_type": "infineon_alcu", "source_reference": HISTORICAL_REFERENCE,
        "source_wafer_id": match[wafer_column],
    })


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--wafer-id", required=True, help="Exact source wafer_id")
    args = parser.parse_args()
    try:
        result = extract_measurement(args.wafer_id)
    except (OSError, ValueError, csv.Error) as error:
        parser.error(str(error))
    print(result.model_dump_json(indent=2))


if __name__ == "__main__":
    main()
