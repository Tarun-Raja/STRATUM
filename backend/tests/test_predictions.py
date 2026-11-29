"""Real API/PostgreSQL checks. Only fixture.inputs is a genuine historical record.

Accounts, source metadata, modified inputs and injected failures are synthetic.
"""

import json
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from secrets import token_urlsafe
from threading import Barrier
from unittest.mock import Mock
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, func, select

from backend.app import predictions
from backend.app.config import ROOT, Settings
from backend.app.db import owner_transaction
from backend.app.ingestion import source_record_key
from backend.app.main import create_app
from backend.app.models import IngestionJob, Prediction, User, Wafer
from backend.app.prediction_schemas import APC_FEATURES

PATH = "/api/v1/predictions"


@pytest.fixture(scope="module")
def client(postgres):
    database, _ = postgres
    with TestClient(create_app(Settings(database=database, jwt_secret=token_urlsafe(48)))) as client:
        yield client


@pytest.fixture(scope="module")
def historical():
    return json.loads((ROOT / "ml/artifacts/inference_fixture.json").read_text(encoding="utf-8"))


@pytest.fixture
def account(client, users):
    def create():
        owner = uuid4()
        with client.app.state.sessions.begin() as session:
            session.add(User(id=owner, email=f"{owner}@example.com", password_hash="synthetic-unused"))
        users.append(owner)
        token = client.app.state.auth.issue(owner).access_token
        return owner, {"Authorization": f"Bearer {token}", "Idempotency-Key": "synthetic-key"}

    return create


def counts(client, owner):
    with owner_transaction(client.app.state.sessions, owner) as session:
        return tuple(
            session.scalar(select(func.count()).select_from(model).where(model.owner_id == owner))
            for model in (IngestionJob, Wafer, Prediction)
        )


def test_openapi_and_idempotency_header(client, historical):
    spec = client.get("/openapi.json").json()
    route = spec["paths"][PATH]["post"]
    assert route["security"]
    assert {"201", "200", "401", "409", "422", "500", "503"} == set(route["responses"])
    inputs = spec["components"]["schemas"]["WaferInputs"]
    assert inputs["additionalProperties"] is False
    assert set(inputs["required"]) == set(inputs["properties"]) == set(historical["inputs"])
    preflight = client.options(PATH, headers={
        "Origin": "http://localhost:5173", "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "Authorization, Content-Type, Idempotency-Key",
    })
    assert preflight.status_code == 200


def test_historical_prediction_persistence_and_replay(client, account, historical, monkeypatch):
    owner, headers = account()
    inputs = historical["inputs"]
    runtime = client.app.state.runtime
    expected = runtime.engine.predict_one(inputs)
    metadata = {
        "namespace": "synthetic", "source_wafer_id": "fixture-check", "lot": "synthetic lot",
        "bat_id": "synthetic batch", "machine": "synthetic machine",
        "runstart": "2026-01-01T00:00:00", "runend": "2026-01-01T01:00:00",
    }
    body = {"inputs": inputs, "source_metadata": metadata}
    response = client.post(PATH, headers=headers, json=body)
    assert response.status_code == 201
    data = response.json()
    assert json.loads(json.dumps(data, allow_nan=False)) == data
    assert {k: v for k, v in data.items() if k not in ("job_id", "wafer_id", "prediction_id")} == expected
    assert data["records"][0]["predictions"] == pytest.approx(historical["expected_predictions"], rel=1e-10, abs=1e-15)

    with owner_transaction(client.app.state.sessions, owner) as session:
        job = session.get(IngestionJob, UUID(data["job_id"]))
        wafer = session.get(Wafer, UUID(data["wafer_id"]))
        prediction = session.get(Prediction, UUID(data["prediction_id"]))
        assert job.owner_id == prediction.owner_id == wafer.owner_id == owner
        assert (job.id, wafer.id) == (wafer.job_id, prediction.wafer_id)
        assert (job.status, job.record_count, job.succeeded_count, job.failed_count) == ("succeeded", 1, 1, 0)
        assert job.started_at <= job.finished_at
        assert set(wafer.apc_inputs) == set(inputs) - {"equipment"}
        assert {**wafer.apc_inputs, "equipment": wafer.equipment} == inputs
        assert wafer.source_record_key == source_record_key(namespace="synthetic", wafer_id="fixture-check")
        for name in ("source_wafer_id", "lot", "bat_id", "machine"):
            assert getattr(wafer, name) == metadata[name]
        for name in ("runstart", "runend"):
            assert getattr(wafer, name) == datetime.fromisoformat(metadata[name])
        assert prediction.model_version == expected["model_version"]
        assert prediction.warnings == expected["records"][0]["warnings"]
        for name, value in expected["records"][0]["predictions"].items():
            assert getattr(prediction, name) == value

    monkeypatch.setattr(runtime, "engine", None)
    retry = client.post(PATH, headers=headers, json={**body, "inputs": dict(reversed(inputs.items()))})
    assert retry.status_code == 200 and retry.json() == data
    for changed in (
        {**body, "source_metadata": {**metadata, "lot": "synthetic change"}},
        {**body, "inputs": {**inputs, "equipment": "synthetic change"}},
    ):
        conflict = client.post(PATH, headers=headers, json=changed)
        assert conflict.status_code == 409 and conflict.json()["error"]["code"] == "idempotency_conflict"
    duplicate = client.post(PATH, headers={**headers, "Idempotency-Key": "other"}, json=body)
    assert duplicate.status_code == 409 and duplicate.json()["error"]["code"] == "source_conflict"
    assert counts(client, owner) == (1, 1, 1)


