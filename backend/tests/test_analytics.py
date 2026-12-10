"""Synthetic operational analytics cases using the guarded PostgreSQL test database."""

from datetime import datetime
from math import sqrt
from uuid import UUID

import pytest
from sqlalchemy import event, text
from sqlalchemy.exc import OperationalError

from backend.app.db import owner_transaction
from backend.app.models import IngestionJob, Measurement, Prediction, QualityObservation, Wafer

OVERVIEW = "/api/v1/analytics/overview"
QUALITY = "/api/v1/analytics/quality"
EQUIPMENT = "/api/v1/analytics/equipment"
WAFERS = "/api/v1/wafers"
QUALITY_FIELDS = ("quality_thickness", "quality_resistance", "quality_resistivity", "quality_overall")
T = "mean_thickness"
R = "mean_resistance"


def warnings(*codes):
    return {"has_warning": bool(codes), "codes": list(codes)}


def add_wafer(session, owner, label, *, equipment="EQ-A", date=None, source="manual"):
    job = IngestionJob(
        owner_id=owner, source_type=source, source_sha256="b" * 64 if source != "manual" else None,
        idempotency_key=f"job-{label}", payload_sha256="a" * 64, record_count=20,
    )
    session.add(job)
    session.flush()
    wafer = Wafer(
        owner_id=owner, job_id=job.id, source_record_key=f"synthetic:{label}", source_wafer_id=label,
        equipment=equipment, runstart=datetime.fromisoformat(date) if date else None,
        apc_inputs={"synthetic_private_apc": 123},
    )
    session.add(wafer)
    session.flush()
    return wafer.id, job.id


def add_prediction(session, owner, wafer, thickness, resistance, *, version="1.0.0", at=None, id_=None, payload=None):
    row = Prediction(
        id=id_, owner_id=owner, wafer_id=wafer, model_version=version,
        mean_thickness=thickness, mean_resistance=resistance, warnings=warnings() if payload is None else payload,
        created_at=datetime.fromisoformat(at or "2025-01-01T00:00:00+00:00"),
    )
    session.add(row)
    return row


def add_measurement(session, owner, wafer, job, thickness, resistance):
    session.add(Measurement(
        owner_id=owner, wafer_id=wafer, job_id=job, mean_thickness=thickness, mean_resistance=resistance,
        thickness_quality="bad", resistance_quality="good", stable_state="stable", provenance={"source_type": "manual"},
    ))


def add_quality(session, owner, wafer, job, **labels):
    session.add(QualityObservation(
        owner_id=owner, wafer_id=wafer, job_id=job,
        provenance={"source_type": "manual", "source_reference": "synthetic"}, **labels,
    ))


@pytest.fixture
def workspace(client, account):
    owner, headers = account()
    sessions = client.app.state.sessions
    with owner_transaction(sessions, owner) as session:
        ids = {}
        for label, equipment, date, source in (
            ("A", "EQ-A", "2025-01-01T00:00:00", "upload"),
            ("B", "EQ-A", "2025-01-07T12:00:00", "manual"),
            ("C", "EQ-A", "2025-02-01T00:00:00", "upload"),
            ("D", "EQ-B", "2025-01-01T13:00:00", "manual"),
            ("E", None, None, "manual"),
            ("F", "EQ-B", "2025-03-01T12:00:00", "manual"),
            ("G", "EQ-B", "2025-03-01T12:00:00", "manual"),
        ):
            ids[label] = add_wafer(session, owner, label, equipment=equipment, date=date, source=source)
        a, b, c, d, e, f, g = (ids[label][0] for label in "ABCDEFG")
        add_prediction(session, owner, a, 100, 10, version="0.9.0", id_=UUID(int=1))
        add_prediction(session, owner, a, 110, 11, version="0.8.0", id_=UUID(int=3), at="2024-12-31T00:00:00+00:00")
        add_prediction(session, owner, a, 12, .004, id_=UUID(int=2), payload=warnings(
            "ELEVATED_MISSINGNESS", "ELEVATED_MISSINGNESS", "EXTREME_SENSOR_VALUES",
        ))
        add_prediction(session, owner, b, 19, .012)
        add_prediction(session, owner, c, 30, .021, version="2.0.0", payload=["MISSING_EQUIPMENT"])
        add_prediction(session, owner, e, 51, .05, version="2.0.0",
                       payload=warnings("MISSING_EQUIPMENT", "FUTURE_WARNING"))
        add_prediction(session, owner, f, 60, .06, payload={"has_warning": False, "codes": ["UNKNOWN_EQUIPMENT"]})
        add_prediction(session, owner, g, 70, .07, payload={"has_warning": True, "codes": ["UNKNOWN_EQUIPMENT", 5]})
        for label, thickness, resistance in (
            ("A", 10, .005), ("B", 20, None), ("C", None, .02), ("D", 40, .04),
            ("F", 0, float("inf")), ("G", float("nan"), -1),
        ):
            add_measurement(session, owner, *ids[label], thickness, resistance)
        add_quality(session, owner, *ids["A"], quality_thickness="bad", quality_resistance="good",
                    quality_resistivity="good", quality_overall="good", stable_state="unstable")
        add_quality(session, owner, *ids["B"], quality_thickness="good", quality_overall="bad", stable_state="stable")
        add_quality(session, owner, *ids["C"], stable_state="stable")
        add_quality(session, owner, *ids["D"], quality_overall="good")
        add_quality(session, owner, *ids["F"], quality_resistance="bad", stable_state="unstable")
    return owner, headers, ids


