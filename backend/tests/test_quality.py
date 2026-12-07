"""Synthetic software cases except the explicitly identified genuine AlCu round trip."""

import io
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import UUID

import pytest
from sqlalchemy import delete, event, func, select, text, update
from sqlalchemy.exc import IntegrityError, ProgrammingError

from backend.app.db import owner_transaction
from backend.app.ingestion import source_record_key, upload_digest
from backend.app.measurements import HISTORICAL_REFERENCE
from backend.app.models import IngestionJob, QualityObservation, Wafer
from backend.tests.test_measurements import assert_error, seed_wafer
from scripts import extract_quality as extractor
from scripts.extract_csv import subset
from scripts.extract_measurement import extract_measurement

MANUAL = {"source_type": "manual", "source_reference": "synthetic-log"}
PARTIAL = {"stable_state": "unstable", "provenance": MANUAL}
HISTORICAL_ID = "V612558718"


@pytest.fixture
def target(client, account):
    owner, headers = account()
    wafer, job = seed_wafer(client, owner)
    return owner, headers, wafer, job


def path(wafer):
    return f"/api/v1/wafers/{wafer}/quality-observation"


def quality_counts(client, owner):
    with owner_transaction(client.app.state.sessions, owner) as session:
        return tuple(session.scalar(select(func.count()).select_from(model).where(model.owner_id == owner))
                     for model in (IngestionJob, QualityObservation))


def test_partial_and_immutable_retries(client, target):
    owner, headers, wafer, _ = target
    created = client.post(path(wafer), headers=headers, json=PARTIAL)
    assert created.status_code == 201
    saved = created.json()
    assert saved["stable_state"] == "unstable" and saved["wafer_id"] == str(wafer)
    for label in ("quality_thickness", "quality_resistance", "quality_resistivity", "quality_overall"):
        assert saved[label] is None
    replay = client.post(path(wafer), headers=headers, json={**PARTIAL, "quality_overall": None})
    assert replay.status_code == 200 and replay.content == created.content
    changed = {**PARTIAL, "quality_thickness": "good"}
    assert_error(client.post(path(wafer), headers=headers, json=changed), 409, "idempotency_conflict")
    for body in (PARTIAL, changed):
        assert_error(client.post(path(wafer), headers={**headers, "Idempotency-Key": "new"}, json=body),
                     409, "quality_conflict")
    assert quality_counts(client, owner) == (2, 1)


@pytest.mark.parametrize("body", [
    {}, {"provenance": MANUAL}, {"stable_state": None, "provenance": MANUAL},
    {**PARTIAL, "quality_resistivity": 0}, {**PARTIAL, "quality_overall": False},
    {**PARTIAL, "quality_resistance": "Good"}, {**PARTIAL, "quality_thickness": ""},
    {**PARTIAL, "stable_state": "0"}, {**PARTIAL, "stable_state": True},
    {**PARTIAL, "owner_id": "synthetic"}, {"quality_thickness": "good"},
    {**PARTIAL, "provenance": {}}, {**PARTIAL, "provenance": {**MANUAL, "file": "x"}},
    {**PARTIAL, "provenance": {**MANUAL, "source_reference": "path/log"}},
    {**PARTIAL, "provenance": {**MANUAL, "measured_at": "2025-01-01"}},
    {**PARTIAL, "provenance": {**MANUAL, "source_reference": HISTORICAL_REFERENCE}},
    {**PARTIAL, "provenance": {"source_type": "infineon_alcu", "source_reference": HISTORICAL_REFERENCE}},
    {**PARTIAL, "provenance": {"source_type": "infineon_alcu", "source_reference": HISTORICAL_REFERENCE,
                                "source_wafer_id": HISTORICAL_ID, "measured_at": "2025-01-01T00:00:00Z"}},
    {**PARTIAL, "provenance": {"source_type": "infineon_alcu", "source_reference": "wrong",
                                "source_wafer_id": HISTORICAL_ID}},
])
def test_validation(client, target, body):
    owner, headers, wafer, _ = target
    assert_error(client.post(path(wafer), headers=headers, json=body), 422, "validation_error")
    assert quality_counts(client, owner) == (1, 0)


@pytest.mark.parametrize("raw", [
    '{"stable_state":"stable","stable_state":"unstable","provenance":{"source_type":"manual","source_reference":"x"}}',
    '{"quality_overall":"good","provenance":{"source_type":"manual","source_reference":"x","source_reference":"y"}}',
])
def test_duplicate_json(client, target, raw):
    _, headers, wafer, _ = target
    response = client.post(path(wafer), headers={**headers, "Content-Type": "application/json"}, content=raw)
    assert_error(response, 422, "validation_error")


