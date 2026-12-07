"""Phase 4.2 PostgreSQL mappings."""

from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import (
    CheckConstraint, DateTime, Double, ForeignKey, ForeignKeyConstraint, Index,
    String, Text, UniqueConstraint, func, text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"
    __table_args__ = (UniqueConstraint("email", name="uq_users_email"),)

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    email: Mapped[str] = mapped_column(String(320))
    password_hash: Mapped[str] = mapped_column(Text)
    active: Mapped[bool] = mapped_column(server_default=text("true"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class IngestionJob(Base):
    __tablename__ = "ingestion_jobs"
    __table_args__ = (
        UniqueConstraint("owner_id", "id", name="uq_jobs_owner_id"),
        UniqueConstraint("owner_id", "idempotency_key", name="uq_jobs_owner_key"),
        CheckConstraint("source_type IN ('upload', 'replay', 'manual', 'measurement', 'quality')",
                        name="ck_jobs_source_type"),
        CheckConstraint("status IN ('pending', 'running', 'succeeded', 'failed')",
                        name="ck_jobs_status"),
        CheckConstraint("record_count >= 0 AND succeeded_count >= 0 AND failed_count >= 0 "
                        "AND succeeded_count + failed_count <= record_count", name="ck_jobs_counts"),
        CheckConstraint("source_sha256 ~ '^[0-9a-f]{64}$' AND source_sha256 IS NOT NULL "
                        "OR source_sha256 IS NULL AND source_type NOT IN ('upload', 'replay')",
                        name="ck_jobs_source_sha256"),
        CheckConstraint("payload_sha256 ~ '^[0-9a-f]{64}$'", name="ck_jobs_payload_sha256"),
        Index("ix_jobs_owner_created", "owner_id", "created_at"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    owner_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", name="fk_jobs_owner"))
    source_type: Mapped[str] = mapped_column(String(16))
    source_sha256: Mapped[str | None] = mapped_column(String(64))
    payload_sha256: Mapped[str] = mapped_column(String(64))
    idempotency_key: Mapped[str] = mapped_column(String(255))
    status: Mapped[str] = mapped_column(String(16), server_default="pending")
    record_count: Mapped[int] = mapped_column(server_default="0")
    succeeded_count: Mapped[int] = mapped_column(server_default="0")
    failed_count: Mapped[int] = mapped_column(server_default="0")
    error_summary: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Wafer(Base):
    __tablename__ = "wafers"
    __table_args__ = (
        ForeignKeyConstraint(["owner_id", "job_id"], ["ingestion_jobs.owner_id", "ingestion_jobs.id"],
                             name="fk_wafers_job_owner"),
        UniqueConstraint("owner_id", "id", name="uq_wafers_owner_id"),
        UniqueConstraint("owner_id", "source_record_key", name="uq_wafers_owner_source"),
        CheckConstraint("source_row > 0", name="ck_wafers_source_row"),
        Index("ix_wafers_owner_created", "owner_id", "created_at"),
        Index("ix_wafers_owner_equipment", "owner_id", "equipment"),
        Index("ix_wafers_job", "job_id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    owner_id: Mapped[UUID]
    job_id: Mapped[UUID]
    source_record_key: Mapped[str] = mapped_column(String(512))
    source_wafer_id: Mapped[str | None] = mapped_column(Text)
    source_row: Mapped[int | None]
    lot: Mapped[str | None] = mapped_column(Text)
    bat_id: Mapped[str | None] = mapped_column(Text)
    equipment: Mapped[str | None] = mapped_column(String(255))
    machine: Mapped[str | None] = mapped_column(Text)
    slot: Mapped[str | None] = mapped_column(Text)
    batchstart: Mapped[datetime | None] = mapped_column(DateTime(timezone=False))
    batchend: Mapped[datetime | None] = mapped_column(DateTime(timezone=False))
    runstart: Mapped[datetime | None] = mapped_column(DateTime(timezone=False))
    runend: Mapped[datetime | None] = mapped_column(DateTime(timezone=False))
    apc_inputs: Mapped[dict] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Prediction(Base):
    __tablename__ = "predictions"
    __table_args__ = (
        ForeignKeyConstraint(["owner_id", "wafer_id"], ["wafers.owner_id", "wafers.id"],
                             name="fk_predictions_wafer_owner"),
        UniqueConstraint("wafer_id", "model_version", name="uq_predictions_wafer_version"),
        CheckConstraint("mean_thickness > 0 AND mean_thickness < 'Infinity'::float8 "
                        "AND mean_resistance > 0 AND mean_resistance < 'Infinity'::float8",
                        name="ck_predictions_finite_positive"),
        Index("ix_predictions_owner_created", "owner_id", "created_at"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    owner_id: Mapped[UUID]
    wafer_id: Mapped[UUID]
    model_version: Mapped[str] = mapped_column(String(32))
    mean_thickness: Mapped[float] = mapped_column(Double)
    mean_resistance: Mapped[float] = mapped_column(Double)
    warnings: Mapped[dict | list] = mapped_column(JSONB, server_default=text("'[]'::jsonb"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Measurement(Base):
    __tablename__ = "measurements"
    __table_args__ = (
        ForeignKeyConstraint(["owner_id", "wafer_id"], ["wafers.owner_id", "wafers.id"],
                             name="fk_measurements_wafer_owner"),
        ForeignKeyConstraint(["owner_id", "job_id"], ["ingestion_jobs.owner_id", "ingestion_jobs.id"],
                             name="fk_measurements_job_owner"),
        UniqueConstraint("wafer_id", name="uq_measurements_wafer"),
        Index("ix_measurements_owner_received", "owner_id", "received_at"),
        Index("ix_measurements_job", "job_id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    owner_id: Mapped[UUID]
    wafer_id: Mapped[UUID]
    job_id: Mapped[UUID]
    mean_thickness: Mapped[float | None] = mapped_column(Double)
    mean_resistance: Mapped[float | None] = mapped_column(Double)
    thickness_quality: Mapped[str | None] = mapped_column(Text)
    resistance_quality: Mapped[str | None] = mapped_column(Text)
    stable_state: Mapped[str | None] = mapped_column(Text)
    thickness_points: Mapped[list | None] = mapped_column(JSONB(none_as_null=True))
    resistance_points: Mapped[list | None] = mapped_column(JSONB(none_as_null=True))
    resistivity_points: Mapped[list | None] = mapped_column(JSONB(none_as_null=True))
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    provenance: Mapped[dict] = mapped_column(JSONB)


class QualityObservation(Base):
    __tablename__ = "quality_observations"
    __table_args__ = (
        ForeignKeyConstraint(["owner_id", "wafer_id"], ["wafers.owner_id", "wafers.id"],
                             name="fk_quality_wafer_owner"),
        ForeignKeyConstraint(["owner_id", "job_id"], ["ingestion_jobs.owner_id", "ingestion_jobs.id"],
                             name="fk_quality_job_owner"),
        UniqueConstraint("wafer_id", name="uq_quality_wafer"),
        UniqueConstraint("job_id", name="uq_quality_job"),
        *(CheckConstraint(f"{name} IN ('good', 'bad')", name=f"ck_{name}") for name in
          ("quality_thickness", "quality_resistance", "quality_resistivity", "quality_overall")),
        CheckConstraint("stable_state IN ('stable', 'unstable')", name="ck_quality_stable_state"),
        CheckConstraint("num_nonnulls(quality_thickness, quality_resistance, quality_resistivity, "
                        "quality_overall, stable_state) > 0", name="ck_quality_observed"),
        Index("ix_quality_owner_received", "owner_id", "received_at"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    owner_id: Mapped[UUID]
    wafer_id: Mapped[UUID]
    job_id: Mapped[UUID]
    quality_thickness: Mapped[str | None] = mapped_column(Text)
    quality_resistance: Mapped[str | None] = mapped_column(Text)
    quality_resistivity: Mapped[str | None] = mapped_column(Text)
    quality_overall: Mapped[str | None] = mapped_column(Text)
    stable_state: Mapped[str | None] = mapped_column(Text)
    provenance: Mapped[dict] = mapped_column(JSONB)
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