def get(client, route, headers, **params):
    response = client.get(route, headers=headers, params=params)
    assert response.status_code == 200, response.text
    assert response.headers["Cache-Control"] == "no-store"
    return response.json()


def assert_proportion(value, count, denominator):
    assert value == {"count": count, "denominator": denominator,
                     "proportion": pytest.approx(count / denominator) if denominator else None}


@pytest.mark.parametrize("path", (OVERVIEW, QUALITY, EQUIPMENT))
def test_requires_valid_bearer(client, path):
    for headers in ({}, {"Authorization": "Bearer invalid"}):
        response = client.get(path, headers=headers)
        assert response.status_code == 401
        assert response.headers["WWW-Authenticate"] == "Bearer"
        assert response.json()["error"]["code"] == "unauthorized"


@pytest.mark.parametrize(("path", "params", "parameter"), (
    (OVERVIEW, {"equipment": " "}, "equipment"),
    (OVERVIEW, {"equipment": "A" * 256}, "equipment"),
    (QUALITY, {"equipment": "EQ\x00A"}, "equipment"),
    (OVERVIEW, {"model_version": "1.0.0/other"}, "model_version"),
    (QUALITY, {"model_version": "a" * 33}, "model_version"),
    (QUALITY, {"ingestion_source": "historical"}, "ingestion_source"),
    (QUALITY, {"runstart_from": "2025-01-01T00:00:00Z"}, "runstart_from"),
    (QUALITY, {"runstart_from": "2025-02-30T00:00:00"}, "runstart_from"),
    (QUALITY, {"runstart_from": "2025-04-01T00:00:00", "runstart_before": "2025-01-01T00:00:00"}, "runstart_before"),
    (OVERVIEW, {"runstart_from": "2025-04-01T00:00:00", "runstart_before": "2025-04-01T00:00:00"}, "runstart_before"),
    (QUALITY, {"trend_interval": "year"}, "trend_interval"),
    (QUALITY, {"trend_limit": 61}, "trend_limit"),
    (QUALITY, {"trend_limit": 0}, "trend_limit"),
    (QUALITY, {"investigation_limit": 51}, "investigation_limit"),
    (QUALITY, {"investigation_limit": -1}, "investigation_limit"),
    (OVERVIEW, {"trend_interval": "month"}, "trend_interval"),
    (QUALITY, {"owner_id": "not-an-owner"}, "owner_id"),
    (EQUIPMENT, {"group_limit": 0}, "group_limit"),
    (EQUIPMENT, {"group_limit": 51}, "group_limit"),
    (EQUIPMENT, {"group_offset": -1}, "group_offset"),
    (EQUIPMENT, {"group_offset": 2**31}, "group_offset"),
    (EQUIPMENT, {"equipment": " "}, "equipment"),
    (EQUIPMENT, {"runstart_before": "2025-01-01T00:00:00Z"}, "runstart_before"),
    (EQUIPMENT, {"model_version": "a/b"}, "model_version"),
    (EQUIPMENT, {"ingestion_source": "historical"}, "ingestion_source"),
    (EQUIPMENT, {"owner_id": "not-an-owner"}, "owner_id"),
))
def test_filter_errors(client, account, path, params, parameter):
    _, headers = account()
    response = client.get(path, headers=headers, params=params)
    assert response.status_code == 422, response.text
    error = response.json()["error"]
    assert error["code"] == "validation_error"
    assert ["query", parameter] in [detail["location"] for detail in error["details"]]