def test_jwt_rls_owner_links_and_immutability(client, target, account):
    owner, headers, wafer, job = target
    stranger, other = account()
    other_wafer, other_job = seed_wafer(client, stranger)
    for auth, status, code in [({}, 401, "unauthorized"), (other, 404, "not_found")]:
        response = client.post(path(wafer), headers=auth, json=PARTIAL)
        assert_error(response, status, code)
        assert client.get(f"/api/v1/wafers/{wafer}", headers=auth).status_code == status
    sessions = client.app.state.sessions
    with owner_transaction(sessions, stranger) as session:
        for foreign_wafer, foreign_job, constraint in ((wafer, other_job, "fk_quality_wafer_owner"),
                                                       (other_wafer, job, "fk_quality_job_owner")):
            with pytest.raises(IntegrityError) as error, session.begin_nested():
                session.add(QualityObservation(owner_id=stranger, wafer_id=foreign_wafer, job_id=foreign_job,
                                               **PARTIAL))
                session.flush()
            assert error.value.orig.diag.constraint_name == constraint
        with pytest.raises(ProgrammingError) as denied, session.begin_nested():
            session.add(QualityObservation(owner_id=owner, wafer_id=wafer, job_id=job, **PARTIAL))
            session.flush()
        assert denied.value.orig.sqlstate == "42501"
    response = client.post(path(wafer), headers=headers, json=PARTIAL)
    assert response.status_code == 201
    observation_id = UUID(response.json()["id"])
    for actor in (owner, stranger):
        with owner_transaction(sessions, actor) as session:
            assert (session.get(QualityObservation, observation_id) is not None) == (actor == owner)
            assert session.execute(update(QualityObservation).where(QualityObservation.id == observation_id)
                                   .values(stable_state="stable")).rowcount == 0
            assert session.execute(delete(QualityObservation).where(QualityObservation.id == observation_id)).rowcount == 0
    with sessions() as session:
        assert session.get(QualityObservation, observation_id) is None
        assert session.execute(text(
            "SELECT relrowsecurity, relforcerowsecurity, has_table_privilege(current_user, oid, 'TRUNCATE') "
            "FROM pg_class WHERE oid = 'quality_observations'::regclass"
        )).one() == (True, True, False)


@pytest.mark.parametrize("values,constraint", [
    ({}, "ck_quality_observed"), ({"quality_overall": "0"}, "ck_quality_overall"),
    ({"quality_thickness": "unknown"}, "ck_quality_thickness"),
    ({"quality_resistance": "Good"}, "ck_quality_resistance"),
    ({"quality_resistivity": ""}, "ck_quality_resistivity"), ({"stable_state": "bad"}, "ck_quality_stable_state"),
])
def test_database_rejects_invalid_observations(client, target, values, constraint):
    owner, _, wafer, job = target
    with owner_transaction(client.app.state.sessions, owner) as session:
        with pytest.raises(IntegrityError) as error, session.begin_nested():
            session.add(QualityObservation(wafer_id=wafer, job_id=job, owner_id=owner, provenance=MANUAL, **values))
            session.flush()
        assert error.value.orig.diag.constraint_name == constraint


def test_invalid_source_and_atomic_fault(client, target):
    owner, headers, wafer, _ = target
    mismatch = {**MANUAL, "source_wafer_id": "another-wafer"}
    assert_error(client.post(path(wafer), headers=headers, json={**PARTIAL, "provenance": mismatch}),
                 422, "quality_source_mismatch")

    def fail_after_insert(*_):
        raise RuntimeError("synthetic failure after insert")

    event.listen(QualityObservation, "after_insert", fail_after_insert)
    try:
        assert_error(client.post(path(wafer), headers=headers, json=PARTIAL), 500, "internal_error")
    finally:
        event.remove(QualityObservation, "after_insert", fail_after_insert)
    assert quality_counts(client, owner) == (1, 0)
    assert client.post(path(wafer), headers=headers, json=PARTIAL).status_code == 201


@pytest.mark.parametrize("same_key", [True, False])
def test_racing_requests(client, target, same_key):
    owner, headers, wafer, _ = target
    barrier = Barrier(2)

    def submit(index):
        barrier.wait(timeout=10)
        key = "same" if same_key else str(index)
        return client.post(path(wafer), headers={**headers, "Idempotency-Key": key}, json=PARTIAL)

    with ThreadPoolExecutor(max_workers=2) as pool:
        replies = list(pool.map(submit, range(2)))
    assert sorted(r.status_code for r in replies) == ([200, 201] if same_key else [201, 409])
    if same_key:
        assert replies[0].content == replies[1].content
    assert quality_counts(client, owner) == (2, 1)


