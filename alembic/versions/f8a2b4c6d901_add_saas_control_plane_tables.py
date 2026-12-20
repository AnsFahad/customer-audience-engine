"""add_saas_control_plane_tables

Revision ID: f8a2b4c6d901
Revises: e5f9c3d7a102
Create Date: 2026-12-17 17:40:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


revision: str = "f8a2b4c6d901"
down_revision: Union[str, Sequence[str], None] = "e5f9c3d7a102"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _big_int():
    return sa.BigInteger().with_variant(sa.Integer(), "sqlite")


def upgrade() -> None:
    """Create multi-tenant SaaS workspaces, api_keys, destinations, deliveries, and warehouse_jobs tables."""
    op.create_table(
        "workspaces",
        sa.Column("id", _big_int(), autoincrement=True, nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("slug", sa.String(length=120), nullable=False),
        sa.Column("owner_email", sa.String(length=255), nullable=False),
        sa.Column("password_hash", sa.String(length=255), nullable=False),
        sa.Column("plan", sa.String(length=30), nullable=False, server_default="sandbox"),
        sa.Column("monthly_event_quota", _big_int(), nullable=False, server_default="1000000"),
        sa.Column("stripe_customer_id", sa.String(length=120), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("plan IN ('sandbox', 'growth', 'enterprise')", name="chk_workspaces_plan"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("slug"),
        sa.UniqueConstraint("owner_email"),
    )
    op.create_index("ix_workspaces_owner_email", "workspaces", ["owner_email"], unique=True)
    op.create_index("ix_workspaces_slug", "workspaces", ["slug"], unique=True)

    op.create_table(
        "api_keys",
        sa.Column("id", _big_int(), autoincrement=True, nullable=False),
        sa.Column("workspace_id", _big_int(), nullable=False),
        sa.Column("label", sa.String(length=100), nullable=False),
        sa.Column("kind", sa.String(length=20), nullable=False, server_default="publishable"),
        sa.Column("key_prefix", sa.String(length=24), nullable=False),
        sa.Column("key_hash", sa.String(length=64), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("kind IN ('publishable', 'secret')", name="chk_api_keys_kind"),
        sa.ForeignKeyConstraint(["workspace_id"], ["workspaces.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("key_hash"),
    )
    op.create_index("ix_api_keys_key_hash", "api_keys", ["key_hash"], unique=True)
    op.create_index("ix_api_keys_workspace_id", "api_keys", ["workspace_id"], unique=False)

    op.create_table(
        "destinations",
        sa.Column("id", _big_int(), autoincrement=True, nullable=False),
        sa.Column("workspace_id", _big_int(), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("kind", sa.String(length=30), nullable=False),
        sa.Column("endpoint_url", sa.String(length=500), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column(
            "config",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=False,
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "kind IN ('webhook', 'slack', 'email_resend', 'meta_capi')",
            name="chk_destinations_kind",
        ),
        sa.ForeignKeyConstraint(["workspace_id"], ["workspaces.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_destinations_workspace_id", "destinations", ["workspace_id"], unique=False)

    op.create_table(
        "activation_deliveries",
        sa.Column("id", _big_int(), autoincrement=True, nullable=False),
        sa.Column("workspace_id", _big_int(), nullable=False),
        sa.Column("campaign_id", _big_int(), nullable=False),
        sa.Column("destination_id", _big_int(), nullable=False),
        sa.Column("delivered_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("suppressed_skipped", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("failed_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("status", sa.String(length=30), nullable=False, server_default="completed"),
        sa.Column("response_summary", sa.Text(), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["campaign_id"], ["campaigns.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["destination_id"], ["destinations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["workspace_id"], ["workspaces.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_activation_deliveries_campaign_id", "activation_deliveries", ["campaign_id"])

    op.create_table(
        "warehouse_jobs",
        sa.Column("id", _big_int(), autoincrement=True, nullable=False),
        sa.Column("status", sa.String(length=30), nullable=False, server_default="queued"),
        sa.Column("emit_outbox", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("rows_offloaded", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("customers_scored", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("compression_ratio", sa.Float(), nullable=False, server_default="1.0"),
        sa.Column("duration_ms", sa.Float(), nullable=False, server_default="0.0"),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id"),
    )


def downgrade() -> None:
    op.drop_table("warehouse_jobs")
    op.drop_table("activation_deliveries")
    op.drop_table("destinations")
    op.drop_table("api_keys")
    op.drop_table("workspaces")
