"""Synthetic measurement API cases on stratum_test and one genuine AlCu round trip."""

import csv
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from decimal import Decimal
from threading import Barrier
from unittest.mock import Mock
from uuid import UUID, uuid4

import pytest
from sqlalchemy import event, func, select
from sqlalchemy.exc import IntegrityError

from backend.app.db import owner_transaction
from backend.app.models import IngestionJob, Measurement, Prediction, Wafer
from scripts import extract_measurement as extractor
from scripts.extract_csv import subset

WAFERS = "/api/v1/wafers"
MANUAL = {"source_type": "manual", "source_reference": "synthetic-observation-1"}
THICKNESS = "measured_mean_thickness"
RESISTANCE = "measured_mean_resistance"
BODY = {THICKNESS: 160, RESISTANCE: 2, "provenance": MANUAL}
HISTORICAL_ID = "V612558718"


def historical_provenance(wafer_id):
    return {
        "source_type": "infineon_alcu", "source_reference": "apc_spc_AlCu_inputs_outputs.csv",
        "source_wafer_id": wafer_id,
    }


def seed_wafer(client, owner, *, source_id="synthetic-wafer", prediction=True):
    with owner_transaction(client.app.state.sessions, owner) as session:
        job = IngestionJob(owner_id=owner, source_type="manual", idempotency_key=str(uuid4()), payload_sha256="a" * 64)
        session.add(job)
        session.flush()
        wafer = Wafer(
            owner_id=owner, job_id=job.id, source_record_key=f"synthetic:{uuid4()}",
            source_wafer_id=source_id, apc_inputs={"AMPS_TARGET_20_90_DELTA_DEP1": 8},
        )
        session.add(wafer)
        session.flush()
        if prediction:
            session.add(Prediction(
                owner_id=owner, wafer_id=wafer.id, model_version="synthetic-v1",
                mean_thickness=150, mean_resistance=3, warnings=["synthetic_warning"],
            ))
        return wafer.id, job.id


@pytest.fixture
def seeded(client, account):
    owner, headers = account()
    wafer, job = seed_wafer(client, owner)
    return owner, headers, wafer, job


def counts(client, owner):
    with owner_transaction(client.app.state.sessions, owner) as session:
        return tuple(session.scalar(select(func.count()).select_from(table).where(table.owner_id == owner))
                     for table in (IngestionJob, Wafer, Prediction, Measurement))


def attach(client, wafer, headers, body=BODY):
    return client.post(f"{WAFERS}/{wafer}/measurement", headers=headers, json=body)


def assert_error(response, status, code):
    assert response.status_code == status, response.text
    assert response.json()["error"]["code"] == code


def assert_pair(comparison, measured, predicted):
    residual = Decimal.from_float(float(measured)) - Decimal.from_float(float(predicted))
    assert comparison == pytest.approx({
        "predicted_value": predicted, "measured_value": measured, "signed_residual": float(residual),
        "absolute_error": float(abs(residual)),
        "absolute_percentage_error": float(abs(residual) * 100 / abs(Decimal.from_float(float(measured)))),
    }, rel=1e-12, abs=1e-18)


