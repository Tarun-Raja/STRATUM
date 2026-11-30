"""Wafer reads use synthetic records on guarded PostgreSQL, with genuine bundle checks."""

import json
from datetime import datetime, timezone
from unittest.mock import Mock
from uuid import uuid4

import pytest
from sqlalchemy import event

from backend.app.config import ROOT
from backend.app.db import owner_transaction
from backend.app.models import IngestionJob, Measurement, Prediction, Wafer
from backend.app.prediction_schemas import APC_FEATURES

WAFERS = "/api/v1/wafers"
MODEL = "/api/v1/models/current"
CREATED = datetime(2026, 8, 1, 12, tzinfo=timezone.utc)
START = "2025-01-01T04:00:00"
STOP = "2025-01-02T04:00:00"
WARNINGS = {
    "has_warning": True, "codes": ["ELEVATED_MISSINGNESS"], "missing_apc_inputs": 109,
    "extreme_apc_inputs": 0, "constant_feature_deviations": 0,
    "previously_unobserved_features": 0, "calibrated_uncertainty": False,
}


@pytest.fixture
def seed(client, account):
    owner, headers = account()
    foreign, foreign_headers = account()
    job_ids = [uuid4() for _ in range(3)]
    wafer_ids = sorted((uuid4() for _ in range(3)), reverse=True) + [uuid4()]
    # Equal stored timestamps make descending UUID the tie-breaker.
    older_id, *tied_ids = sorted((uuid4() for _ in range(3)), reverse=True)
    prediction_ids = [*tied_ids, older_id]
    inputs = dict.fromkeys(APC_FEATURES)
    inputs[APC_FEATURES[0]] = 17.5
    inputs["equipment"] = "synthetic-A"
    measurement_id = uuid4()

    for account_id, job_positions, wafer_positions in (
        (owner, (0, 1), (0, 1, 2)), (foreign, (2,), (3,)),
    ):
        with owner_transaction(client.app.state.sessions, account_id) as session:
            session.add_all(IngestionJob(
                id=job_ids[i], owner_id=account_id, source_type="manual",
                idempotency_key=f"synthetic-{i}", payload_sha256="a" * 64,
            ) for i in job_positions)
            session.flush()
            session.add_all(Wafer(
                id=wafer_ids[i], owner_id=account_id, job_id=job_ids[(0, 0, 1, 2)[i]],
                source_record_key=f"synthetic:wafer:{i}", source_wafer_id=None if i == 2 else f"wafer-{i}",
                source_row=None if i == 2 else i + 1, equipment=("synthetic-A", "synthetic-B", None, "synthetic-A")[i],
                runstart=(datetime.fromisoformat(START), datetime.fromisoformat(STOP), None, datetime.fromisoformat(START))[i],
                apc_inputs={name: inputs[name] for name in APC_FEATURES} if i != 2 else {},
                created_at=CREATED if i != 2 else CREATED.replace(day=2),
                slot="02" if i == 0 else None, batchstart=datetime.fromisoformat(START) if i == 0 else None,
            ) for i in wafer_positions)
            session.flush()
            if account_id == owner:
                session.add_all([
                    Prediction(
                        id=prediction_ids[i], wafer_id=wafer_ids[0], owner_id=account_id,
                        model_version=f"synthetic-{i}", created_at=CREATED if i < 2 else CREATED.replace(day=1, hour=11),
                        mean_thickness=150 + i, mean_resistance=0.003 + i / 1000, warnings=WARNINGS if i < 2 else [],
                    ) for i in range(3)
                ])
                session.add(Prediction(
                    wafer_id=wafer_ids[1], owner_id=account_id, model_version="synthetic-legacy",
                    mean_thickness=152, mean_resistance=0.004,
                ))
            session.add(Measurement(
                id=measurement_id if account_id == owner else uuid4(), owner_id=account_id,
                wafer_id=wafer_ids[wafer_positions[0]], job_id=job_ids[job_positions[-1]],
                mean_thickness=151, thickness_quality="synthetic-label", thickness_points=[150.0, None],
                provenance={"source": "synthetic-test"}, received_at=CREATED,
            ))

    return headers, foreign_headers, job_ids, wafer_ids, prediction_ids, inputs, measurement_id


@pytest.mark.parametrize("path", [WAFERS, f"{WAFERS}/{uuid4()}", MODEL])
def test_explorer_requires_authentication(client, path):
    response = client.get(path)
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "unauthorized"


def test_empty_wafer_list(client, account):
    _, headers = account()
    response = client.get(WAFERS, headers=headers)
    assert response.status_code == 200
    assert response.json() == {"items": [], "total": 0, "limit": 50, "offset": 0, "output_scale": "dataset_units"}


