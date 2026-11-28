"""Run schema migrations with the same connection configuration as the API."""

from alembic import context

from backend.app.config import PRODUCTION_ENV, database_settings, environment
from backend.app.db import make_engine
from backend.app.models import Base


def run_migrations() -> None:
    supplied = context.config.attributes.get("connection")
    if context.is_offline_mode():
        context.configure(dialect_name="postgresql", target_metadata=Base.metadata)
        with context.begin_transaction():
            context.run_migrations()
        return
    if supplied is not None:
        migrate(supplied)
        return
    engine = make_engine(database_settings(environment(PRODUCTION_ENV)))
    try:
        with engine.connect() as connection:
            migrate(connection)
    finally:
        engine.dispose()


def migrate(connection) -> None:
    context.configure(connection=connection, target_metadata=Base.metadata)
    with context.begin_transaction():
        context.run_migrations()


run_migrations()
