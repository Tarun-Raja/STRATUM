"""Independent, owner-scoped recorded wafer quality and process stability."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = "0003_quality_observations"
down_revision = "0002_batch_metadata"
branch_labels = None
depends_on = None

LABELS = ("quality_thickness", "quality_resistance", "quality_resistivity", "quality_overall")
OWNER = "owner_id = NULLIF(current_setting('stratum.owner_id', true), '')::uuid"


def job_sources(allowed: str) -> None:
    op.drop_constraint("ck_jobs_source_type", "ingestion_jobs", type_="check")
    op.create_check_constraint("ck_jobs_source_type", "ingestion_jobs", f"source_type IN ({allowed})")


def upgrade() -> None:
    job_sources("'upload', 'replay', 'manual', 'measurement', 'quality'")
    op.create_table(
        "quality_observations",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("wafer_id", sa.Uuid(), nullable=False),
        sa.Column("job_id", sa.Uuid(), nullable=False),
        *(sa.Column(name, sa.Text()) for name in LABELS),
        sa.Column("stable_state", sa.Text()),
        sa.Column("provenance", JSONB(), nullable=False),
        sa.Column("received_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        *(sa.CheckConstraint(f"{name} IN ('good', 'bad')", name=f"ck_{name}") for name in LABELS),
        sa.CheckConstraint("stable_state IN ('stable', 'unstable')", name="ck_quality_stable_state"),
        sa.CheckConstraint("num_nonnulls(quality_thickness, quality_resistance, quality_resistivity, "
                           "quality_overall, stable_state) > 0", name="ck_quality_observed"),
        sa.UniqueConstraint("wafer_id", name="uq_quality_wafer"),
        sa.UniqueConstraint("job_id", name="uq_quality_job"),
        sa.ForeignKeyConstraint(["owner_id", "wafer_id"], ["wafers.owner_id", "wafers.id"],
                                name="fk_quality_wafer_owner"),
        sa.ForeignKeyConstraint(["owner_id", "job_id"], ["ingestion_jobs.owner_id", "ingestion_jobs.id"],
                                name="fk_quality_job_owner"),
    )
    op.create_index("ix_quality_owner_received", "quality_observations", ["owner_id", "received_at"])
    op.execute("REVOKE ALL ON quality_observations FROM PUBLIC")
    op.execute("REVOKE TRUNCATE ON quality_observations FROM CURRENT_USER")
    op.execute("ALTER TABLE quality_observations ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE quality_observations FORCE ROW LEVEL SECURITY")
    op.execute(f"CREATE POLICY read_owner ON quality_observations FOR SELECT USING ({OWNER})")
    op.execute(f"CREATE POLICY attach_owner ON quality_observations FOR INSERT WITH CHECK ({OWNER})")


def downgrade() -> None:
    op.execute("""
        DO $guard$ BEGIN
            IF current_database() <> 'stratum_test' OR session_user <> 'stratum_test_app' THEN
                RAISE EXCEPTION 'STRATUM downgrade requires stratum_test and stratum_test_app';
            END IF;
        END; $guard$
    """)
    # This constraint validates all jobs and refuses a downgrade with quality history.
    job_sources("'upload', 'replay', 'manual', 'measurement'")
    op.drop_table("quality_observations")