@pytest.mark.parametrize("filtered", (False, True))
def test_empty_cohort(client, account, workspace, filtered):
    _, headers, _ = workspace
    params = {"equipment": "absent"} if filtered else {}
    if not filtered:
        _, headers = account()
    overview = get(client, OVERVIEW, headers, **params)
    quality = get(client, QUALITY, headers, **params)
    assert overview["cohort"] == quality["cohort"]
    assert quality["cohort"]["wafer_count"] == 0
    assert all(item == {"count": 0, "denominator": 0, "proportion": None} for item in quality["coverage"].values())
    assert quality["model_versions"]["versions"] == []
    for field in QUALITY_FIELDS:
        assert_proportion(quality["recorded_quality"][field]["good_among_known"], 0, 0)
    assert_proportion(quality["recorded_stability"]["known"], 0, 0)
    assert_proportion(quality["warnings"]["no_warning"], 0, 0)
    for target in (T, R):
        pair = quality["paired"][target]
        assert pair["paired_count"] == pair["mape_count"] == 0
        assert [pair[metric] for metric in ("mae", "rmse", "mape_percent", "bias")] == [None] * 4
        assert quality["investigation"][target] == {"eligible_count": 0, "omitted_count": 0, "items": []}
    assert quality["trends"]["buckets"] == []
    equipment = get(client, EQUIPMENT, headers, **params)
    assert equipment["cohort"] == quality["cohort"]
    assert equipment["groups"] == []
    assert all(value == 0 for key, value in equipment["inventory"].items() if key != "order")


def test_coverage_and_versions(client, workspace):
    _, headers, _ = workspace
    overview = get(client, OVERVIEW, headers)
    result = get(client, QUALITY, headers)
    assert overview["cohort"] == result["cohort"]
    assert result["cohort"]["wafer_count"] == 7
    assert overview["ingestion_sources"] == {"manual": 5, "upload": 2, "replay": 0, "other": 0}
    coverage = result["coverage"]
    for key, expected in {
        "selected_prediction": 6, "no_prediction": 1, "measurement_record": 6,
        "any_pair": 3, "quality_observation": 5, "known_overall_quality": 3,
        "recorded_overall_bad": 1, "known_stability": 4, "any_warning": 2,
        "thickness_measured": 3, "resistance_measured": 3, "both_measured": 2,
        "thickness_paired": 2, "resistance_paired": 2, "no_measurement_record": 1,
        "no_valid_measurement": 3, "no_quality_observation": 2,
    }.items():
        assert_proportion(coverage[key], expected, 7)
    assert overview["coverage"] == {key: coverage[key] for key in overview["coverage"]}
    assert result["model_versions"] == {
        "prediction_count": 6, "distinct_version_count": 2, "mixed_versions": True, "limit": 50,
        "omitted_version_count": 0, "omitted_prediction_count": 0,
        "versions": [{"model_version": "1.0.0", "prediction_count": 4},
                     {"model_version": "2.0.0", "prediction_count": 2}],
    }


def test_recorded_quality_stability_and_warnings(client, workspace):
    _, headers, _ = workspace
    result = get(client, QUALITY, headers)
    for field, (good, bad) in zip(QUALITY_FIELDS, ((1, 1), (1, 1), (1, 0), (2, 1)), strict=True):
        values = result["recorded_quality"][field]
        assert (values["good_count"], values["bad_count"], values["unavailable_count"]) == (good, bad, 7 - good - bad)
        assert_proportion(values["known"], good + bad, 7)
        assert_proportion(values["good_among_known"], good, good + bad)
        assert_proportion(values["bad_among_known"], bad, good + bad)
    stable = result["recorded_stability"]
    assert (stable["stable_count"], stable["unstable_count"], stable["unavailable_count"]) == (2, 2, 3)
    assert_proportion(stable["known"], 4, 7)
    assert_proportion(stable["stable_among_known"], 2, 4)
    assert_proportion(stable["unstable_among_known"], 2, 4)
    cells = {(cell["quality_overall"], cell["stable_state"]): cell["wafers"] for cell in result["quality_stability"]}
    assert len(cells) == 9
    for pair, value in cells.items():
        expected = {("good", "unstable"): 1, ("good", "unavailable"): 1, ("bad", "stable"): 1,
                    ("unavailable", "stable"): 1, ("unavailable", "unstable"): 1, ("unavailable", "unavailable"): 2}
        assert_proportion(value, expected.get(pair, 0), 7)
    summary = result["warnings"]
    assert summary["selected_prediction_count"] == 6
    assert_proportion(summary["available"], 3, 6)
    assert_proportion(summary["unavailable"], 3, 6)
    assert_proportion(summary["any_warning"], 2, 3)
    assert_proportion(summary["no_warning"], 1, 3)
    assert_proportion(summary["other_codes"], 1, 3)
    assert sum(value["count"] for value in summary["codes"].values()) == 3
    for code, count in (("ELEVATED_MISSINGNESS", 1), ("EXTREME_SENSOR_VALUES", 1),
                        ("UNKNOWN_EQUIPMENT", 0), ("MISSING_EQUIPMENT", 1)):
        assert_proportion(summary["codes"][code], count, 3)