def test_attach_both_properties_uses_persisted_evidence_during_model_outage(client, seeded, monkeypatch):
    owner, headers, wafer, original_job = seeded
    path = f"{WAFERS}/{wafer}"
    runtime = client.app.state.runtime
    monkeypatch.setattr(runtime, "engine", None)
    deny_load = Mock(side_effect=AssertionError("Unexpected runtime load"))
    deny_inference = Mock(side_effect=AssertionError("Unexpected inference"))
    monkeypatch.setattr(runtime, "load", deny_load)
    monkeypatch.setattr(runtime, "predict_one_sync", deny_inference)
    before = client.get(path, headers=headers).json()
    assert before["measurements"] == before["measurement_comparisons"] == []
    body = {**BODY, "provenance": {**MANUAL, "measured_at": "2025-01-01T07:00:00+05:30"}}
    created = attach(client, wafer, headers, body)
    assert created.status_code == 201, created.text
    record = created.json()
    assert set(record) == {"id", "wafer_id", "job_id", THICKNESS, RESISTANCE, "provenance", "received_at", "output_scale"}
    assert record["wafer_id"] == str(wafer) and record["job_id"] != str(original_job)
    assert record["output_scale"] == "dataset_units"
    assert (record[THICKNESS], record[RESISTANCE]) == (160, 2)
    assert record["provenance"] == {**MANUAL, "source_wafer_id": None, "measured_at": "2025-01-01T01:30:00Z"}
    assert datetime.fromisoformat(record["received_at"]) > datetime.fromisoformat(record["provenance"]["measured_at"])

    detail = client.get(path, headers=headers).json()
    assert {name: detail[name] for name in before if not name.startswith("measurement")} == {
        name: before[name] for name in before if not name.startswith("measurement")
    }
    assert detail["measurements"] == [{
        "id": record["id"], "job_id": record["job_id"], "mean_thickness": 160, "mean_resistance": 2,
        "received_at": record["received_at"], "provenance": record["provenance"],
        **dict.fromkeys(("thickness_quality", "resistance_quality", "stable_state", "thickness_points",
                         "resistance_points", "resistivity_points")),
    }]
    comparison, = detail["measurement_comparisons"]
    assert set(comparison) == {"wafer_id", "measurement_id", "prediction_id", "model_version",
                               "prediction_association", "mean_thickness", "mean_resistance"}
    assert comparison["wafer_id"] == str(wafer) and comparison["measurement_id"] == record["id"]
    assert comparison["prediction_id"] == before["prediction_history"][0]["id"]
    assert comparison["model_version"] == "synthetic-v1"
    assert comparison["prediction_association"] == "latest_persisted_prediction"
    assert_pair(comparison["mean_thickness"], 160, 150)
    assert_pair(comparison["mean_resistance"], 2, 3)
    assert counts(client, owner) == (2, 1, 1, 1)
    with owner_transaction(client.app.state.sessions, owner) as session:
        job = session.get(IngestionJob, UUID(record["job_id"]))
        row = session.get(Measurement, UUID(record["id"]))
        assert (job.owner_id, job.source_type, job.status) == (owner, "measurement", "succeeded")
        assert (job.record_count, job.succeeded_count, job.failed_count) == (1, 1, 0)
        assert job.source_sha256 is None and job.started_at == job.finished_at
        assert (row.owner_id, row.wafer_id, row.job_id, row.provenance) == (owner, wafer, job.id, record["provenance"])
    deny_load.assert_not_called()
    deny_inference.assert_not_called()


@pytest.mark.parametrize(("present", "missing", "value", "present_target", "missing_target"), [
    (THICKNESS, RESISTANCE, 150, "mean_thickness", "mean_resistance"),
    (RESISTANCE, THICKNESS, 3, "mean_resistance", "mean_thickness"),
])
def test_partial_measurement_and_zero_residual(client, seeded, present, missing, value, present_target, missing_target):
    owner, headers, wafer, _ = seeded
    body = {present: value, "provenance": MANUAL}
    created = attach(client, wafer, headers, body)
    assert created.status_code == 201 and created.json()[missing] is None
    detail = client.get(f"{WAFERS}/{wafer}", headers=headers).json()
    assert detail["measurements"][0][missing_target] is None
    comparison, = detail["measurement_comparisons"]
    assert comparison[missing_target] is None
    assert_pair(comparison[present_target], value, value)
    retry = attach(client, wafer, headers, {**body, missing: None})
    assert retry.status_code == 200 and retry.content == created.content
    addition = attach(client, wafer, {**headers, "Idempotency-Key": "add-missing-target"}, BODY)
    assert_error(addition, 409, "measurement_conflict")
    assert counts(client, owner) == (2, 1, 1, 1)