def test_genuine_historical_observation_with_existing_measurement(client, account, monkeypatch):
    owner, headers = account()
    uploaded = client.post("/api/v1/ingestion", params={"format": "historical"}, headers=headers,
                           files={"file": ("historical.csv", subset(20, historical=True), "text/csv")})
    assert uploaded.status_code == 201
    page = client.get("/api/v1/wafers", params={"job_id": uploaded.json()["job_id"]}, headers=headers).json()
    wafer, = [w["id"] for w in page["items"] if w["source_wafer_id"] == HISTORICAL_ID]
    detail = f"/api/v1/wafers/{wafer}"
    measured = extract_measurement(HISTORICAL_ID).model_dump(mode="json")
    response = client.post(detail + "/measurement", headers={**headers, "Idempotency-Key": "measure"}, json=measured)
    assert response.status_code == 201
    before = client.get(detail, headers=headers).json()
    assert before["quality_observation"] is None and len(before["measurements"]) == 1
    body = extractor.extract_quality(HISTORICAL_ID).model_dump(mode="json")
    assert set(body).isdisjoint(before["inputs"])
    monkeypatch.setattr(client.app.state.runtime, "engine", None)
    observation = client.post(path(wafer), headers={**headers, "Idempotency-Key": "quality"}, json=body)
    assert observation.status_code == 201, observation.text
    saved = observation.json()
    assert {k: saved[k] for k in body} == body
    after = client.get(detail, headers=headers)
    assert after.status_code == 200 and after.json() == {**before, "quality_observation": saved}
    assert_error(client.post(detail + "/measurement", headers={**headers, "Idempotency-Key": "replace"},
                             json=measured), 409, "measurement_conflict")
    assert quality_counts(client, owner) == (3, 1)


@pytest.mark.parametrize("namespace,source_id,source_format", [
    ("demo", HISTORICAL_ID, "historical"), ("infineon-alcu", HISTORICAL_ID, "prediction"),
    ("infineon-alcu", "demo-wafer", "historical"), ("infineon-alcu", "V612515011", "historical"),
])
def test_historical_provenance_rejects_demonstration_or_mismatch(client, target, namespace, source_id, source_format):
    owner, headers, wafer_id, job_id = target
    with owner_transaction(client.app.state.sessions, owner) as session:
        wafer = session.get(Wafer, wafer_id)
        wafer.source_record_key = source_record_key(namespace=namespace, wafer_id=source_id)
        wafer.source_wafer_id = source_id
        job = session.get(IngestionJob, job_id)
        job.source_type = "upload"
        job.source_sha256 = "a" * 64
        job.payload_sha256 = upload_digest(source_format, namespace, job.source_sha256)
    provenance = {"source_type": "infineon_alcu", "source_reference": HISTORICAL_REFERENCE,
                  "source_wafer_id": source_id if source_id == "demo-wafer" else HISTORICAL_ID}
    assert client.post(path(wafer_id), headers=headers, json={**PARTIAL, "provenance": provenance}).status_code == 422
    assert quality_counts(client, owner) == (1, 0)


HEADER = "apc_spc_AlCu_inputs_outputs\nwafer_id;quality_thickness;quality_resistance;quality_resistivity;quality_overall;stable_state\n"
SYNTHETIC = "V000000000"


def test_source_mapping_preserves_conflicts_and_missing_components():
    # Deliberately inconsistent synthetic source tests verbatim preservation.
    stream = io.StringIO(HEADER + SYNTHETIC + ";bad;;good;0;1")
    result = extractor.read_observation(stream, SYNTHETIC)
    assert (result.quality_thickness, result.quality_resistance, result.quality_resistivity,
            result.quality_overall, result.stable_state) == ("bad", None, "good", "good", "stable")
    result = extractor.read_observation(io.StringIO(HEADER + SYNTHETIC + ";good;;;1;0"), SYNTHETIC)
    assert (result.quality_overall, result.stable_state) == ("bad", "unstable")
    result = extractor.read_observation(io.StringIO(HEADER + SYNTHETIC + ";bad;;;;"), SYNTHETIC)
    assert result.quality_overall is None and result.stable_state is None


@pytest.mark.parametrize("content", [
    HEADER + "v000000000;good;;;;", HEADER + (SYNTHETIC + ";good;;;;\n") * 2,
    HEADER + SYNTHETIC + ";good", HEADER + SYNTHETIC + ";Good;;;;", HEADER + SYNTHETIC + ";;;;2;",
    HEADER + SYNTHETIC + ";;;;;false", HEADER + SYNTHETIC + ";;;;;", HEADER.replace("wafer_id", "stable_state"),
    HEADER.replace("apc_spc_AlCu_inputs_outputs", "wrong"),
])
def test_extractor_rejects_ambiguous_or_invalid_source(content):
    with pytest.raises(ValueError):
        extractor.read_observation(io.StringIO(content), SYNTHETIC)


def test_extractor_rejects_changed_dataset(tmp_path, monkeypatch):
    altered = tmp_path / "synthetic.csv"
    altered.write_text(HEADER + SYNTHETIC + ";good;;;;")
    monkeypatch.setattr(extractor, "SOURCE", altered)
    with pytest.raises(ValueError, match="differs"):
        extractor.extract_quality(SYNTHETIC)