def assert_metrics(record, count, versions, *, mae, rmse, mape, bias):
    assert (record["paired_count"], record["mape_count"], record["mape_excluded_count"]) == (count, count, 0)
    assert record["paired_model_version_count"] == versions
    assert record["mixed_versions"] is (versions > 1)
    for key, value in (("mae", mae), ("rmse", rmse), ("mape_percent", mape), ("bias", bias)):
        if value is None:
            assert record[key] is None
        else:
            assert record[key] == pytest.approx(value)


def test_paired_arithmetic_and_wafer_detail_association(client, workspace):
    _, headers, ids = workspace
    result = get(client, QUALITY, headers)
    assert result["paired"]["bias_convention"] == "predicted_minus_measured"
    # Independent hand cases: thickness errors +2 and -1, 20% and 5%.
    # Resistance errors -0.001 and +0.001, 20% and 5%.
    assert_metrics(result["paired"][T], 2, 1, mae=1.5, rmse=sqrt(2.5), mape=12.5, bias=.5)
    assert_metrics(result["paired"][R], 2, 2, mae=.001, rmse=.001, mape=12.5, bias=0)
    reference = result["investigation"][T]["items"][0]
    assert reference["wafer_id"] == str(ids["A"][0])
    assert reference["prediction_id"] == str(UUID(int=2))
    assert reference["source_wafer_id"] == "A"
    assert reference["equipment"] == "EQ-A"
    assert reference["runstart"] == "2025-01-01T00:00:00"
    assert reference["has_warning"]
    assert reference["warning_codes"] == ["ELEVATED_MISSINGNESS", "EXTREME_SENSOR_VALUES"]
    assert reference["quality_overall_available"]
    assert "synthetic_private_apc" not in str(result)
    response = client.get(f"{WAFERS}/{reference['wafer_id']}", headers=headers)
    assert response.status_code == 200, response.text
    detail = response.json()
    comparison = detail["measurement_comparisons"][0]
    assert comparison["prediction_id"] == detail["prediction_history"][0]["id"] == reference["prediction_id"]
    assert comparison["measurement_id"] == reference["measurement_id"]
    assert comparison[T]["signed_residual"] == -reference["signed_error"]
    assert detail["quality_observation"]["id"] == reference["quality_observation_id"]


def test_filters_associate_latest_before_model_version(client, workspace):
    _, headers, _ = workspace
    assert get(client, OVERVIEW, headers, model_version="0.9.0")["cohort"]["wafer_count"] == 0
    assert get(client, OVERVIEW, headers, model_version="0.8.0")["cohort"]["wafer_count"] == 0
    result = get(client, QUALITY, headers, equipment="EQ-A", model_version="2.0.0", ingestion_source="upload",
                 runstart_from="2025-02-01T00:00:00", runstart_before="2025-02-02T00:00:00")
    assert result["cohort"]["wafer_count"] == 1
    assert result["filters"]["equipment"] == "EQ-A"
    assert result["filters"]["model_version"] == "2.0.0"
    assert result["filters"]["runstart_from"] == "2025-02-01T00:00:00"
    assert not result["model_versions"]["mixed_versions"]
    assert_metrics(result["paired"][T], 0, 0, mae=None, rmse=None, mape=None, bias=None)
    assert_metrics(result["paired"][R], 1, 1, mae=.001, rmse=.001, mape=5, bias=.001)
    item = result["investigation"][R]["items"][0]
    assert item["warning_codes"] is item["has_warning"] is None
    assert item["quality_observation_id"] and not item["quality_overall_available"]
    assert get(client, OVERVIEW, headers, equipment="eq-a")["cohort"]["wafer_count"] == 0
    assert get(client, OVERVIEW, headers, ingestion_source="upload")["cohort"]["wafer_count"] == 2
    dates = get(client, QUALITY, headers, runstart_from="2025-01-01T00:00:00", runstart_before="2025-02-01T00:00:00")
    assert dates["cohort"]["wafer_count"] == 3
    assert dates["trends"]["unavailable_timestamp_count"] == 0
    assert dates["coverage"]["no_prediction"]["count"] == 1