def test_list_pagination_order_and_bounded_projection(client, seed):
    headers, _, jobs, wafers, predictions, _, _ = seed
    statements = []
    engine = client.app.state.sessions.kw["bind"]

    def observe(conn, cursor, statement, parameters, context, executemany):
        statements.append(statement.lower())

    event.listen(engine, "before_cursor_execute", observe)
    try:
        response = client.get(WAFERS, headers=headers)
    finally:
        event.remove(engine, "before_cursor_execute", observe)
    assert response.status_code == 200
    data = response.json()
    assert (data["total"], data["limit"], data["offset"]) == (3, 50, 0)
    assert [row["id"] for row in data["items"]] == [str(wafers[i]) for i in (2, 0, 1)]
    assert data["items"][0]["latest_prediction"] is None
    summary = data["items"][1]
    assert summary["job_id"] == str(jobs[0])
    assert (summary["batchstart"], summary["runstart"], summary["slot"]) == (START, START, "02")
    assert datetime.fromisoformat(summary["created_at"]) == CREATED
    assert summary["latest_prediction"] == {
        "id": str(predictions[0]), "model_version": "synthetic-0", "created_at": summary["created_at"],
        "predictions": {"mean_thickness": 150, "mean_resistance": 0.003},
        "warnings": {"has_warning": True, "codes": WARNINGS["codes"]},
    }
    assert data["items"][2]["latest_prediction"]["warnings"] == {"has_warning": None, "codes": None}
    assert "inputs" not in summary
    queries = [query for query in statements if "from wafers" in query]
    assert len(queries) == 1 and "lateral" in queries[0] and "apc_inputs" not in queries[0]
    assert "jsonb_extract_path" in queries[0]

    for limit, offset, indexes in ((1, 1, [0]), (200, 2, [1]), (50, 3, []), (1, 2147483647, [])):
        response = client.get(WAFERS, headers=headers, params={"limit": limit, "offset": offset})
        assert response.status_code == 200
        data = response.json()
        assert (data["total"], data["limit"], data["offset"]) == (3, limit, offset)
        assert [row["id"] for row in data["items"]] == [str(wafers[i]) for i in indexes]


def test_page_size_caps_returned_items(client, account):
    owner, headers = account()
    job = uuid4()
    with owner_transaction(client.app.state.sessions, owner) as session:
        session.add(IngestionJob(
            id=job, owner_id=owner, source_type="manual", idempotency_key="synthetic-large-page",
            payload_sha256="a" * 64,
        ))
        session.flush()
        session.add_all(
            Wafer(owner_id=owner, job_id=job, source_record_key=f"synthetic-page:{i}", apc_inputs={})
            for i in range(201)
        )
    first = client.get(WAFERS, headers=headers).json()
    maximum = client.get(WAFERS, headers=headers, params={"limit": 200}).json()
    last = client.get(WAFERS, headers=headers, params={"offset": 200}).json()
    assert first["total"] == maximum["total"] == last["total"] == 201
    assert len(first["items"]) == 50 and len(maximum["items"]) == 200 and len(last["items"]) == 1
    assert first["items"] == maximum["items"][:50]
    assert len({row["id"] for row in maximum["items"] + last["items"]}) == 201


@pytest.mark.parametrize("params", [
    {"limit": 0}, {"limit": 201}, {"limit": "x"}, {"offset": -1}, {"offset": 2147483648},
    {"job_id": "bad"}, {"equipment": ""}, {"equipment": "x" * 256}, {"equipment": "\0"},
    {"runstart_from": "2025-01-01"}, {"runstart_from": START + "Z"},
    {"runstart_before": STOP + "+05:30"}, {"runstart_from": "1735704000"},
    {"runstart_from": "2025-02-30T04:00:00"},
    {"runstart_from": STOP, "runstart_before": START}, {"runstart_from": START, "runstart_before": START},
])
def test_list_invalid_parameters(client, account, params):
    _, headers = account()
    response = client.get(WAFERS, headers=headers, params=params)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"
    assert response.json()["error"]["details"][0]["location"][0] == "query"


