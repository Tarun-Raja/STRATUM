"""Shared PostgreSQL fixtures restricted to the dedicated local test database."""

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import delete, inspect, select, text
from sqlalchemy.orm import sessionmaker

from backend.app.config import ROOT, TEST_ENV, database_settings, environment
from backend.app.db import make_engine, owner_transaction
from backend.app.models import Base, IngestionJob, Measurement, Prediction, User, Wafer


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
