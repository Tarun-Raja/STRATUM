"""Synthetic integration tests against the provisioned stratum_test database."""

from datetime import datetime, timedelta, timezone
from secrets import token_urlsafe
from uuid import UUID, uuid4

import jwt
import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import delete, inspect, select, text, update
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.orm import sessionmaker

from backend.app.auth import AUDIENCE, ISSUER
from backend.app.config import ROOT, TEST_ENV, Settings, database_settings, environment
from backend.app.db import SCHEMA_REVISION, make_engine, owner_transaction
from backend.app.ingestion import IdempotencyConflict, get_or_create_job, source_record_key
from backend.app.main import create_app
from backend.app.models import Base, IngestionJob, Measurement, Prediction, User, Wafer


@pytest.fixture(scope="module")
def postgres():
    values = environment(TEST_ENV)
    if not values.get("STRATUM_TEST_DATABASE_URL"):
        pytest.skip("Configure the dedicated test connection in .env.test")
    database = database_settings(values, "STRATUM_TEST_")
    url = database.url
    if (
        url.database != "stratum_test" or url.username != "stratum_test_app"
        or url.host != "127.0.0.1" or url.port != 5432 or url.query
    ):
        pytest.fail("PostgreSQL integration tests require the dedicated local test database")
    engine = make_engine(database)
    try:
        with engine.connect() as connection:
            identity = connection.execute(text(
                "SELECT current_database(), session_user, current_user, rolsuper, rolbypassrls "
                "FROM pg_roles WHERE rolname = current_user"
            )).one()
            assert identity == ("stratum_test", "stratum_test_app", "stratum_test_app", False, False)
            connection.execute(text("SELECT pg_advisory_lock(47142001)"))
            connection.commit()
            try:
                config = Config(str(ROOT / "backend" / "alembic.ini"))
                config.attributes["connection"] = connection
                command.upgrade(config, "head")
                assert connection.execute(select(User.id).limit(1)).first() is None, (
                    "Migration cycle requires an empty stratum_test users table"
                )
                connection.commit()
                command.downgrade(config, "base")
                tables = set(Base.metadata.tables)
                assert tables.isdisjoint(inspect(connection).get_table_names())
                connection.commit()
                command.upgrade(config, "head")
                command.check(config)
                connection.commit()
                yield database, engine
            finally:
                connection.rollback()
                connection.execute(text("SELECT pg_advisory_unlock(47142001)"))
                connection.commit()
    finally:
        engine.dispose()


@pytest.fixture
def users(postgres):
    _, engine = postgres
    sessions = sessionmaker(engine)
    ids = []
    yield ids
    for user_id in ids:
        with owner_transaction(sessions, user_id) as session:
            for model in (Prediction, Measurement, Wafer, IngestionJob):
                session.execute(delete(model).where(model.owner_id == user_id))
            session.execute(delete(User).where(User.id == user_id))


def test_migration_roundtrip(postgres):
    _, engine = postgres
    with engine.connect() as connection:
        assert set(Base.metadata.tables).issubset(inspect(connection).get_table_names())
        assert connection.scalar(text("SELECT version_num FROM alembic_version")) == SCHEMA_REVISION
        policies = connection.execute(text(
            "SELECT relname, relrowsecurity, relforcerowsecurity "
            "FROM pg_class WHERE relnamespace = 'public'::regnamespace "
            "AND relname IN ('ingestion_jobs', 'wafers', 'predictions', 'measurements')"
        )).all()
        assert sorted(policies) == [
            (name, True, True) for name in ("ingestion_jobs", "measurements", "predictions", "wafers")
        ]


def test_auth_and_full_readiness(postgres, users):
    database, engine = postgres
    secret = token_urlsafe(48)
    settings = Settings(database=database, jwt_secret=secret)
    credentials = {"email": f"Synthetic-{uuid4()}@example.com", "password": token_urlsafe(18)}
    with TestClient(create_app(settings)) as client:
        assert client.get("/health/live").status_code == 200
        ready = client.get("/health/ready")
        assert ready.status_code == 200
        assert ready.json() == {"status": "ready", "database": True, "model": True}
        assert client.get("/docs").status_code == 200
        schema = client.get("/openapi.json")
        assert schema.status_code == 200
        assert "/api/v1/auth/login" in schema.json()["paths"]
        response = client.post("/api/v1/auth/register", json=credentials)
        assert response.status_code == 201
        user_id = UUID(response.json()["id"])
        users.append(user_id)
        assert client.post("/api/v1/auth/register", json={
            **credentials, "email": credentials["email"].upper(),
        }).status_code == 409
        wrong = client.post("/api/v1/auth/login", json={**credentials, "password": "incorrect"})
        assert wrong.status_code == 401
        assert wrong.json()["error"]["message"] == "Invalid credentials"

        with engine.connect() as connection:
            password_hash = connection.scalar(select(User.password_hash).where(User.id == user_id))
            assert password_hash.startswith("$argon2id$")

        login = client.post("/api/v1/auth/login", json=credentials)
        assert login.status_code == 200
        assert login.headers["Cache-Control"] == "no-store"
        assert login.json()["token_type"] == "bearer"
        assert login.json()["expires_in"] == 900
        headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
        profile = client.get("/api/v1/auth/me", headers=headers)
        assert profile.status_code == 200
        assert profile.json()["id"] == str(user_id)
        assert profile.json()["email"] == credentials["email"].casefold()
        assert "password_hash" not in profile.json()

        now = datetime.now(timezone.utc)
        expired = jwt.encode(
            {"sub": str(user_id), "iss": ISSUER, "aud": AUDIENCE,
             "iat": now - timedelta(minutes=10), "exp": now - timedelta(minutes=1)},
            secret, algorithm="HS256",
        )
        assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {expired}"}).status_code == 401
        with engine.begin() as connection:
            connection.execute(update(User).where(User.id == user_id).values(active=False))
        assert client.get("/api/v1/auth/me", headers=headers).status_code == 401


