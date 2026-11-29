"""Extract genuine source rows in their original order into ignored data/processed/."""

import argparse
import csv
import io

from backend.app.config import ROOT
from backend.app.csv_input import TITLE
from backend.app.prediction_schemas import MODEL_COLUMNS

SOURCE = ROOT / "data/raw/apc_spc_AlCu_inputs_outputs.csv"


def subset(count: int, historical: bool) -> bytes:
    if count < 1:
        raise ValueError("Row count must be positive")
    output = io.StringIO(newline="")
    writer = csv.writer(output, delimiter=";" if historical else ",")
    with SOURCE.open(encoding="utf-8-sig", newline="") as source:
        if source.readline().rstrip("\r\n") != TITLE:
            raise ValueError("Unexpected historical source title")
        reader = csv.DictReader(source, delimiter=";", strict=True)
        columns = reader.fieldnames if historical else MODEL_COLUMNS
        if historical:
            writer.writerow([TITLE])
        writer.writerow(columns)
        seen = set()
        for row in reader:
            identity = row["wafer_id"] or tuple(row.values())
            if identity in seen:
                continue
            seen.add(identity)
            writer.writerow([row[column] for column in columns])
            if len(seen) == count:
                return output.getvalue().encode("utf-8")
    raise ValueError("Requested count exceeds distinct available source records")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rows", type=int, default=20)
    parser.add_argument("--format", choices=("prediction", "historical"), default="historical")
    args = parser.parse_args()
    try:
        content = subset(args.rows, args.format == "historical")
    except ValueError as error:
        parser.error(str(error))
    target = ROOT / "data/processed" / f"stratum-{args.format}-{args.rows}.csv"
    target.parent.mkdir(exist_ok=True)
    if target.exists():
        if target.read_bytes() != content:
            parser.error("Output exists with different contents")
    else:
        with target.open("xb") as file:
            file.write(content)
    print(target)


if __name__ == "__main__":
    main()