@pytest.mark.parametrize("properties", [
    {}, {THICKNESS: None, RESISTANCE: None}, {THICKNESS: 0}, {RESISTANCE: -1},
    {THICKNESS: True}, {RESISTANCE: False}, {THICKNESS: "150"}, {RESISTANCE: "0.003"},
    {THICKNESS: 10**400}, {THICKNESS: 150, RESISTANCE: []},
    {THICKNESS: 150, "mean_thickness": 160}, {THICKNESS: 150, "owner_id": "synthetic-owner"},
    {THICKNESS: 150, "inputs": {}}, {THICKNESS: 150, "predictions": {}}, {THICKNESS: 150, "absolute_error": 0},
])
def test_invalid_measured_properties(client, seeded, properties):
    owner, headers, wafer, _ = seeded
    assert_error(attach(client, wafer, headers, {**properties, "provenance": MANUAL}), 422, "validation_error")
    assert counts(client, owner) == (1, 1, 1, 0)


@pytest.mark.parametrize("raw", [
    '"measured_mean_thickness":NaN,', '"measured_mean_thickness":Infinity,',
    '"measured_mean_thickness":-Infinity,', '"measured_mean_thickness":1e309,',
    '"measured_mean_thickness":120,"measured_mean_thickness":121,',
])
def test_invalid_numeric_json_and_duplicate_targets(client, seeded, raw):
    owner, headers, wafer, _ = seeded
    body = "{" + raw + '"provenance":' + json.dumps(MANUAL) + "}"
    response = client.post(f"{WAFERS}/{wafer}/measurement", content=body,
                           headers={**headers, "Content-Type": "application/json"})
    assert_error(response, 422, "validation_error")
    assert counts(client, owner) == (1, 1, 1, 0)


@pytest.mark.parametrize("provenance", [
    None, {}, {**MANUAL, "source_type": "instrument"}, {**MANUAL, "source_reference": "/tmp/data.csv"},
    {**MANUAL, "source_reference": "C:dataset.csv"}, {**MANUAL, "source_reference": " "},
    {**MANUAL, "source_reference": "x" * 129}, {**MANUAL, "source_wafer_id": "contains whitespace"},
    {**MANUAL, "quality": "good"}, {**MANUAL, "measured_at": 1735704000},
    {**MANUAL, "measured_at": "2025-01-01T07:00:00"}, {**MANUAL, "measured_at": "2025-02-30T07:00:00Z"},
    {**MANUAL, "measured_at": "0001-01-01T00:00:00+01:00"},
    {"source_type": "infineon_alcu", "source_reference": "apc_spc_AlCu_inputs_outputs.csv"},
    {**historical_provenance("synthetic-wafer"), "source_reference": "dataset.csv"},
])
def test_invalid_provenance(client, seeded, provenance):
    owner, headers, wafer, _ = seeded
    assert_error(attach(client, wafer, headers, {**BODY, "provenance": provenance}), 422, "validation_error")
    assert counts(client, owner) == (1, 1, 1, 0)


def test_nested_duplicate_key_and_historical_identity_validation(client, seeded):
    owner, headers, wafer, _ = seeded
    duplicate = ('{"measured_mean_thickness":1,"provenance":{"source_type":"manual",'
                 '"source_reference":"first","source_reference":"second"}}')
    response = client.post(f"{WAFERS}/{wafer}/measurement", content=duplicate,
                           headers={**headers, "Content-Type": "application/json"})
    assert_error(response, 422, "validation_error")
    assert response.json()["error"]["message"] == "Duplicate JSON member"
    for claimed in ("Synthetic-wafer", "other-wafer"):
        mismatch = attach(client, wafer, headers, {**BODY, "provenance": historical_provenance(claimed)})
        assert_error(mismatch, 422, "measurement_source_mismatch")
    assert counts(client, owner) == (1, 1, 1, 0)
    match = attach(client, wafer, headers, {**BODY, "provenance": historical_provenance("synthetic-wafer")})
    assert match.status_code == 201


