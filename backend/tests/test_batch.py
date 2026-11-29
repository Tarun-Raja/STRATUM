"""Batch API on stratum_test. Numerical checks use unmodified historical rows.
Altered inputs, accounts, keys and injected faults are synthetic software cases.
"""

import csv
import hashlib
import io
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from threading import Barrier
from unittest.mock import Mock
from uuid import UUID, uuid4

import pytest
from sqlalchemy import event, func, select

from backend.app import batch
from backend.app.csv_input import METADATA, TITLE
from backend.app.db import owner_transaction
from backend.app.ingestion import source_record_key
from backend.app.models import IngestionJob, Measurement, Prediction, Wafer
from backend.app.prediction_schemas import APC_FEATURES, MODEL_COLUMNS, PORTABLE_SCHEMA
from scripts.extract_csv import subset
from scripts.verify_batch import verify

UPLOAD = "/api/v1/ingestion"
JOBS = "/api/v1/jobs/"
SCHEMA = "/api/v1/models/schema"
TEMPLATE = "/api/v1/models/template"


def post(client, headers, raw, **params):
    return client.post(UPLOAD, headers=headers, params=params, files={"file": ("batch.csv", raw, "text/csv")})


def tables(client, owner):
    with owner_transaction(client.app.state.sessions, owner) as session:
        return tuple(session.scalar(select(func.count()).select_from(model).where(model.owner_id == owner))
                     for model in (IngestionJob, Wafer, Prediction, Measurement))


def csv_bytes(rows, delimiter=","):
    buf = io.StringIO(newline="")
    csv.writer(buf, delimiter=delimiter).writerows(rows)
    return buf.getvalue().encode()


@pytest.mark.parametrize("historical", [False, True])
def test_genuine_batch(client, account, historical, tmp_path, monkeypatch):
    owner, headers = account()
    raw = subset(20, historical)
    params = {"format": "historical"} if historical else {}
    engine = client.app.state.runtime.engine
    with monkeypatch.context() as patch:
        batch_call = Mock(wraps=engine.predict_batch)
        patch.setattr(engine, "predict_batch", batch_call)
        patch.setattr(engine, "predict_one", Mock(side_effect=AssertionError("unexpected per-wafer inference")))
        created = post(client, headers, raw, **params)
        assert created.status_code == 201
        batch_call.assert_called_once()
        assert list(batch_call.call_args.args[0].columns) == MODEL_COLUMNS
    data = created.json()
    path = tmp_path / "batch.csv"
    path.write_bytes(raw)
    assert verify(path, data, engine) == 20
    lines = io.StringIO(raw.decode(), newline="")
    if historical:
        assert lines.readline().strip() == TITLE
    reader = csv.DictReader(lines, delimiter=";" if historical else ",")
    with owner_transaction(client.app.state.sessions, owner) as session:
        job = session.get(IngestionJob, UUID(data["job_id"]))
        assert job.source_sha256 == hashlib.sha256(raw).hexdigest()
        assert job.record_count == job.succeeded_count == 20
        for position, (source, record) in enumerate(zip(reader, data["records"], strict=True), 1):
            wafer = session.get(Wafer, UUID(record["wafer_id"]))
            prediction = session.get(Prediction, UUID(record["prediction_id"]))
            assert wafer.job_id == job.id and prediction.wafer_id == wafer.id
            assert wafer.source_row == position and wafer.equipment == source["equipment"]
            assert wafer.apc_inputs == {k: float(source[k]) if source[k] else None for k in APC_FEATURES}
            assert prediction.warnings == record["warnings"]
            assert wafer.source_record_key == source_record_key(
                namespace="infineon-alcu", wafer_id=source.get("wafer_id"), file_sha256=job.source_sha256,
                source_row=position,
            )
            if historical:
                assert wafer.source_wafer_id == source["wafer_id"]
                for key in METADATA - {"wafer_id"}:
                    value = getattr(wafer, key)
                    assert (value.isoformat(" ") if isinstance(value, datetime) else value) == source[key]
    assert tables(client, owner) == (1, 20, 20, 0)
    monkeypatch.setattr(client.app.state.runtime, "engine", None)
    retry = post(client, headers, raw, **params)
    assert retry.status_code == 200 and retry.content == created.content
    for changed, options in ((raw + b"\n", params), (raw, {**params, "namespace": "different"})):
        conflict = post(client, headers, changed, **options)
        assert conflict.status_code == 409 and conflict.json()["error"]["code"] == "idempotency_conflict"
    repeated = post(client, {**headers, "Idempotency-Key": "different"}, raw, **params)
    assert repeated.status_code == 409 and repeated.json()["error"]["code"] == "source_conflict"
    assert tables(client, owner) == (1, 20, 20, 0)


