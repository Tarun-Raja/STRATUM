"""Source identity and idempotent job creation for future ingestion routes."""

import hashlib
import json
import re
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError

from .models import IngestionJob
from .errors import ApiError


def payload_digest(payload: dict) -> str:
    canonical = json.dumps(payload, sort_keys=True, allow_nan=False)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def request_key(value: str | None) -> str:
    if value is not None and (not value.strip() or "\x00" in value):
        raise ApiError(422, "validation_error", "Invalid Idempotency-Key")
    return value or str(uuid4())


def upload_digest(csv_format: str, namespace: str, source_sha256: str) -> str:
    return payload_digest({"format": csv_format, "namespace": namespace, "source_sha256": source_sha256})


def flush_wafers(session: Session) -> None:
    try:
        session.flush()
    except IntegrityError as error:
        if getattr(getattr(error.orig, "diag", None), "constraint_name", None) == "uq_wafers_owner_source":
            raise ApiError(409, "source_conflict", "Source wafer already recorded") from None
        raise


class IdempotencyConflict(ApiError):
    """The same owner already used this key for a different request."""

    def __init__(self):
        super().__init__(409, "idempotency_conflict", "Key already used for a different request")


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