def test_filters_counts_and_owner_isolation(client, seed):
    headers, foreign, jobs, wafers, _, _, _ = seed
    for params, indexes in (
        ({"equipment": "synthetic-A"}, [0]), ({"equipment": "Synthetic-A"}, []),
        ({"job_id": str(jobs[0])}, [0, 1]), ({"job_id": str(jobs[1])}, [2]),
        ({"job_id": str(jobs[2])}, []), ({"job_id": str(uuid4())}, []),
        ({"runstart_from": START}, [0, 1]), ({"runstart_from": STOP}, [1]),
        ({"runstart_before": STOP}, [0]), ({"runstart_before": START}, []),
        ({"runstart_from": START + ".000001"}, [1]),
        ({"runstart_from": START, "runstart_before": STOP, "job_id": str(jobs[0]), "equipment": "synthetic-A"}, [0]),
        ({"runstart_from": START, "runstart_before": STOP, "job_id": str(jobs[2]), "equipment": "synthetic-A"}, []),
    ):
        response = client.get(WAFERS, headers=headers, params={"limit": 1, **params})
        assert response.status_code == 200
        data = response.json()
        assert data["total"] == len(indexes)
        assert [row["id"] for row in data["items"]] == [str(wafers[i]) for i in indexes[:1]]

    response = client.get(WAFERS, headers=foreign, params={"equipment": "synthetic-A", "runstart_from": START})
    assert response.status_code == 200
    assert response.json()["total"] == 1
    assert [row["id"] for row in response.json()["items"]] == [str(wafers[3])]
    inaccessible = client.get(f"{WAFERS}/{wafers[3]}", headers=headers)
    unknown = client.get(f"{WAFERS}/{uuid4()}", headers=headers)
    reverse = client.get(f"{WAFERS}/{wafers[0]}", headers=foreign)
    assert inaccessible.status_code == unknown.status_code == reverse.status_code == 404
    assert inaccessible.json() == unknown.json() == reverse.json()
    invalid = client.get(f"{WAFERS}/invalid", headers=headers)
    assert invalid.status_code == 422 and invalid.json()["error"]["code"] == "validation_error"


def test_detail_history_measurements_and_outage(client, seed, monkeypatch):
    headers, _, jobs, wafers, prediction_ids, inputs, measurement_id = seed
    monkeypatch.setattr(client.app.state.runtime, "engine", None)
    response = client.get(f"{WAFERS}/{wafers[0]}", headers=headers)
    assert response.status_code == 200
    detail = response.json()
    assert detail["id"] == str(wafers[0])
    assert detail["job_id"] == str(jobs[0])
    assert (detail["source_record_key"], detail["source_wafer_id"], detail["source_row"]) == ("synthetic:wafer:0", "wafer-0", 1)
    assert detail["inputs"] == inputs and len(detail["inputs"]) == 111
    assert detail["equipment"] == detail["inputs"]["equipment"]
    assert detail["output_scale"] == "dataset_units"
    history = detail["prediction_history"]
    assert [p["id"] for p in history] == list(map(str, prediction_ids))
    for i, p in enumerate(history):
        assert p["model_version"] == f"synthetic-{i}"
        assert p["predictions"] == {"mean_thickness": 150 + i, "mean_resistance": 0.003 + i / 1000}
        assert p["warnings"] == (WARNINGS if i < 2 else [])
        assert datetime.fromisoformat(p["created_at"]) == (CREATED if i < 2 else CREATED.replace(hour=11))
    received_at = detail["measurements"][0]["received_at"]
    assert datetime.fromisoformat(received_at) == CREATED
    assert detail["measurements"] == [{
        "id": str(measurement_id), "job_id": str(jobs[1]), "mean_thickness": 151, "mean_resistance": None,
        "thickness_quality": "synthetic-label", "resistance_quality": None, "stable_state": None,
        "thickness_points": [150, None], "resistance_points": None, "resistivity_points": None,
        "received_at": received_at, "provenance": {"source": "synthetic-test"},
    }]
    comparison, = detail["measurement_comparisons"]
    assert comparison["prediction_id"] == str(prediction_ids[0])
    assert comparison["model_version"] == "synthetic-0"
    assert comparison["measurement_id"] == str(measurement_id)
    assert comparison["mean_thickness"]["signed_residual"] == 1
    assert comparison["mean_resistance"] is None
    empty = client.get(f"{WAFERS}/{wafers[2]}", headers=headers).json()
    assert empty["prediction_history"] == empty["measurements"] == []
    assert empty["measurement_comparisons"] == []
    assert all(empty[field] is None for field in ("runstart", "runend", "batchstart", "batchend", "source_wafer_id", "equipment"))
    assert empty["inputs"] == dict.fromkeys(inputs)
    assert client.get(WAFERS, headers=headers).status_code == 200
    outage = client.get(MODEL, headers=headers)
    assert outage.status_code == 503
    assert outage.json()["error"] == {"code": "model_unavailable", "message": "Trusted model unavailable", "details": None}