def test_auth_uuid_and_owner_isolation(client, seeded, account):
    owner, headers, wafer, _ = seeded
    foreign, foreign_headers = account()
    foreign_wafer, _ = seed_wafer(client, foreign)
    assert_error(attach(client, wafer, {}), 401, "unauthorized")
    assert_error(attach(client, wafer, {"Authorization": "Bearer bad"}), 401, "unauthorized")
    assert_error(attach(client, "not-a-uuid", headers), 422, "validation_error")
    unknown = attach(client, uuid4(), headers)
    assert_error(unknown, 404, "not_found")
    assert attach(client, wafer, foreign_headers).content == unknown.content
    assert attach(client, foreign_wafer, headers).content == unknown.content
    assert attach(client, wafer, headers).status_code == attach(client, foreign_wafer, foreign_headers).status_code == 201
    path = f"{WAFERS}/{wafer}"
    assert_error(client.get(path), 401, "unauthorized")
    foreign_detail = client.get(path, headers=foreign_headers)
    assert_error(foreign_detail, 404, "not_found")
    assert foreign_detail.content == client.get(f"{WAFERS}/{uuid4()}", headers=foreign_headers).content
    assert counts(client, owner) == counts(client, foreign) == (2, 1, 1, 1)


def test_cross_owner_measurement_foreign_keys_and_rls(client, seeded, account):
    owner, headers, wafer, job = seeded
    foreign, _ = account()
    foreign_wafer, foreign_job = seed_wafer(client, foreign)
    for target, attached_job, constraint in (
        (foreign_wafer, job, "fk_measurements_wafer_owner"), (wafer, foreign_job, "fk_measurements_job_owner"),
    ):
        with pytest.raises(IntegrityError) as failure, owner_transaction(client.app.state.sessions, owner) as session:
            session.add(Measurement(owner_id=owner, wafer_id=target, job_id=attached_job, provenance={}))
        assert failure.value.orig.diag.constraint_name == constraint
    assert attach(client, wafer, headers).status_code == 201
    with owner_transaction(client.app.state.sessions, foreign) as session:
        assert session.scalars(select(Measurement)).all() == []
    with client.app.state.sessions() as session:
        assert session.scalars(select(Measurement)).all() == []


def test_idempotency_is_job_and_wafer_scoped(client, seeded):
    owner, headers, wafer, original_job = seeded
    next_wafer, _ = seed_wafer(client, owner)
    with owner_transaction(client.app.state.sessions, owner) as session:
        original_key = session.get(IngestionJob, original_job).idempotency_key
    assert_error(attach(client, wafer, {**headers, "Idempotency-Key": original_key}), 409, "idempotency_conflict")
    assert_error(attach(client, wafer, {**headers, "Idempotency-Key": " "}), 422, "validation_error")
    created = attach(client, wafer, headers)
    assert created.status_code == 201
    replay = attach(client, wafer, headers, {**BODY, THICKNESS: 160.0})
    assert replay.status_code == 200 and replay.content == created.content
    assert_error(attach(client, next_wafer, headers), 409, "idempotency_conflict")
    assert_error(attach(client, wafer, headers, {**BODY, RESISTANCE: 1}), 409, "idempotency_conflict")
    assert_error(attach(client, wafer, {"Authorization": headers["Authorization"]}), 409, "measurement_conflict")
    assert counts(client, owner) == (3, 2, 2, 1)