def test_trends_distinguish_populations_and_bound_output(client, workspace):
    _, headers, _ = workspace
    result = get(client, QUALITY, headers, trend_interval="month", trend_limit=3, investigation_limit=0)
    trend = result["trends"]
    assert trend["time_basis"] == "manufacturing_runstart"
    assert (trend["unavailable_timestamp_count"], trend["eligible_bucket_count"], trend["omitted_bucket_count"]) == (1, 3, 0)
    first, second, third = trend["buckets"]
    assert [row["start"] for row in (first, second, third)] == [
        "2025-01-01T00:00:00", "2025-02-01T00:00:00", "2025-03-01T00:00:00",
    ]
    assert (first["wafer_count"], first["selected_prediction_count"]) == (3, 2)
    t = first[T]
    assert (t["predicted_count"], t["measured_count"], t["paired_metrics"]["paired_count"]) == (2, 3, 2)
    assert t["predicted_mean"] == 15.5
    assert t["measured_mean"] == pytest.approx(70 / 3)
    assert (t["paired_predicted_mean"], t["paired_measured_mean"]) == (15.5, 15)
    assert second[R]["paired_metrics"]["paired_count"] == 1
    assert third[T]["measured_mean"] is None
    assert third[T]["paired_metrics"]["rmse"] is None
    assert result["investigation"][T] == {"eligible_count": 2, "omitted_count": 2, "items": []}
    weekly = get(client, QUALITY, headers, trend_interval="week", trend_limit=2, investigation_limit=1)
    assert [row["start"] for row in weekly["trends"]["buckets"]] == ["2025-01-27T00:00:00", "2025-02-24T00:00:00"]
    assert weekly["trends"]["omitted_bucket_count"] == 2
    assert weekly["trends"]["omitted_wafer_count"] == 3
    for target in (T, R):
        assert weekly["investigation"][target]["omitted_count"] == 1
        assert len(weekly["investigation"][target]["items"]) == 1
    daily = get(client, QUALITY, headers, trend_interval="day")
    assert daily["trends"]["eligible_bucket_count"] == 4
    assert daily["trends"]["buckets"][0]["wafer_count"] == 2


def test_owner_isolation_for_entire_response(client, account, workspace):
    _, headers, _ = workspace
    before = {path: get(client, path, headers) for path in (OVERVIEW, QUALITY, EQUIPMENT)}
    other, other_headers = account()
    with owner_transaction(client.app.state.sessions, other) as session:
        wafer, job = add_wafer(session, other, "other-owner", date="2028-01-01T00:00:00")
        add_prediction(session, other, wafer, 1000, 2000, version="99", payload=warnings("UNKNOWN_EQUIPMENT"))
        add_measurement(session, other, wafer, job, 1, 1)
        add_quality(session, other, wafer, job, quality_overall="bad", stable_state="stable")
        add_wafer(session, other, "other-exclusive", equipment="foreign")
    for path in before:
        after = get(client, path, headers)
        assert after == before[path]
        assert str(wafer) not in str(after)
    assert get(client, QUALITY, other_headers)["investigation"][T]["items"][0]["wafer_id"] == str(wafer)
    assert [group["equipment"] for group in get(client, EQUIPMENT, other_headers)["groups"]] == ["EQ-A", "foreign"]


def test_numerical_extremes_and_precision(client, account):
    owner, headers = account()
    with owner_transaction(client.app.state.sessions, owner) as session:
        one, job_one = add_wafer(session, owner, "extremes", date="2025-01-01T00:00:00")
        add_prediction(session, owner, one, 1e308, 5e-324)
        add_measurement(session, owner, one, job_one, 5e-324, 1.5e-323)
        two, job_two = add_wafer(session, owner, "adjacent", equipment="EQ-B")
        add_prediction(session, owner, two, 1.0000000000000002, 1)
        add_measurement(session, owner, two, job_two, 1, 1)
    extremes = get(client, QUALITY, headers, equipment="EQ-A")
    t, r = extremes["paired"][T], extremes["paired"][R]
    assert t["paired_count"] == t["mape_count"] == 1
    assert t["mae"] == t["rmse"] == t["bias"] == 1e308
    assert t["mape_percent"] is None
    assert r["mae"] == r["rmse"] == 1e-323
    assert r["bias"] == -1e-323
    # These stored doubles are exactly one and three times the minimum subnormal.
    assert r["mape_percent"] == pytest.approx(200 / 3)
    adjacent = get(client, QUALITY, headers, equipment="EQ-B")
    assert adjacent["paired"][T]["mae"] == pytest.approx(2.220446049250313e-16, abs=0)
    assert_metrics(adjacent["paired"][R], 1, 1, mae=0, rmse=0, mape=0, bias=0)
    equipment = get(client, EQUIPMENT, headers)
    assert [group["paired"] for group in equipment["groups"]] == [extremes["paired"], adjacent["paired"]]