def test_auth_and_owner_isolation(client, account, historical):
    body = {"inputs": historical["inputs"], "source_metadata": {"namespace": "synthetic", "source_wafer_id": "same"}}
    denied = client.post(PATH, json=body)
    assert denied.status_code == 401 and denied.json()["error"]["code"] == "unauthorized"
    a, headers_a = account()
    b, headers_b = account()
    first = client.post(PATH, headers=headers_a, json=body)
    second = client.post(PATH, headers=headers_b, json=body)
    assert first.status_code == second.status_code == 201
    for field in ("job_id", "wafer_id", "prediction_id"):
        assert first.json()[field] != second.json()[field]
    assert counts(client, a) == counts(client, b) == (1, 1, 1)
    with owner_transaction(client.app.state.sessions, b) as session:
        for model, field in ((IngestionJob, "job_id"), (Wafer, "wafer_id"), (Prediction, "prediction_id")):
            assert session.get(model, UUID(first.json()[field])) is None


@pytest.mark.parametrize("case", [
    "missing_apc", "missing_equipment_key", "unexpected_apc", "boolean", "string", "nan", "inf",
    "-inf", "all_missing", "equipment_number", "unexpected_metadata", "unexpected_top", "duplicate_key",
])
def test_synthetic_invalid_inputs(client, account, historical, case):
    owner, headers = account()
    inputs = historical["inputs"].copy()
    first = APC_FEATURES[0]
    body = {"inputs": inputs}
    invalid = {"boolean": True, "string": "1", "nan": float("nan"), "inf": float("inf"), "-inf": -float("inf")}
    if case in invalid:
        inputs[first] = invalid[case]
    elif case == "missing_apc":
        del inputs[first]
    elif case == "missing_equipment_key":
        del inputs["equipment"]
    elif case == "unexpected_apc":
        inputs["mean_thickness"] = 1
    elif case == "all_missing":
        inputs.update(dict.fromkeys(APC_FEATURES))
    elif case == "equipment_number":
        inputs["equipment"] = 1
    elif case == "unexpected_metadata":
        body["source_metadata"] = {"owner_id": str(uuid4())}
    elif case == "unexpected_top":
        body["owner_id"] = str(uuid4())
    raw = json.dumps(body)
    if case == "duplicate_key":
        raw = raw.replace('"inputs": {', '"inputs": {"equipment": null, ')
    response = client.post(PATH, headers={**headers, "Content-Type": "application/json"}, content=raw)
    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "validation_error"
    if case in invalid or case == "missing_apc":
        assert error["details"][0]["column"] == first and error["details"][0]["row_index"] == 0
    assert counts(client, owner) == (0, 0, 0)