@pytest.mark.parametrize("same_key", [True, False])
def test_concurrent_submissions_persist_once(client, seeded, same_key):
    owner, headers, wafer, _ = seeded
    gate = Barrier(2, timeout=10)
    engine = client.app.state.sessions.kw["bind"]

    def synchronize(conn, cursor, statement, parameters, context, executemany):
        if statement.startswith("INSERT INTO ingestion_jobs"):
            gate.wait()

    event.listen(engine, "before_cursor_execute", synchronize)
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            second = headers if same_key else {**headers, "Idempotency-Key": "second-key"}
            outcomes = sorted(pool.map(lambda value: attach(client, wafer, value), (headers, second)),
                              key=lambda response: response.status_code)
    finally:
        event.remove(engine, "before_cursor_execute", synchronize)
    if same_key:
        assert [response.status_code for response in outcomes] == [200, 201]
        assert outcomes[0].content == outcomes[1].content
    else:
        assert outcomes[0].status_code == 201
        assert_error(outcomes[1], 409, "measurement_conflict")
    assert counts(client, owner) == (2, 1, 1, 1)


def test_atomic_rollback_after_job_has_been_inserted(client, seeded):
    owner, headers, wafer, _ = seeded
    engine = client.app.state.sessions.kw["bind"]

    def inject_failure(conn, cursor, statement, parameters, context, executemany):
        if statement.startswith("INSERT INTO measurements"):
            cursor.execute("SELECT count(*) FROM ingestion_jobs WHERE source_type = 'measurement'")
            assert cursor.fetchone() == (1,)
            cursor.execute("SELECT 1 / 0")

    event.listen(engine, "before_cursor_execute", inject_failure)
    try:
        failed = attach(client, wafer, headers)
    finally:
        event.remove(engine, "before_cursor_execute", inject_failure)
    assert_error(failed, 500, "internal_error")
    assert "division" not in failed.text
    assert counts(client, owner) == (1, 1, 1, 0)
    assert attach(client, wafer, headers).status_code == 201
    assert counts(client, owner) == (2, 1, 1, 1)


def test_no_prediction_and_dynamic_association_with_later_prediction(client, account):
    owner, headers = account()
    wafer, _ = seed_wafer(client, owner, prediction=False)
    # A caller may omit the idempotency header on initial creation.
    created = attach(client, wafer, {"Authorization": headers["Authorization"]})
    assert created.status_code == 201
    path = f"{WAFERS}/{wafer}"
    before = client.get(path, headers=headers).json()
    assert before["prediction_history"] == []
    assert before["measurement_comparisons"] == [{
        "wafer_id": str(wafer), "measurement_id": created.json()["id"], "prediction_id": None,
        "model_version": None, "prediction_association": "latest_persisted_prediction",
        "mean_thickness": None, "mean_resistance": None,
    }]
    with owner_transaction(client.app.state.sessions, owner) as session:
        for version, date in (("older", "2026-01-01T00:00:00Z"), ("later", "2026-01-02T00:00:00Z")):
            session.add(Prediction(
                owner_id=owner, wafer_id=wafer, model_version=version, created_at=datetime.fromisoformat(date),
                mean_thickness=175, mean_resistance=4,
            ))
    after = client.get(path, headers=headers).json()
    assert [entry["model_version"] for entry in after["prediction_history"]] == ["later", "older"]
    comparison, = after["measurement_comparisons"]
    assert comparison["prediction_id"] == after["prediction_history"][0]["id"]
    assert comparison["model_version"] == "later"
    assert after["measurements"] == before["measurements"]


def test_nonfinite_ape_and_legacy_values_are_json_safe(client, seeded):
    owner, headers, wafer, job = seeded
    assert attach(client, wafer, headers, {**BODY, THICKNESS: 1e-310}).status_code == 201
    response = client.get(f"{WAFERS}/{wafer}", headers=headers)
    assert response.status_code == 200
    detail = response.json()
    json.dumps(detail, allow_nan=False)
    assert detail["measurement_comparisons"][0]["mean_thickness"] == {
        "predicted_value": 150, "measured_value": 1e-310, "signed_residual": -150,
        "absolute_error": 150, "absolute_percentage_error": None,
    }
    legacy, _ = seed_wafer(client, owner)
    with owner_transaction(client.app.state.sessions, owner) as session:
        session.add(Measurement(wafer_id=legacy, owner_id=owner, job_id=job, provenance={},
                                mean_thickness=float("nan"), mean_resistance=0))
    old = client.get(f"{WAFERS}/{legacy}", headers=headers)
    assert old.status_code == 200
    data = old.json()
    assert data["measurements"][0]["mean_thickness"] is None and data["measurements"][0]["mean_resistance"] == 0
    assert all(data["measurement_comparisons"][0][name] is None for name in ("mean_thickness", "mean_resistance"))