def test_auth_schema_template_and_job_isolation(client, account):
    raw = subset(2, False)
    assert post(client, {}, raw).status_code == 401
    for url in (JOBS + str(uuid4()), SCHEMA, TEMPLATE):
        assert client.get(url).status_code == 401
    _, first = account()
    _, other = account()
    assert client.get(SCHEMA, headers=first).json() == PORTABLE_SCHEMA
    template = client.get(TEMPLATE, headers=first)
    assert "attachment" in template.headers["Content-Disposition"]
    assert list(csv.reader(io.StringIO(template.text))) == [MODEL_COLUMNS]
    a = post(client, first, raw)
    b = post(client, other, raw)
    assert a.status_code == b.status_code == 201 and a.json()["job_id"] != b.json()["job_id"]
    url = JOBS + a.json()["job_id"]
    assert client.get(url, headers=first).json() == {
        "id": a.json()["job_id"], "source_type": "upload", "status": "succeeded",
        "record_count": 2, "succeeded_count": 2, "failed_count": 0, "error_summary": None,
    }
    assert client.get(url, headers=other).status_code == client.get(JOBS + str(uuid4()), headers=other).status_code == 404


@pytest.mark.parametrize("equipment,warning", [("", "MISSING_EQUIPMENT"), ("synthetic-unknown", "UNKNOWN_EQUIPMENT")])
def test_synthetic_bom_nullable_semicolon(client, account, equipment, warning):
    _, headers = account()
    rows = list(csv.reader(io.StringIO(subset(1, False).decode())))
    rows[1][rows[0].index("equipment")] = equipment
    rows[1][0] = ""
    reply = post(client, headers, b"\xef\xbb\xbf" + csv_bytes(rows, ";"))
    assert reply.status_code == 201
    rec = reply.json()["records"][0]
    assert rec["equipment"] == (equipment or None) and warning in rec["warnings"]["codes"]


@pytest.mark.parametrize("case,code,position", [
    ("empty", "empty_file", None), ("header_only", "empty_batch", None), ("encoding", "encoding", None),
    ("duplicate", "duplicate_header", None), ("missing", "missing_header", None), ("extra", "unexpected_header", None),
    ("width", "row_width", 2), ("quote", "malformed_csv", 2), ("all_missing", "missing_sensors", 2),
    ("identity", "duplicate_source", 2), ("timestamp", "invalid_timestamp", 2),
    ("true", "invalid_number", 2), ("1_23", "invalid_number", 2), ("NaN", "invalid_number", 2),
    ("Inf", "invalid_number", 2), ("-Infinity", "invalid_number", 2), ("1e900", "invalid_number", 2),
])
def test_synthetic_validation(client, account, case, code, position):
    owner, headers = account()
    rows = list(csv.reader(io.StringIO(subset(2, False).decode())))
    if case == "duplicate":
        rows[0].append(rows[0][0])
    elif case == "missing":
        rows[0].pop(0)
    elif case == "extra":
        rows[0].append("quality_overall")
    elif case == "width":
        rows[2].pop()
    elif case == "all_missing":
        rows[2] = [""] * len(rows[0])
    elif case == "identity":
        for row, value in zip(rows, ("wafer_id", "synthetic-id", "synthetic-id")):
            row.append(value)
    elif case == "timestamp":
        for row, value in zip(rows, ("batchstart", "", "synthetic-invalid")):
            row.append(value)
    else:
        rows[2][0] = case
    raw = csv_bytes(rows)
    if case == "empty":
        raw = b""
    elif case == "header_only":
        raw = csv_bytes(rows[:1])
    elif case == "encoding":
        raw += b"\xff"
    elif case == "quote":
        raw = csv_bytes(rows[:2]) + b'"unclosed'
    reply = post(client, headers, raw)
    assert reply.status_code == 422
    details = reply.json()["error"]["details"]
    issue = details["errors"][0]
    assert (issue["code"], issue["row"]) == (code, position)
    assert set(issue) == {"code", "message", "row", "column"} and not details["truncated"]
    assert tables(client, owner) == (0, 0, 0, 0)


def test_synthetic_limits_and_diagnostics(client, account, monkeypatch):
    owner, headers = account()
    raw = subset(2, False)
    limits = client.app.state._state
    monkeypatch.setitem(limits, "upload_max_bytes", len(raw) - 1)
    assert post(client, headers, raw).status_code == 413
    monkeypatch.setitem(limits, "upload_max_bytes", len(raw))
    monkeypatch.setitem(limits, "upload_max_rows", 1)
    too_many = post(client, headers, raw)
    assert too_many.status_code == 413
    assert too_many.json()["error"]["details"]["errors"][0]["row"] == 2
    invalid = csv_bytes([MODEL_COLUMNS, ["private-invalid"] * len(MODEL_COLUMNS)])
    monkeypatch.setitem(limits, "upload_max_bytes", len(invalid))
    reply = post(client, headers, invalid)
    assert reply.status_code == 422 and "private-invalid" not in reply.text
    details = reply.json()["error"]["details"]
    assert len(details["errors"]) == 50 and details["truncated"]
    assert tables(client, owner) == (0, 0, 0, 0)