def test_version_and_reference_caps_with_ties(client, account):
    owner, headers = account()
    with owner_transaction(client.app.state.sessions, owner) as session:
        ids = []
        for index in range(52):
            wafer, job = add_wafer(session, owner, str(index))
            ids.append(str(wafer))
            add_prediction(session, owner, wafer, 2, 3, version=f"v{index:02}")
            add_measurement(session, owner, wafer, job, 1, 2)
    result = get(client, QUALITY, headers, investigation_limit=50)
    versions = result["model_versions"]
    assert versions["distinct_version_count"] == 52
    assert versions["omitted_version_count"] == versions["omitted_prediction_count"] == 2
    assert [row["model_version"] for row in versions["versions"]] == [f"v{i:02}" for i in range(50)]
    for target in (T, R):
        refs = result["investigation"][target]
        assert refs["eligible_count"] == 52
        assert refs["omitted_count"] == 2
        assert [item["wafer_id"] for item in refs["items"]] == sorted(ids)[:50]


def test_analytics_snapshot_is_read_only_and_consistent(client, workspace):
    owner, headers, _ = workspace
    sessions = client.app.state.sessions
    engine = sessions.kw["bind"]
    executed = []
    inserted = False

    def insert_after_summary(conn, cursor, statement, parameters, context, executemany):
        nonlocal inserted
        if not statement.startswith("SELECT") or "manufacturing_timestamp" not in statement:
            return
        assert not inserted
        assert conn.exec_driver_sql("SHOW transaction_isolation").scalar_one() == "repeatable read"
        assert conn.exec_driver_sql("SHOW transaction_read_only").scalar_one() == "on"
        with owner_transaction(sessions, owner) as concurrent:
            wafer, job = add_wafer(concurrent, owner, "concurrent", date="2026-12-01T00:00:00")
            add_prediction(concurrent, owner, wafer, 800, 900, version="snapshot-new")
            add_measurement(concurrent, owner, wafer, job, 1, 2)
        inserted = True

    def observe(conn, cursor, statement, parameters, context, executemany):
        if "FROM wafers" in statement:
            executed.append(statement)
            assert statement.startswith(("SELECT", "WITH"))
            assert "wafers.apc_inputs" not in statement

    event.listen(engine, "after_cursor_execute", insert_after_summary)
    event.listen(engine, "before_cursor_execute", observe)
    try:
        snapshot = get(client, QUALITY, headers)
    finally:
        event.remove(engine, "after_cursor_execute", insert_after_summary)
        event.remove(engine, "before_cursor_execute", observe)
    assert inserted and len(executed) == 5
    assert snapshot["cohort"]["wafer_count"] == 7
    assert snapshot["model_versions"]["prediction_count"] == 6
    assert snapshot["trends"]["eligible_bucket_count"] == 3
    assert snapshot["investigation"][T]["eligible_count"] == 2
    assert get(client, QUALITY, headers)["cohort"]["wafer_count"] == 8


def test_model_unavailability_does_not_prevent_database_reads(client, workspace, monkeypatch):
    _, headers, _ = workspace
    monkeypatch.setattr(client.app.state.runtime, "engine", None)
    assert client.get("/health/ready").status_code == 503
    assert get(client, QUALITY, headers)["paired"][T]["paired_count"] == 2
    assert get(client, OVERVIEW, headers)["cohort"]["wafer_count"] == 7
    assert get(client, EQUIPMENT, headers)["groups"][0]["paired"][T]["paired_count"] == 2


@pytest.mark.parametrize("path", (OVERVIEW, QUALITY, EQUIPMENT))
def test_database_unavailability_is_redacted(client, account, path):
    _, headers = account()
    engine = client.app.state.sessions.kw["bind"]

    def make_unavailable(conn, cursor, statement, parameters, context, executemany):
        if statement.startswith("SET TRANSACTION"):
            raise OperationalError(statement, None, RuntimeError("synthetic-private-database-error"))

    event.listen(engine, "before_cursor_execute", make_unavailable)
    try:
        response = client.get(path, headers=headers)
    finally:
        event.remove(engine, "before_cursor_execute", make_unavailable)
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "database_unavailable"
    assert "synthetic-private-database-error" not in response.text
    assert client.post(path, headers=headers).status_code == 405


