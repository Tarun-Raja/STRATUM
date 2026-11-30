"""Local TreeSHAP on guarded PostgreSQL. Accounts and failure cases are synthetic."""

import json
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Event
from unittest.mock import Mock
from uuid import UUID, uuid4

import pandas as pd
import pytest
from sqlalchemy import select

from backend.app.config import ROOT
from backend.app.db import owner_transaction
from backend.app.models import IngestionJob, Measurement, Prediction, Wafer
from backend.app.prediction_schemas import MODEL_COLUMNS
from ml.explainability import aggregate_raw_contributions, calculate_tree_contributions, unwrap_fitted_pipeline

WAFERS = "/api/v1/wafers"


def path(wafer_id):
    return f"{WAFERS}/{wafer_id}/explanation"


@pytest.fixture(scope="module")
def historical_inputs():
    return json.loads((ROOT / "ml/artifacts/inference_fixture.json").read_text(encoding="utf-8"))["inputs"]


@pytest.fixture
def persisted(client, account, historical_inputs):
    owner, headers = account()
    result = client.post("/api/v1/predictions", json={"inputs": historical_inputs}, headers=headers)
    assert result.status_code == 201
    return owner, headers, result.json()


def records(client, owner):
    with owner_transaction(client.app.state.sessions, owner) as session:
        return [
            session.execute(select(model.__table__).order_by(model.id)).mappings().all()
            for model in (IngestionJob, Wafer, Prediction, Measurement)
        ]


def assert_error(response, status, code):
    assert response.status_code == status
    error = response.json()["error"]
    assert set(error) == {"code", "message", "details"}
    assert error["code"] == code
    return error


def test_explanation_requires_authentication(client):
    assert_error(client.get(path(uuid4())), 401, "unauthorized")
    route = client.get("/openapi.json").json()["paths"][path("{id}")]["get"]
    assert route["security"]
    assert set(route["responses"]) == {"200", "401", "404", "409", "422", "500", "503"}


@pytest.mark.parametrize("query, top_n", [({}, 10), ({"top_n": 1}, 1), ({"top_n": 10}, 10), ({"top_n": 20}, 20)])
def test_genuine_persisted_explanations(client, persisted, historical_inputs, monkeypatch, query, top_n):
    owner, headers, saved = persisted
    wafer_id, prediction_id = saved["wafer_id"], saved["prediction_id"]
    engine = client.app.state.runtime.engine
    expected = engine.explain_one(historical_inputs, top_n=top_n)
    pool = client.app.state.sessions.kw["bind"].pool

    # Wrap the genuine call to observe the request inputs and connection state.
    original = engine.explain_one

    def explain(inputs, top_n):
        assert pool.checkedout() == 0
        assert list(inputs) == MODEL_COLUMNS
        assert inputs == historical_inputs
        return original(inputs, top_n=top_n)

    spy = Mock(side_effect=explain)
    monkeypatch.setattr(engine, "explain_one", spy)
    before = records(client, owner)
    response = client.get(path(wafer_id), params={**query, "equipment": "ignored"}, headers=headers)
    assert response.status_code == 200, response.json()
    spy.assert_called_once_with(historical_inputs, top_n=top_n)
    assert records(client, owner) == before
    data = response.json()
    assert json.loads(json.dumps(data, allow_nan=False)) == data
    assert (data["wafer_id"], data["prediction_id"], data["model_version"], data["top_n"]) == (
        wafer_id, prediction_id, "1.0.0", top_n,
    )
    assert data["output_scale"] == "dataset_units"
    assert data["predictions"] == expected["records"][0]["predictions"] == saved["records"][0]["predictions"]
    assert data["warnings"] == expected["records"][0]["warnings"] == saved["records"][0]["warnings"]
    assert data["warnings"]["calibrated_uncertainty"] is False
    assert data["explanations"] == expected["explanations"]
    assert set(data["explanations"]) == {"mean_thickness", "mean_resistance"}
    restrictions = " ".join(data["interpretation_restrictions"])
    for phrase in ("physical causality", "base prediction", "control recommendations",
                   "Verified physical units", "heuristic", "wafer acceptance decision"):
        assert phrase in restrictions

    for target, evidence in data["explanations"].items():
        assert evidence["target"] == target
        assert evidence["output_scale"] == "Original dataset target scale"
        assert evidence["prediction"] == pytest.approx(data["predictions"][target], rel=1e-6, abs=1e-10)
        top = evidence["top_features"]
        assert len(top) == top_n
        magnitudes = [item["absolute_contribution"] for item in top]
        assert magnitudes == sorted(magnitudes, reverse=True)
        if top_n >= 10:
            assert {item["direction"] for item in top} >= {"increases_prediction", "decreases_prediction"}
        # Use the native transformed contributions to check omitted-feature
        # aggregation and the resistance inverse transform independently.
        inputs = engine.validate_inputs(pd.DataFrame([historical_inputs]))[engine.input_columns[target]]
        pipeline, offset, scale = unwrap_fitted_pipeline(engine.models[target])
        native = calculate_tree_contributions(pipeline, inputs)
        grouped = aggregate_raw_contributions(native, engine.apc_features).iloc[0]
        assert evidence["base_prediction"] == pytest.approx(native["base_predictions"][0] * scale + offset)
        for item in top:
            assert item["input_value"] == historical_inputs[item["feature"]]
            assert item["contribution"] == pytest.approx(grouped[item["feature"]] * scale, rel=1e-10, abs=1e-15)
        omitted = grouped.drop([item["feature"] for item in top]).sum() * scale
        assert evidence["other_feature_contribution"] == pytest.approx(omitted, rel=1e-10, abs=1e-15)
        rebuilt = evidence["base_prediction"] + sum(item["contribution"] for item in top) + omitted
        assert rebuilt == pytest.approx(evidence["reconstructed_prediction"], rel=1e-10, abs=1e-15)
        assert rebuilt == pytest.approx(data["predictions"][target], rel=1e-5, abs=1e-10)
        assert evidence["reconstruction_error"] == abs(evidence["prediction"] - evidence["reconstructed_prediction"])