def test_owner_isolation_and_job_idempotency(postgres, users):
    _, engine = postgres
    sessions = sessionmaker(engine)
    owner_a, owner_b = uuid4(), uuid4()
    with sessions.begin() as session:
        session.add_all([
            User(id=owner, email=f"{owner}@example.com", password_hash="synthetic-unused")
            for owner in (owner_a, owner_b)
        ])
    users.extend((owner_a, owner_b))
    job_input = {"source_type": "manual", "idempotency_key": "same-key", "payload_sha256": "a" * 64}
    wafer_key = source_record_key(namespace="synthetic", wafer_id="same-wafer")
    with owner_transaction(sessions, owner_a) as session:
        job, created = get_or_create_job(session, owner_id=owner_a, **job_input)
        assert created
        job_a = job.id
        wafer = Wafer(owner_id=owner_a, job_id=job_a, source_record_key=wafer_key, apc_inputs={})
        session.add(wafer)
        session.flush()
        wafer_a = wafer.id
        session.add_all([
            Prediction(owner_id=owner_a, wafer_id=wafer_a, model_version="1.0.0",
                       mean_thickness=1.0, mean_resistance=1.0),
            Measurement(owner_id=owner_a, wafer_id=wafer_a, job_id=job_a, provenance={"synthetic": True}),
        ])

    # Hold the physical connection so the checks exercise transaction cleanup on reuse.
    with engine.connect() as connection:
        reused_sessions = sessionmaker(connection)
        for rollback in (False, True):
            with owner_transaction(reused_sessions, owner_a) as session:
                assert session.get(Wafer, wafer_a) is not None
                if rollback:
                    session.rollback()
            with reused_sessions() as session:
                for model in (IngestionJob, Wafer, Prediction, Measurement):
                    assert session.scalars(select(model)).first() is None

    with owner_transaction(sessions, owner_a) as session:
        original, created = get_or_create_job(session, owner_id=owner_a, **job_input)
        assert not created and original.id == job_a
        with pytest.raises(IdempotencyConflict):
            get_or_create_job(session, owner_id=owner_a, **{**job_input, "payload_sha256": "b" * 64})
        with pytest.raises(IntegrityError) as duplicate_prediction, session.begin_nested():
            session.add(Prediction(owner_id=owner_a, wafer_id=wafer_a, model_version="1.0.0",
                                   mean_thickness=1.0, mean_resistance=1.0))
            session.flush()
        assert duplicate_prediction.value.orig.diag.constraint_name == "uq_predictions_wafer_version"

    with owner_transaction(sessions, owner_b) as session:
        for model in (IngestionJob, Wafer, Prediction, Measurement):
            assert session.scalars(select(model)).first() is None
        job, created = get_or_create_job(session, owner_id=owner_b, **job_input)
        assert created and job.id != job_a
        job_b = job.id
        with pytest.raises(IntegrityError) as foreign_job, session.begin_nested():
            session.add(Wafer(owner_id=owner_b, job_id=job_a, source_record_key=wafer_key, apc_inputs={}))
            session.flush()
        assert foreign_job.value.orig.diag.constraint_name == "fk_wafers_job_owner"
        with pytest.raises(IntegrityError) as foreign_wafer, session.begin_nested():
            # Use an unused version so the foreign key is the only failing constraint.
            session.add(Prediction(owner_id=owner_b, wafer_id=wafer_a, model_version="synthetic-fk-check",
                                   mean_thickness=1.0, mean_resistance=1.0))
            session.flush()
        assert foreign_wafer.value.orig.diag.constraint_name == "fk_predictions_wafer_owner"
        with pytest.raises(DBAPIError) as policy_violation, session.begin_nested():
            session.add(Wafer(owner_id=owner_a, job_id=job_a, source_record_key="synthetic", apc_inputs={}))
            session.flush()
        assert policy_violation.value.orig.sqlstate == "42501"
        session.add(Wafer(owner_id=owner_b, job_id=job_b, source_record_key=wafer_key, apc_inputs={}))