def test_genuine_prediction_round_trips_through_explorer(client, account, monkeypatch):
    _, headers = account()
    historical = json.loads((ROOT / "ml/artifacts/inference_fixture.json").read_text(encoding="utf-8"))
    response = client.post("/api/v1/predictions", headers=headers, json={"inputs": historical["inputs"]})
    assert response.status_code == 201
    result = response.json()
    record = result["records"][0]
    monkeypatch.setattr(client.app.state.runtime.engine, "predict_one", Mock(side_effect=AssertionError("Unexpected inference")))
    detail = client.get(f"{WAFERS}/{result['wafer_id']}", headers=headers).json()
    assert detail["inputs"] == historical["inputs"]
    assert detail["job_id"] == result["job_id"]
    assert detail["prediction_history"] == [{
        "id": result["prediction_id"], "model_version": result["model_version"],
        "predictions": record["predictions"], "warnings": record["warnings"],
        "created_at": detail["prediction_history"][0]["created_at"],
    }]
    assert detail["measurements"] == []


def test_model_information_matches_verified_bundle(client, account, monkeypatch):
    _, headers = account()
    runtime = client.app.state.runtime
    engine = runtime.engine
    info = engine.get_model_information()
    metadata = {**info["metadata"], "private_path": "synthetic-private-marker"}
    comparison = [{**row, "internal": "synthetic-private-marker"} for row in info["final_performance"]]
    get_info = Mock(return_value={**info, "metadata": metadata, "final_performance": comparison})
    monkeypatch.setattr(engine, "get_model_information", get_info)
    monkeypatch.setattr(runtime, "load", Mock(side_effect=AssertionError("Unexpected model load")))
    with runtime.inference_slot():
        response = client.get(MODEL, headers=headers)
    assert response.status_code == 200
    get_info.assert_called_once_with()
    data = response.json()
    json.dumps(data, allow_nan=False)
    assert "synthetic-private-marker" not in response.text
    assert set(data) == {
        "model_version", "targets", "output_scale", "physical_unit_verified", "input_requirements",
        "target_configurations", "final_evaluation", "global_explainability", "intended_use", "prediction_time", "limitations",
    }
    assert (data["model_version"], data["targets"]) == (info["model_version"], info["targets"])
    assert (data["output_scale"], data["physical_unit_verified"]) == ("dataset_units", False)
    assert data["input_requirements"]["required_columns"] == info["input_schema"]["required_columns"]
    assert data["input_requirements"]["apc_feature_count"] == len(APC_FEATURES)
    model_eval = data["final_evaluation"]
    assert model_eval["sample_count"] == metadata["final_test_records"] == engine.evaluation["partition_summary"]["final_test_records"]
    assert model_eval["partition"] == metadata["evaluation_partition"]
    assert data["limitations"] == engine.evaluation["limitations"]
    for row in comparison:
        target = row["Target"]
        config = metadata["model_configurations"][target]
        assert data["target_configurations"][target] == {
            "name": config["name"], "algorithm": config["algorithm"], "include_equipment": config["include_equipment"],
            "input_columns": engine.evaluation["input_columns"][target], "missing_strategy": config["parameters"]["missing_strategy"],
        }
        assert model_eval["metrics"][target] == {
            "mae": row["Final Test MAE"], "rmse": row["Final Test RMSE"], "r2": row["Final Test R2"],
            "mape_percent": row["Final Test MAPE (%)"], "bias": row["Final Test Bias"],
            "non_positive_predictions": row["Non-Positive Predictions"],
        }
        assert model_eval["reference_baselines"][target] == {
            "name": row["Reference Baseline"], "mae": row["Baseline MAE"],
            "mae_improvement_percent": row["MAE Improvement (%)"],
        }
    bootstrap = model_eval["bootstrap"]
    assert bootstrap["scope"] == "aggregate_evaluation_metrics"
    assert bootstrap["primary_cluster"] == engine.evaluation["bootstrap_configuration"]["primary_cluster"]
    for actual, recorded in zip(bootstrap["intervals"], engine.evaluation["bootstrap_intervals"], strict=True):
        assert actual == {
            "target": recorded["Target"], "model": recorded["Model"], "metric": recorded["Metric"],
            "point_estimate": recorded["Point Estimate"], "lower": recorded["Lower CI"], "upper": recorded["Upper CI"],
            "valid_replicates": recorded["Valid Replicates"], "clusters": recorded["Clusters"],
        }
    summary = data["global_explainability"]
    explanation = info["global_explainability"]
    assert (summary["population"], summary["sample_count"], summary["method"]) == (
        explanation["explanation_population"], explanation["records"], explanation["method"],
    )
    for target, features in summary["top_features"].items():
        assert len(features) == 10
        for actual, recorded in zip(features, explanation["targets"][target]["global_importance"][:10], strict=True):
            assert actual == {
                "feature": recorded["Feature"], "mean_absolute_contribution": recorded["Mean Absolute Contribution"],
                "mean_signed_contribution": recorded["Mean Signed Contribution"],
                "relative_importance_percent": recorded["Relative Importance (%)"],
            }
    for private in ("dataset_sha256", "runtime_versions", "extreme_error_summary", "final_extreme_explanations", ".joblib"):
        assert private not in response.text