def test_equipment_group_evidence(client, workspace):
    _, headers, _ = workspace
    response = get(client, EQUIPMENT, headers)
    a, b, missing = response["groups"]
    assert [(g["equipment"], g["wafer_count"]) for g in (a, b, missing)] == [("EQ-A", 3), ("EQ-B", 3), (None, 1)]
    assert response["cohort"]["wafer_count"] == 7
    assert response["inventory"] == {
        "order": "equipment_c_asc_nulls_last", "total_group_count": 3, "returned_group_count": 3,
        "omitted_group_count": 0, "returned_wafer_count": 7, "omitted_wafer_count": 0,
        "missing_equipment_wafer_count": 1,
    }
    quality = get(client, QUALITY, headers)
    for key, total in quality["coverage"].items():
        assert sum(group["coverage"][key]["count"] for group in response["groups"]) == total["count"]
    for target in (T, R):
        assert sum(group["paired"][target]["paired_count"] for group in response["groups"]) == (
            quality["paired"][target]["paired_count"]
        )
    assert "synthetic_private_apc" not in str(response)
    assert a["ingestion_sources"] == {"upload": 2, "manual": 1, "replay": 0, "other": 0}
    assert_proportion(a["coverage"]["selected_prediction"], 3, 3)
    assert_proportion(a["coverage"]["measurement_record"], 3, 3)
    for key in ("thickness_measured", "resistance_measured", "thickness_paired", "resistance_paired"):
        assert_proportion(a["coverage"][key], 2, 3)
    assert_proportion(a["coverage"]["quality_observation"], 3, 3)
    assert_proportion(a["coverage"]["known_overall_quality"], 2, 3)
    assert_proportion(a["coverage"]["known_stability"], 3, 3)
    overall = a["recorded_quality"]["quality_overall"]
    assert (overall["good_count"], overall["bad_count"], overall["unavailable_count"]) == (1, 1, 1)
    assert_proportion(overall["good_among_known"], 1, 2)
    assert (a["recorded_stability"]["stable_count"], a["recorded_stability"]["unstable_count"]) == (2, 1)
    assert_proportion(a["warnings"]["available"], 2, 3)
    assert_proportion(a["warnings"]["unavailable"], 1, 3)
    for key in ("any_warning", "no_warning"):
        assert_proportion(a["warnings"][key], 1, 2)
    for code in ("ELEVATED_MISSINGNESS", "EXTREME_SENSOR_VALUES"):
        assert_proportion(a["warnings"]["codes"][code], 1, 2)
    assert_proportion(b["coverage"]["no_prediction"], 1, 3)
    assert_proportion(b["coverage"]["measurement_record"], 3, 3)
    assert_proportion(b["coverage"]["thickness_measured"], 1, 3)
    assert_proportion(b["warnings"]["any_warning"], 0, 0)
    assert missing["unavailable_runstart_count"] == 1
    assert_proportion(missing["warnings"]["codes"]["MISSING_EQUIPMENT"], 1, 1)
    assert_proportion(missing["warnings"]["other_codes"], 1, 1)
    assert_proportion(missing["recorded_quality"]["quality_overall"]["good_among_known"], 0, 0)
    assert_metrics(missing["paired"][T], 0, 0, mae=None, rmse=None, mape=None, bias=None)
    # +2, -1 against 10, 20. Resistance errors are -.001, +.001 against .005, .02.
    assert_metrics(a["paired"][T], 2, 1, mae=1.5, rmse=sqrt(2.5), mape=12.5, bias=.5)
    assert_metrics(a["paired"][R], 2, 2, mae=.001, rmse=.001, mape=12.5, bias=0)


