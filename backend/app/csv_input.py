"""Parse an entire bounded CSV before passing canonical input rows to inference."""

import csv
import io
import math
import re
from dataclasses import dataclass
from datetime import datetime
from typing import Literal

from .errors import ApiError
from .ingestion import source_record_key
from .prediction_schemas import APC_FEATURES, MODEL_COLUMNS

CsvFormat = Literal["prediction", "historical"]
TITLE = "apc_spc_AlCu_inputs_outputs"
TIMESTAMPS = ("runstart", "runend", "batchstart", "batchend")
METADATA = {"wafer_id", "lot", "bat_id", "machine", "slot", *TIMESTAMPS}
MEASURED = {
    *(f"{prefix}{i}" for prefix in ("RAW_VALUE_", "RAW_VALUE_r_", "RAW_VALUE_t_") for i in range(1, 18)),
    "mean_thickness", "mean_resistance", "stable_state",
    "quality_thickness", "quality_resistance", "quality_resistivity", "quality_overall",
}
NUMBER = re.compile(r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?")


ISSUE_MESSAGES = {
    "duplicate_header": "Column appears more than once",
    "duplicate_source": "Source wafer repeats within this file",
    "empty_batch": "At least one data record is required",
    "empty_file": "CSV header is missing",
    "encoding": "Expected UTF-8 text",
    "equipment_length": "Equipment exceeds 255 characters",
    "historical_title": "Expected the Infineon AlCu title row",
    "invalid_identity": "Source identity exceeds the allowed length",
    "invalid_number": "Expected a finite decimal number or blank",
    "invalid_timestamp": "Expected a local ISO timestamp",
    "malformed_csv": "Malformed or oversized CSV field",
    "missing_header": "Required model column is absent",
    "missing_sensors": "At least one APC measurement is required",
    "nul_character": "CSV fields cannot contain NUL",
    "row_limit": "CSV exceeds the configured record limit",
    "row_width": "Field count differs from the header",
    "unexpected_header": "Unsupported column for this format",
    "job_error": "Job processing failed",
}


class Diagnostics:
    def __init__(self):
        self.errors = []
        self.truncated = False

    def add(self, row, column, code):
        if len(self.errors) == 50:
            self.truncated = True
            self.reject()
        self.errors.append({"row": row, "column": column, "code": code, "message": ISSUE_MESSAGES[code]})

    def reject(self, status=422):
        if self.errors:
            raise ApiError(status, "csv_validation_error", "CSV rejected", details={
                "errors": self.errors, "truncated": self.truncated,
            })


@dataclass
class CsvRow:
    position: int
    key: str
    sensors: dict
    equipment: str | None
    metadata: dict


def check_headers(header, historical, diagnostics):
    allowed = set(MODEL_COLUMNS) | METADATA
    if historical:
        allowed.update(MEASURED)
    seen = set()
    for index, name in enumerate(header, 1):
        column = name if name in allowed else f"column_{index}"
        if name in seen:
            diagnostics.add(None, column, "duplicate_header")
        if name not in allowed:
            diagnostics.add(None, column, "unexpected_header")
        seen.add(name)
    for name in MODEL_COLUMNS:
        if name not in seen:
            diagnostics.add(None, name, "missing_header")
    diagnostics.reject()


def csv_records(stream, delimiter):
    # csv.reader(strict=True) still accepts a literal quote in an unquoted field.
    # Check the original spelling only when a decoded value contains a quote.
    field = rf'(?:"(?:[^"]|"")*"|[^{delimiter}"\r\n]*)'
    quoted_record = re.compile(rf"{field}(?:{delimiter}{field})*")
    start = stream.tell()
    for fields in csv.reader(stream, delimiter=delimiter, strict=True):
        end = stream.tell()
        if any('"' in value for value in fields):
            stream.seek(start)
            original = stream.read(end - start).rstrip("\r\n")
            if not quoted_record.fullmatch(original):
                raise csv.Error("Invalid CSV quoting")
        start = end
        yield fields


def parse_row(values, position, namespace, digest, diagnostics):
    sensors = {}
    for name in APC_FEATURES:
        token = values[name].strip()
        number = None
        if token:
            if NUMBER.fullmatch(token):
                number = float(token)
            if number is None or not math.isfinite(number):
                diagnostics.add(position, name, "invalid_number")
        sensors[name] = number
    if all(not values[key].strip() for key in APC_FEATURES):
        diagnostics.add(position, None, "missing_sensors")

    equipment = values["equipment"].strip() or None
    if equipment and len(equipment) > 255:
        diagnostics.add(position, "equipment", "equipment_length")
    metadata = {key: values[key] if values[key].strip() else None for key in METADATA if key in values}
    wafer_id = metadata.pop("wafer_id", None)
    metadata["source_wafer_id"] = wafer_id
    for name in TIMESTAMPS:
        if token := metadata.get(name):
            try:
                timestamp = datetime.fromisoformat(token)
                if timestamp.tzinfo is not None:
                    raise ValueError
                metadata[name] = timestamp
            except ValueError:
                diagnostics.add(position, name, "invalid_timestamp")
    try:
        key = source_record_key(namespace=namespace, wafer_id=wafer_id, file_sha256=digest, source_row=position)
    except ValueError:
        diagnostics.add(position, "wafer_id", "invalid_identity")
        key = ""
    return CsvRow(position, key, sensors, equipment, metadata)


def parse_csv(raw: bytes, csv_format: CsvFormat, namespace: str, digest: str, max_rows: int) -> list[CsvRow]:
    diagnostics = Diagnostics()
    try:
        stream = io.StringIO(raw.decode("utf-8-sig"), newline="")
    except UnicodeDecodeError:
        diagnostics.add(None, None, "encoding")
        diagnostics.reject()
    historical = csv_format == "historical"
    if historical and stream.readline().rstrip("\r\n") != TITLE:
        diagnostics.add(None, None, "historical_title")
        diagnostics.reject()
    header_start = stream.tell()
    line = stream.readline()
    if not line.strip():
        diagnostics.add(None, None, "empty_file")
        diagnostics.reject()
    delimiter = ";" if line.count(";") > line.count(",") else ","
    stream.seek(header_start)
    reader = csv_records(stream, delimiter)
    rows = []
    seen = set()
    position = None
    try:
        header = next(reader)
        check_headers(header, historical, diagnostics)
        position = 1
        for values in reader:
            if position > max_rows:
                diagnostics.add(position, None, "row_limit")
                diagnostics.reject(413)
            if len(values) != len(header):
                diagnostics.add(position, None, "row_width")
            elif any("\x00" in value for value in values):
                diagnostics.add(position, None, "nul_character")
            else:
                row = parse_row(dict(zip(header, values)), position, namespace, digest, diagnostics)
                if row.key in seen:
                    diagnostics.add(position, "wafer_id", "duplicate_source")
                seen.add(row.key)
                rows.append(row)
            position += 1
    except csv.Error:
        diagnostics.add(position, None, "malformed_csv")
    if position == 1 and not rows and not diagnostics.errors:
        diagnostics.add(None, None, "empty_batch")
    diagnostics.reject()
    return rows