@pytest.mark.parametrize("bad", ["0", "-1", "21", "abc", "", "true", "1.0", "1.5"])
def test_invalid_feature_count(client, account, bad):
    _, headers = account()
    error = assert_error(client.get(path(uuid4()), params={"top_n": bad}, headers=headers), 422, "validation_error")
    assert error["details"][0]["location"] == ["query", "top_n"]


def test_invalid_wafer_uuid(client, account):
    _, headers = account()
    error = assert_error(client.get(path("malformed"), headers=headers), 422, "validation_error")
    assert error["details"][0]["location"] == ["path", "id"]


def test_owner_isolation_and_missing_prediction(client, account, persisted, monkeypatch):
    owner, headers, saved = persisted
    _, foreign_headers = account()
    runtime = client.app.state.runtime
    explain = Mock()
    monkeypatch.setattr(runtime.engine, "explain_one", explain)
    url = path(saved["wafer_id"])
    hidden = assert_error(client.get(url, headers=foreign_headers), 404, "not_found")
    unknown = assert_error(client.get(path(uuid4()), headers=headers), 404, "not_found")
    assert hidden == unknown
    with owner_transaction(client.app.state.sessions, owner) as session:
        session.delete(session.get(Prediction, UUID(saved["prediction_id"])))
    assert_error(client.get(url, headers=headers), 409, "prediction_unavailable")
    explain.assert_not_called()


def test_latest_prediction_and_version_compatibility(client, persisted, monkeypatch):
    owner, headers, saved = persisted
    url = path(saved["wafer_id"])
    with owner_transaction(client.app.state.sessions, owner) as session:
        trusted = session.get(Prediction, UUID(saved["prediction_id"]))
        trusted.id = UUID(int=2)
        first = Prediction(
            id=UUID(int=1), wafer_id=trusted.wafer_id, owner_id=owner, model_version="synthetic-old",
            created_at=trusted.created_at, mean_thickness=1, mean_resistance=1,
        )
        second = Prediction(
            id=UUID(int=3), wafer_id=trusted.wafer_id, owner_id=owner, model_version="synthetic-future",
            created_at=trusted.created_at - timedelta(seconds=1), mean_thickness=1, mean_resistance=1,
        )
        session.add_all((first, second))
    engine = client.app.state.runtime.engine
    explain = Mock(wraps=engine.explain_one)
    monkeypatch.setattr(engine, "explain_one", explain)
    chosen = client.get(url, headers=headers)
    assert chosen.status_code == 200
    assert chosen.json()["prediction_id"] == str(UUID(int=2))
    explain.reset_mock()
    with owner_transaction(client.app.state.sessions, owner) as session:
        conflicting = session.get(Prediction, UUID(int=3))
        conflicting.created_at = session.get(Prediction, UUID(int=2)).created_at
    error = assert_error(client.get(url, headers=headers), 409, "model_version_mismatch")
    assert "synthetic-future" not in error["message"]
    explain.assert_not_called()


