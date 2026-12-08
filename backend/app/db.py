"""PostgreSQL connection and transaction scopes."""

from collections.abc import Iterator
from contextlib import contextmanager
from uuid import UUID

from fastapi import Request
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session, sessionmaker

from .config import DatabaseSettings

SCHEMA_REVISION = "0003_quality_observations"


def make_engine(settings: DatabaseSettings):
    return create_engine(
        settings.url,
        pool_pre_ping=True,
        hide_parameters=True,
        pool_timeout=3,
        connect_args={"connect_timeout": 3},
    )


def get_session(request: Request) -> Iterator[Session]:
    with request.app.state.sessions() as session:
        yield session


@contextmanager
def owner_transaction(
    sessions: sessionmaker[Session], owner_id: UUID, *, read_only_snapshot: bool = False,
) -> Iterator[Session]:
    """Set the authenticated owner for this transaction and release it on exit."""
    with sessions.begin() as session:
        if read_only_snapshot:
            session.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY"))
        session.execute(
            text("SELECT set_config('stratum.owner_id', :owner, true)"),
            {"owner": str(owner_id)},
        )
        yield session