@pytest.mark.parametrize(("filters", "count"), (
    ({"equipment": "EQ-A"}, 3),
    ({"equipment": "EQ-B"}, 3),
    ({"equipment": "EQ-A", "model_version": "0.9.0"}, 0),
    ({"equipment": "EQ-A", "model_version": "0.8.0"}, 0),
    ({"equipment": "EQ-A", "model_version": "2.0.0", "ingestion_source": "upload",
      "runstart_from": "2025-02-01T00:00:00", "runstart_before": "2025-03-01T00:00:00"}, 1),
    ({"equipment": "EQ-A", "runstart_before": "2025-02-01T00:00:00"}, 2),
    ({"equipment": "EQ-A", "ingestion_source": "manual"}, 1),
    ({"runstart_from": "2025-01-01T00:00:00", "runstart_before": "2025-02-01T00:00:00"}, 3),
))
def test_equipment_filters_and_drill_down(client, workspace, filters, count):
    _, headers, _ = workspace
    response = get(client, EQUIPMENT, headers, **filters)
    assert response["cohort"]["wafer_count"] == count
    assert response["inventory"]["returned_wafer_count"] == count
    assert response["filters"] == {**dict.fromkeys(
        ("equipment", "model_version", "runstart_from", "runstart_before", "ingestion_source")
    ), "group_limit": 50, "group_offset": 0, **filters}
    if "runstart_from" in filters or "runstart_before" in filters:
        assert response["inventory"]["missing_equipment_wafer_count"] == 0
    for group in response["groups"]:
        detail_filters = {**filters, "equipment": group["equipment"]}
        quality = get(client, response["drill_down"]["quality_path"], headers, **detail_filters)
        overview = get(client, OVERVIEW, headers, **detail_filters)
        assert group["wafer_count"] == quality["cohort"]["wafer_count"]
        assert group["ingestion_sources"] == overview["ingestion_sources"]
        assert group["unavailable_runstart_count"] == quality["trends"]["unavailable_timestamp_count"]
        for key in ("coverage", "recorded_quality", "recorded_stability", "paired", "warnings"):
            assert group[key] == quality[key]
        for target in (T, R):
            investigation = quality["investigation"][target]
            assert investigation["eligible_count"] == group["paired"][target]["paired_count"]
            for item in investigation["items"]:
                reply = client.get(response["drill_down"]["wafers_path"] + "/" + item["wafer_id"], headers=headers)
                assert reply.status_code == 200, reply.text
                detail = reply.json()
                assert detail["equipment"] == group["equipment"]
                assert detail["prediction_history"][0]["id"] == item["prediction_id"]


def test_equipment_page_and_exact_identity(client, account):
    owner, headers = account()
    with owner_transaction(client.app.state.sessions, owner) as session:
        for index, identifier in enumerate(["EQ", "eq", "", None, None, *(f"unit-{i:02}" for i in range(49))]):
            add_wafer(session, owner, f"equipment-{index}", equipment=identifier)
    first = get(client, EQUIPMENT, headers)
    second = get(client, EQUIPMENT, headers, group_offset=50)
    beyond = get(client, EQUIPMENT, headers, group_offset=53)
    assert [g["equipment"] for g in first["groups"] + second["groups"]] == [
        "", "EQ", "eq", *(f"unit-{i:02}" for i in range(49)), None,
    ]
    assert get(client, EQUIPMENT, headers, equipment="eq")["groups"] == [first["groups"][2]]
    assert get(client, EQUIPMENT, headers, equipment="EQ")["groups"] == [first["groups"][1]]
    assert first == get(client, EQUIPMENT, headers)
    for result, (groups, wafers) in zip((first, second, beyond), ((50, 50), (3, 4), (0, 0)), strict=True):
        inventory = result["inventory"]
        assert len(result["groups"]) == inventory["returned_group_count"] == groups
        assert sum(g["wafer_count"] for g in result["groups"]) == inventory["returned_wafer_count"] == wafers
        assert inventory["total_group_count"] == groups + inventory["omitted_group_count"] == 53
        assert result["cohort"]["wafer_count"] == wafers + inventory["omitted_wafer_count"] == 54
        assert inventory["missing_equipment_wafer_count"] == 2
    assert get(client, EQUIPMENT, headers, group_limit=1, group_offset=52)["groups"] == [second["groups"][-1]]


def test_equipment_one_read_only_snapshot(client, workspace):
    _, headers, _ = workspace
    engine = client.app.state.sessions.kw["bind"]
    statements = []

    def observe(conn, cursor, statement, parameters, context, executemany):
        if "FROM wafers" in statement:
            statements.append(statement)
            assert statement.startswith("WITH equipment_cohort AS")
            assert "wafers.apc_inputs" not in statement
            assert conn.exec_driver_sql("SHOW transaction_isolation").scalar_one() == "repeatable read"
            assert conn.exec_driver_sql("SHOW transaction_read_only").scalar_one() == "on"

    event.listen(engine, "after_cursor_execute", observe)
    try:
        assert len(get(client, EQUIPMENT, headers)["groups"]) == 3
    finally:
        event.remove(engine, "after_cursor_execute", observe)
    assert len(statements) == 1