def test_model_unavailable(client, persisted, monkeypatch):
    _, headers, saved = persisted
    monkeypatch.setattr(client.app.state.runtime, "engine", None)
    assert_error(client.get(path(saved["wafer_id"]), headers=headers), 503, "model_unavailable")


def test_model_slot_shared_and_event_loop_responsive(client, persisted, historical_inputs, monkeypatch):
    _, headers, saved = persisted
    url = path(saved["wafer_id"])
    runtime = client.app.state.runtime
    entered, release = Event(), Event()
    original = runtime.engine.explain_one

    def wait_for_release(inputs, top_n):
        entered.set()
        assert release.wait(10)
        return original(inputs, top_n=top_n)

    monkeypatch.setattr(runtime.engine, "explain_one", wait_for_release)
    with ThreadPoolExecutor(max_workers=1) as pool:
        active = pool.submit(client.get, url, headers=headers)
        try:
            assert entered.wait(10)
            assert client.get("/health/live").status_code == 200
            assert_error(client.get(url, headers=headers), 503, "model_busy")
            prediction = client.post(
                "/api/v1/predictions", json={"inputs": historical_inputs},
                headers={**headers, "Idempotency-Key": "synthetic-busy"},
            )
            assert_error(prediction, 503, "model_busy")
        finally:
            release.set()
        assert active.result(timeout=10).status_code == 200


@pytest.mark.parametrize("fault", [
    "version", "thickness", "resistance", "explained_prediction", "nonfinite", "reconstruction",
    "additivity", "remainder", "residual", "ordering", "direction", "engine_error",
])
def test_invalid_engine_evidence_is_redacted(client, persisted, historical_inputs, monkeypatch, fault):
    _, headers, saved = persisted
    engine = client.app.state.runtime.engine
    raw = engine.explain_one(historical_inputs)
    thickness = raw["explanations"]["mean_thickness"]
    resistance = raw["explanations"]["mean_resistance"]
    if fault == "version":
        raw["model_version"] = "synthetic"
    elif fault in {"thickness", "resistance"}:
        raw["records"][0]["predictions"][f"mean_{fault}"] *= 1 + 1e-8
    elif fault == "explained_prediction":
        thickness["prediction"] += 0.1
    elif fault == "nonfinite":
        resistance["top_features"][0]["contribution"] = float("inf")
    elif fault == "reconstruction":
        resistance["reconstructed_prediction"] += 0.01
    elif fault == "additivity":
        resistance["base_prediction"] += 0.000001
        resistance["reconstructed_prediction"] = (
            resistance["base_prediction"] + sum(item["contribution"] for item in resistance["top_features"])
            + resistance["other_feature_contribution"]
        )
        resistance["reconstruction_error"] = abs(resistance["prediction"] - resistance["reconstructed_prediction"])
    elif fault == "remainder":
        thickness["total_feature_contribution"] += 0.1
    elif fault == "residual":
        thickness["reconstruction_error"] += 0.1
    elif fault == "ordering":
        thickness["top_features"].reverse()
    elif fault == "direction":
        thickness["top_features"][0]["direction"] = "neutral"
    outcome = Mock(return_value=raw)
    if fault == "engine_error":
        outcome.side_effect = AssertionError("synthetic private path and unexpected data")
    monkeypatch.setattr(engine, "explain_one", outcome)
    response = client.get(path(saved["wafer_id"]), headers=headers)
    assert assert_error(response, 500, "explanation_invalid") == {
        "code": "explanation_invalid", "message": "A consistent explanation could not be generated", "details": None,
    }