def test_job_lookup_bounds_and_redacts_stored_error_details(client, account):
    owner, headers = account()
    with owner_transaction(client.app.state.sessions, owner) as session:
        job = IngestionJob(owner_id=owner, source_type="upload", idempotency_key="synthetic-failure",
                           payload_sha256="a" * 64, source_sha256="b" * 64, status="failed",
                           record_count=60, failed_count=60, error_summary={"errors": [
                               {"row": i, "column": APC_FEATURES[0], "code": "invalid_number",
                                "message": "synthetic-private-error"} for i in range(1, 61)
                           ]})
        session.add(job)
        session.flush()
        job_id = job.id
    response = client.get(JOBS + str(job_id), headers=headers)
    assert response.status_code == 200 and "synthetic-private-error" not in response.text
    summary = response.json()["error_summary"]
    assert summary["truncated"] and len(summary["errors"]) == 50
    assert summary["errors"][-1] == {"row": 50, "column": APC_FEATURES[0], "code": "invalid_number",
                                     "message": "Expected a finite decimal number or blank"}


def test_csv_quoted_metadata_and_original_row_numbers(client, account):
    owner, headers = account()
    rows = list(csv.reader(io.StringIO(subset(2, False).decode())))
    label = 'synthetic "quoted",\nmultiline lot'
    for row, value in zip(rows, ("lot", label, "synthetic-last")):
        row.append(value)
    valid = csv_bytes(rows)
    invalid = post(client, headers, valid.replace(b"synthetic-last", b'synthetic-"stray'))
    assert invalid.status_code == 422
    issue = invalid.json()["error"]["details"]["errors"][0]
    assert (issue["row"], issue["code"]) == (2, "malformed_csv")
    accepted = post(client, headers, valid)
    assert accepted.status_code == 201
    with owner_transaction(client.app.state.sessions, owner) as session:
        wafers = session.scalars(select(Wafer).where(Wafer.owner_id == owner).order_by(Wafer.source_row)).all()
        assert [(w.source_row, w.lot) for w in wafers] == [(1, label), (2, "synthetic-last")]


def test_concurrent_batch_retries(client, account, monkeypatch):
    owner, headers = account()
    raw = subset(2, False)
    barrier = Barrier(2)
    claim = batch.get_or_create_job

    def synchronized(*args, **kwargs):
        barrier.wait(10)
        return claim(*args, **kwargs)

    monkeypatch.setattr(batch, "get_or_create_job", synchronized)
    runtime = client.app.state.runtime
    infer = Mock(wraps=runtime.predict_batch_sync)
    monkeypatch.setattr(runtime, "predict_batch_sync", infer)
    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(post, client, headers, raw) for _ in range(2)]
        replies = [f.result(timeout=20) for f in futures]
    assert sorted(r.status_code for r in replies) == [200, 201]
    assert replies[0].content == replies[1].content
    infer.assert_called_once()
    assert tables(client, owner) == (1, 2, 2, 0)


def test_stream_limit_and_incomplete_multipart(client, account, monkeypatch):
    owner, headers = account()
    monkeypatch.setitem(client.app.state._state, "upload_max_bytes", 128)
    wire_headers = {**headers, "Content-Type": "multipart/form-data; boundary=batch"}
    prefix = b'--batch\r\nContent-Disposition: form-data; name="file"; filename="test.csv"\r\n\r\n'
    oversized = client.post(UPLOAD, headers=wire_headers, content=iter([prefix, b"x" * 66000]))
    assert oversized.status_code == 413 and oversized.json()["error"]["code"] == "file_too_large"
    oversized_file = client.post(UPLOAD, headers=wire_headers, content=iter([prefix, b"x" * 129]))
    assert oversized_file.status_code == 413 and oversized_file.json()["error"]["code"] == "file_too_large"
    incomplete = client.post(UPLOAD, headers=wire_headers, content=prefix + b"unfinished")
    assert incomplete.status_code == 422 and incomplete.json()["error"]["code"] == "invalid_upload"
    assert tables(client, owner) == (0, 0, 0, 0)


def test_batch_rollback_capacity_and_recovery(client, account, monkeypatch):
    owner, headers = account()
    raw = subset(3, False)
    runtime = client.app.state.runtime
    with monkeypatch.context() as patch:
        patch.setattr(runtime, "engine", None)
        unavailable = post(client, headers, raw)
        assert unavailable.status_code == 503 and unavailable.json()["error"]["code"] == "model_unavailable"
    with runtime.inference_slot():
        busy = post(client, headers, raw)
        assert busy.status_code == 503 and busy.json()["error"]["code"] == "model_busy"

    def invalid_prediction(mapper, connection, target):
        target.mean_resistance = -1  # synthetic database constraint failure

    event.listen(Prediction, "before_insert", invalid_prediction)
    try:
        failure = post(client, headers, raw)
    finally:
        event.remove(Prediction, "before_insert", invalid_prediction)
    assert failure.status_code == 500 and failure.json()["error"]["code"] == "internal_error"
    assert tables(client, owner) == (0, 0, 0, 0)
    assert post(client, headers, raw).status_code == 201