@pytest.mark.parametrize("equipment, code", [
    ("  synthetic-unknown  ", "UNKNOWN_EQUIPMENT"), (None, "MISSING_EQUIPMENT"), ("  ", "MISSING_EQUIPMENT"),
])
def test_synthetic_input_warnings(client, account, historical, equipment, code):
    owner, headers = account()
    del headers["Idempotency-Key"]
    inputs = {**historical["inputs"], APC_FEATURES[0]: None, "equipment": equipment}
    response = client.post(PATH, headers=headers, json={"inputs": inputs})
    assert response.status_code == 201
    record = response.json()["records"][0]
    assert record == client.app.state.runtime.engine.predict_one(inputs)["records"][0]
    assert code in record["warnings"]["codes"] and record["warnings"]["missing_apc_inputs"] >= 1
    with owner_transaction(client.app.state.sessions, owner) as session:
        wafer = session.get(Wafer, UUID(response.json()["wafer_id"]))
        assert wafer.apc_inputs[APC_FEATURES[0]] is None and wafer.equipment == record["equipment"]


@pytest.mark.parametrize("conflicting", [False, True])
def test_concurrent_retries(client, account, historical, monkeypatch, conflicting):
    owner, headers = account()
    barrier = Barrier(2)
    claim = predictions.get_or_create_job

    def simultaneous_claim(*args, **kwargs):
        barrier.wait(timeout=10)
        return claim(*args, **kwargs)

    monkeypatch.setattr(predictions, "get_or_create_job", simultaneous_claim)
    runtime = client.app.state.runtime
    infer = Mock(wraps=runtime.predict_one_sync)
    monkeypatch.setattr(runtime, "predict_one_sync", infer)
    body = {"inputs": historical["inputs"]}
    other = {**body, "source_metadata": {"lot": "synthetic change"}} if conflicting else body
    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(client.post, PATH, headers=headers, json=item) for item in (body, other)]
        responses = [future.result(timeout=20) for future in futures]
    assert sorted(r.status_code for r in responses) == ([201, 409] if conflicting else [200, 201])
    if not conflicting:
        assert responses[0].json() == responses[1].json()
    infer.assert_called_once()
    assert counts(client, owner) == (1, 1, 1)


def test_persistence_failure_rolls_back_and_key_can_retry(client, account, historical):
    owner, headers = account()
    body = {"inputs": historical["inputs"]}

    def violate_prediction_constraint(mapper, connection, target):
        target.mean_thickness = -1  # synthetic failure in the final INSERT

    event.listen(Prediction, "before_insert", violate_prediction_constraint)
    try:
        failed = client.post(PATH, headers=headers, json=body)
    finally:
        event.remove(Prediction, "before_insert", violate_prediction_constraint)
    assert failed.status_code == 500
    assert failed.json() == {"error": {"code": "internal_error", "message": "Internal server error", "details": None}}
    assert counts(client, owner) == (0, 0, 0)
    assert client.post(PATH, headers=headers, json=body).status_code == 201
    assert counts(client, owner) == (1, 1, 1)


def test_unavailable_model(client, account, historical, monkeypatch):
    owner, headers = account()
    monkeypatch.setattr(client.app.state.runtime, "engine", None)
    result = client.post(PATH, headers=headers, json={"inputs": historical["inputs"]})
    assert result.status_code == 503 and result.json()["error"]["code"] == "model_unavailable"
    assert counts(client, owner) == (0, 0, 0)


def test_synthetic_nonfinite_model_output_is_redacted(client, account, historical, monkeypatch):
    owner, headers = account()
    runtime = client.app.state.runtime
    invalid = runtime.engine.predict_one(historical["inputs"])
    invalid["records"][0]["predictions"]["mean_thickness"] = float("nan")
    monkeypatch.setattr(runtime, "predict_one_sync", lambda _: invalid)
    response = client.post(PATH, headers=headers, json={"inputs": historical["inputs"]})
    assert response.status_code == 500 and response.json()["error"]["code"] == "internal_error"
    assert "NaN" not in response.text
    assert counts(client, owner) == (0, 0, 0)
