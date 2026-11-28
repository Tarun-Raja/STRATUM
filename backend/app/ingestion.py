"""Source identity and idempotent job creation for future ingestion routes."""

import json
import re
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from .models import IngestionJob


class IdempotencyConflict(Exception):
    """The same owner already used this key for a different request."""


def source_record_key(
    *, namespace: str | None = None, wafer_id: str | None = None,
    file_sha256: str | None = None, source_row: int | None = None,
) -> str:
    if wafer_id is not None:
        if not namespace or not wafer_id:
            raise ValueError("Source wafer identity requires a namespace and identifier")
        key = "source:" + json.dumps([namespace, wafer_id], ensure_ascii=False, separators=(",", ":"))
        if len(key) > 512:
            raise ValueError("Source wafer identity is too long")
        return key
    if file_sha256 is not None or source_row is not None:
        if not re.fullmatch(r"[0-9a-f]{64}", file_sha256 or "") or source_row is None or source_row < 1:
            raise ValueError("File identity requires a SHA256 and a positive original row number")
        return f"file:{file_sha256}:{source_row}"
    return f"manual:{uuid4()}"


def get_or_create_job(
    session: Session, *, owner_id: UUID, source_type: str, idempotency_key: str,
    payload_sha256: str, source_sha256: str | None = None,
) -> tuple[IngestionJob, bool]:
    """Claim a key inside the owner's PostgreSQL READ COMMITTED transaction."""
    if not idempotency_key.strip() or len(idempotency_key) > 255:
        raise ValueError("An idempotency key of up to 255 characters is required")
    statement = (
        insert(IngestionJob)
        .values(owner_id=owner_id, source_type=source_type, idempotency_key=idempotency_key,
                payload_sha256=payload_sha256, source_sha256=source_sha256)
        .on_conflict_do_nothing(constraint="uq_jobs_owner_key")
        .returning(IngestionJob)
    )
    created = session.scalars(statement).one_or_none()
    if created is not None:
        return created, True
    existing = session.scalars(
        select(IngestionJob).where(
            IngestionJob.owner_id == owner_id, IngestionJob.idempotency_key == idempotency_key,
        )
    ).one()
    if (existing.source_type, existing.payload_sha256, existing.source_sha256) != (
        source_type, payload_sha256, source_sha256,
    ):
        raise IdempotencyConflict
    return existing, False
