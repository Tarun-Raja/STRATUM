"""Shared PostgreSQL fixtures restricted to the dedicated local test database."""

from secrets import token_urlsafe
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from alembic import command
from alembic.config import Config
from sqlalchemy import delete, inspect, select, text
from sqlalchemy.orm import sessionmaker

from backend.app.config import ROOT, TEST_ENV, Settings, database_settings, environment
from backend.app.main import create_app
from backend.app.db import make_engine, owner_transaction
from backend.app.models import Base, IngestionJob, Measurement, Prediction, QualityObservation, User, Wafer


@pytest.fixture(scope="session")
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
            assert connection.scalar(text(
                "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = current_database()"
            )) == "stratum_test_app"
            connection.execute(text("SELECT pg_advisory_lock(47142001)"))
            connection.commit()
            try:
                config = Config(str(ROOT / "backend" / "alembic.ini"))
                config.attributes["connection"] = connection
                if inspect(connection).has_table("users"):
                    assert connection.execute(select(User.id).limit(1)).first() is None, (
                        "Migration cycle requires an empty stratum_test users table"
                    )
                command.upgrade(config, "head")
                connection.commit()
                command.downgrade(config, "base")
                tables = set(Base.metadata.tables)
                assert tables.isdisjoint(inspect(connection).get_table_names())
                connection.commit()
                command.upgrade(config, "0001_backend")
                connection.commit()
                # Exercise the additive upgrade with an existing single-wafer record.
                owner, job, wafer, prediction = (uuid4() for _ in range(4))
                params = {"owner": owner, "job": job, "wafer": wafer, "prediction": prediction}
                connection.execute(text("SELECT set_config('stratum.owner_id', CAST(:owner AS text), true)"), params)
                connection.execute(text(
                    "INSERT INTO users (id, email, password_hash) "
                    "VALUES (:owner, 'synthetic-migration@example.com', 'unused')"
                ), params)
                connection.execute(text(
                    "INSERT INTO ingestion_jobs (id, owner_id, source_type, idempotency_key, payload_sha256) "
                    "VALUES (:job, :owner, 'manual', 'synthetic-migration', repeat('a', 64))"
                ), params)
                connection.execute(text(
                    "INSERT INTO wafers (id, owner_id, job_id, source_record_key, equipment, apc_inputs) "
                    "VALUES (:wafer, :owner, :job, 'manual:synthetic-migration', 'synthetic-equipment', '{\"sensor\": 1}')"
                ), params)
                connection.execute(text(
                    "INSERT INTO predictions (id, owner_id, wafer_id, model_version, mean_thickness, mean_resistance) "
                    "VALUES (:prediction, :owner, :wafer, '1.0.0', 1, 2)"
                ), params)
                command.upgrade(config, "0002_batch_metadata")
                connection.execute(text(
                    "INSERT INTO measurements (id, owner_id, wafer_id, job_id, mean_thickness, provenance) "
                    "VALUES (:measurement, :owner, :wafer, :job, 3, '{}')"
                ), {**params, "measurement": uuid4()})
                command.upgrade(config, "head")
                assert connection.execute(text(
                    "SELECT w.source_record_key, m.mean_thickness, m.provenance FROM wafers w "
                    "JOIN measurements m ON w.id = m.wafer_id WHERE w.id = :wafer"
                ), params).one() == ("manual:synthetic-migration", 3, {})
                assert connection.scalar(text("SELECT count(*) FROM quality_observations")) == 0
                assert connection.execute(text(
                    "SELECT w.job_id, w.owner_id, w.equipment, w.apc_inputs, w.batchstart, w.batchend, w.slot, "
                    "p.mean_thickness, p.mean_resistance FROM wafers w JOIN predictions p ON p.wafer_id = w.id "
                    "WHERE w.id = :wafer AND p.id = :prediction"
                ), params).one() == (job, owner, "synthetic-equipment", {"sensor": 1}, None, None, None, 1, 2)
                connection.execute(text("DELETE FROM measurements WHERE wafer_id = :wafer"), params)
                for table, identifier in (("predictions", "prediction"), ("wafers", "wafer"),
                                          ("ingestion_jobs", "job"), ("users", "owner")):
                    connection.execute(text(f"DELETE FROM {table} WHERE id = :{identifier}"), params)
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
            if session.scalar(select(QualityObservation.id).limit(1)) is not None:
                # The isolated schema owner creates and drops this cleanup policy in
                # one transaction. Other sessions never see a DELETE policy.
                session.execute(text("CREATE POLICY test_cleanup ON quality_observations FOR DELETE "
                                     "USING (owner_id = current_setting('stratum.owner_id')::uuid)"))
                session.execute(delete(QualityObservation).where(QualityObservation.owner_id == user_id))
                session.execute(text("DROP POLICY test_cleanup ON quality_observations"))
            for model in (Prediction, Measurement, Wafer, IngestionJob):
                session.execute(delete(model).where(model.owner_id == user_id))
            session.execute(delete(User).where(User.id == user_id))


@pytest.fixture(scope="module")
def client(postgres):
    database, _ = postgres
    with TestClient(create_app(Settings(database=database, jwt_secret=token_urlsafe(48)))) as client:
        yield client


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
