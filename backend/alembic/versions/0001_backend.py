"""Initial STRATUM application schema and owner policies."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0001_backend"
down_revision = None
branch_labels = None
depends_on = None

OWNER_PREDICATE = "owner_id = NULLIF(current_setting('stratum.owner_id', true), '')::uuid"


def upgrade() -> None:
    op.create_table(
        'users',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('email', sa.String(length=320), nullable=False),
        sa.Column('password_hash', sa.Text(), nullable=False),
        sa.Column('active', sa.Boolean(), server_default=sa.text('true'), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('email', name='uq_users_email'),
    )
    op.create_table(
        'ingestion_jobs',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('owner_id', sa.Uuid(), nullable=False),
        sa.Column('source_type', sa.String(length=16), nullable=False),
        sa.Column('source_sha256', sa.String(length=64), nullable=True),
        sa.Column('payload_sha256', sa.String(length=64), nullable=False),
        sa.Column('idempotency_key', sa.String(length=255), nullable=False),
        sa.Column('status', sa.String(length=16), server_default='pending', nullable=False),
        sa.Column('record_count', sa.Integer(), server_default='0', nullable=False),
        sa.Column('succeeded_count', sa.Integer(), server_default='0', nullable=False),
        sa.Column('failed_count', sa.Integer(), server_default='0', nullable=False),
        sa.Column('error_summary', postgresql.JSONB(none_as_null=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('started_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('finished_at', sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("payload_sha256 ~ '^[0-9a-f]{64}$'", name='ck_jobs_payload_sha256'),
        sa.CheckConstraint("source_sha256 ~ '^[0-9a-f]{64}$' AND source_sha256 IS NOT NULL OR source_sha256 IS NULL AND source_type NOT IN ('upload', 'replay')", name='ck_jobs_source_sha256'),
        sa.CheckConstraint("source_type IN ('upload', 'replay', 'manual', 'measurement')", name='ck_jobs_source_type'),
        sa.CheckConstraint("status IN ('pending', 'running', 'succeeded', 'failed')", name='ck_jobs_status'),
        sa.CheckConstraint('record_count >= 0 AND succeeded_count >= 0 AND failed_count >= 0 AND succeeded_count + failed_count <= record_count', name='ck_jobs_counts'),
        sa.ForeignKeyConstraint(['owner_id'], ['users.id'], name='fk_jobs_owner'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('owner_id', 'id', name='uq_jobs_owner_id'),
        sa.UniqueConstraint('owner_id', 'idempotency_key', name='uq_jobs_owner_key'),
    )
    op.create_index('ix_jobs_owner_created', 'ingestion_jobs', ['owner_id', 'created_at'], unique=False)
    op.create_table(
        'wafers',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('owner_id', sa.Uuid(), nullable=False),
        sa.Column('job_id', sa.Uuid(), nullable=False),
        sa.Column('source_record_key', sa.String(length=512), nullable=False),
        sa.Column('source_wafer_id', sa.Text(), nullable=True),
        sa.Column('source_row', sa.Integer(), nullable=True),
        sa.Column('lot', sa.Text(), nullable=True),
        sa.Column('bat_id', sa.Text(), nullable=True),
        sa.Column('equipment', sa.String(length=255), nullable=True),
        sa.Column('machine', sa.Text(), nullable=True),
        sa.Column('runstart', sa.DateTime(), nullable=True),
        sa.Column('runend', sa.DateTime(), nullable=True),
        sa.Column('apc_inputs', postgresql.JSONB(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint('source_row > 0', name='ck_wafers_source_row'),
        sa.ForeignKeyConstraint(['owner_id', 'job_id'], ['ingestion_jobs.owner_id', 'ingestion_jobs.id'], name='fk_wafers_job_owner'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('owner_id', 'id', name='uq_wafers_owner_id'),
        sa.UniqueConstraint('owner_id', 'source_record_key', name='uq_wafers_owner_source'),
    )
    op.create_index('ix_wafers_job', 'wafers', ['job_id'], unique=False)
    op.create_index('ix_wafers_owner_created', 'wafers', ['owner_id', 'created_at'], unique=False)
    op.create_index('ix_wafers_owner_equipment', 'wafers', ['owner_id', 'equipment'], unique=False)
    op.create_table(
        'measurements',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('owner_id', sa.Uuid(), nullable=False),
        sa.Column('wafer_id', sa.Uuid(), nullable=False),
        sa.Column('job_id', sa.Uuid(), nullable=False),
        sa.Column('mean_thickness', sa.Double(), nullable=True),
        sa.Column('mean_resistance', sa.Double(), nullable=True),
        sa.Column('thickness_quality', sa.Text(), nullable=True),
        sa.Column('resistance_quality', sa.Text(), nullable=True),
        sa.Column('stable_state', sa.Text(), nullable=True),
        sa.Column('thickness_points', postgresql.JSONB(none_as_null=True), nullable=True),
        sa.Column('resistance_points', postgresql.JSONB(none_as_null=True), nullable=True),
        sa.Column('resistivity_points', postgresql.JSONB(none_as_null=True), nullable=True),
        sa.Column('received_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('provenance', postgresql.JSONB(), nullable=False),
        sa.ForeignKeyConstraint(['owner_id', 'job_id'], ['ingestion_jobs.owner_id', 'ingestion_jobs.id'], name='fk_measurements_job_owner'),
        sa.ForeignKeyConstraint(['owner_id', 'wafer_id'], ['wafers.owner_id', 'wafers.id'], name='fk_measurements_wafer_owner'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('wafer_id', name='uq_measurements_wafer'),
    )
    op.create_index('ix_measurements_job', 'measurements', ['job_id'], unique=False)
    op.create_index('ix_measurements_owner_received', 'measurements', ['owner_id', 'received_at'], unique=False)
    op.create_table(
        'predictions',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('owner_id', sa.Uuid(), nullable=False),
        sa.Column('wafer_id', sa.Uuid(), nullable=False),
        sa.Column('model_version', sa.String(length=32), nullable=False),
        sa.Column('mean_thickness', sa.Double(), nullable=False),
        sa.Column('mean_resistance', sa.Double(), nullable=False),
        sa.Column('warnings', postgresql.JSONB(), server_default=sa.text("'[]'::jsonb"), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint("mean_thickness > 0 AND mean_thickness < 'Infinity'::float8 AND mean_resistance > 0 AND mean_resistance < 'Infinity'::float8", name='ck_predictions_finite_positive'),
        sa.ForeignKeyConstraint(['owner_id', 'wafer_id'], ['wafers.owner_id', 'wafers.id'], name='fk_predictions_wafer_owner'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('wafer_id', 'model_version', name='uq_predictions_wafer_version'),
    )
    op.create_index('ix_predictions_owner_created', 'predictions', ['owner_id', 'created_at'], unique=False)

    for table in ("ingestion_jobs", "wafers", "predictions", "measurements"):
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(
            f"CREATE POLICY enforce_owner ON {table} "
            f"USING ({OWNER_PREDICATE}) WITH CHECK ({OWNER_PREDICATE})"
        )


def downgrade() -> None:
    op.execute("""
        DO $guard$
        BEGIN
            IF current_database() <> 'stratum_test' OR session_user <> 'stratum_test_app' THEN
                RAISE EXCEPTION 'STRATUM downgrade requires stratum_test and stratum_test_app';
            END IF;
        END;
        $guard$
    """)
    op.drop_table("predictions")
    op.drop_table("measurements")
    op.drop_table("wafers")
    op.drop_table("ingestion_jobs")
    op.drop_table("users")
