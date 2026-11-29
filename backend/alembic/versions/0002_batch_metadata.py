"""Preserve AlCu batch timestamps and the source slot on each wafer."""

import sqlalchemy as sa
from alembic import op

revision = "0002_batch_metadata"
down_revision = "0001_backend"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("wafers", sa.Column("batchstart", sa.DateTime(), nullable=True))
    op.add_column("wafers", sa.Column("batchend", sa.DateTime(), nullable=True))
    op.add_column("wafers", sa.Column("slot", sa.Text(), nullable=True))


def downgrade() -> None:
    op.execute("""
        DO $guard$ BEGIN
            IF current_database() <> 'stratum_test' OR session_user <> 'stratum_test_app' THEN
                RAISE EXCEPTION 'STRATUM downgrade requires stratum_test and stratum_test_app';
            END IF;
        END; $guard$
    """)
    for column in ("slot", "batchend", "batchstart"):
        op.drop_column("wafers", column)