@pytest.mark.parametrize(("rows", "identity", "error"), [
    (["S1;151;0.003"], "s1", "No source row"),
    ([" S1;151;0.003"], "S1", "No source row"),
    (["S1;151;0.003", "S1;152;0.003"], "S1", "Multiple source rows"),
    (["S1;nan;0.003"], "S1", "Invalid source value"),
    (["S1;151"], "S1", "Unexpected historical row width"),
])
def test_extraction_rejects_invalid_or_ambiguous_synthetic_sources(tmp_path, monkeypatch, rows, identity, error):
    path = tmp_path / "synthetic.csv"
    path.write_text("\n".join(["apc_spc_AlCu_inputs_outputs", "wafer_id;mean_thickness;mean_resistance", *rows]),
                    encoding="utf-8-sig")
    monkeypatch.setattr(extractor, "SOURCE", path)
    with pytest.raises(ValueError, match=error):
        extractor.extract_measurement(identity)


def test_genuine_historical_attachment(client, account):
    if not extractor.SOURCE.is_file():
        pytest.skip("Original Infineon AlCu CSV is unavailable")
    owner, headers = account()
    with extractor.SOURCE.open(encoding="utf-8-sig", newline="") as source:
        next(source)
        row, = [row for row in csv.DictReader(source, delimiter=";") if row["wafer_id"] == HISTORICAL_ID]
    body = extractor.extract_measurement(HISTORICAL_ID).model_dump(mode="json")
    assert body == {THICKNESS: float(row["mean_thickness"]), RESISTANCE: float(row["mean_resistance"]),
                    "provenance": {**historical_provenance(HISTORICAL_ID), "measured_at": None}}
    batch = client.post("/api/v1/ingestion", params={"format": "historical"},
                        headers={**headers, "Idempotency-Key": "historical-test-upload"},
                        files={"file": ("historical.csv", subset(20, historical=True), "text/csv")})
    assert batch.status_code == 201, batch.text
    batch_result = batch.json()
    page = client.get(WAFERS, headers=headers, params={"job_id": batch_result["job_id"]})
    assert page.status_code == 200
    wafer, = [entry["id"] for entry in page.json()["items"] if entry["source_wafer_id"] == HISTORICAL_ID]
    record, = [entry for entry in batch_result["records"] if entry["wafer_id"] == wafer]
    path = f"{WAFERS}/{wafer}"
    before = client.get(path, headers=headers).json()
    assert before["source_wafer_id"] == HISTORICAL_ID
    response = attach(client, wafer, headers, body)
    assert response.status_code == 201, response.text
    saved = response.json()
    detail = client.get(path, headers=headers).json()
    assert detail["prediction_history"] == before["prediction_history"] and detail["inputs"] == before["inputs"]
    measurement, = detail["measurements"]
    assert measurement["provenance"] == saved["provenance"] == body["provenance"]
    comparison, = detail["measurement_comparisons"]
    assert (comparison["prediction_id"], comparison["model_version"]) == (record["prediction_id"], "1.0.0")
    for target, key in (("mean_thickness", THICKNESS), ("mean_resistance", RESISTANCE)):
        assert measurement[target] == saved[key] == body[key]
        assert_pair(comparison[target], body[key], record["predictions"][target])
    assert counts(client, owner) == (2, 20, 20, 1)
