from datetime import datetime, timezone
from typing import Any, Dict, Optional
from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    JSON,
    String,
    Text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship
from src.models.base import Base, BigIntID


class Workspace(Base):
    """Multi-tenant SaaS workspace owning billing plan, API keys, and destinations."""

    __tablename__ = "workspaces"

    id: Mapped[int] = mapped_column(BigIntID, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    slug: Mapped[str] = mapped_column(String(120), unique=True, nullable=False, index=True)
    owner_email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    plan: Mapped[str] = mapped_column(String(30), nullable=False, default="sandbox")
    monthly_event_quota: Mapped[int] = mapped_column(BigIntID, nullable=False, default=1_000_000)
    stripe_customer_id: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )

    api_keys: Mapped[list["ApiKey"]] = relationship(
        "ApiKey", back_populates="workspace", cascade="all, delete-orphan"
    )
    destinations: Mapped[list["Destination"]] = relationship(
        "Destination", back_populates="workspace", cascade="all, delete-orphan"
    )

    __table_args__ = (
        CheckConstraint(
            "plan IN ('sandbox', 'growth', 'enterprise')",
            name="chk_workspaces_plan",
        ),
    )


class ApiKey(Base):
    """Scoped publishable (JS SDK) or secret (server webhook) ingestion key."""

    __tablename__ = "api_keys"

    id: Mapped[int] = mapped_column(BigIntID, primary_key=True, autoincrement=True)
    workspace_id: Mapped[int] = mapped_column(
        BigIntID, ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False, index=True
    )
    label: Mapped[str] = mapped_column(String(100), nullable=False)
    kind: Mapped[str] = mapped_column(String(20), nullable=False, default="publishable")
    key_prefix: Mapped[str] = mapped_column(String(24), nullable=False)
    key_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    last_used_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )

    workspace: Mapped["Workspace"] = relationship("Workspace", back_populates="api_keys")

    __table_args__ = (
        CheckConstraint("kind IN ('publishable', 'secret')", name="chk_api_keys_kind"),
    )


class Destination(Base):
    """Configured outbound campaign activation destination (Webhook, Slack, Email, Meta CAPI)."""

    __tablename__ = "destinations"

    id: Mapped[int] = mapped_column(BigIntID, primary_key=True, autoincrement=True)
    workspace_id: Mapped[int] = mapped_column(
        BigIntID, ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    kind: Mapped[str] = mapped_column(String(30), nullable=False)
    endpoint_url: Mapped[str] = mapped_column(String(500), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    config: Mapped[Dict[str, Any]] = mapped_column(
        JSON().with_variant(JSONB, "postgresql"),
        nullable=False,
        default=dict,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )

    workspace: Mapped["Workspace"] = relationship("Workspace", back_populates="destinations")

    __table_args__ = (
        CheckConstraint(
            "kind IN ('webhook', 'slack', 'email_resend', 'meta_capi')",
            name="chk_destinations_kind",
        ),
    )


class ActivationDelivery(Base):
    """Audit log of outbound audience pushes from campaigns to configured destinations."""

    __tablename__ = "activation_deliveries"

    id: Mapped[int] = mapped_column(BigIntID, primary_key=True, autoincrement=True)
    workspace_id: Mapped[int] = mapped_column(
        BigIntID, ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False, index=True
    )
    campaign_id: Mapped[int] = mapped_column(
        BigIntID, ForeignKey("campaigns.id", ondelete="CASCADE"), nullable=False, index=True
    )
    destination_id: Mapped[int] = mapped_column(
        BigIntID, ForeignKey("destinations.id", ondelete="CASCADE"), nullable=False, index=True
    )
    delivered_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    suppressed_skipped: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    failed_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    status: Mapped[str] = mapped_column(String(30), nullable=False, default="completed")
    response_summary: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )


class WarehouseJob(Base):
    """Tracks asynchronous batch warehouse offload, ML scoring, and Reverse-ETL runs."""

    __tablename__ = "warehouse_jobs"

    id: Mapped[int] = mapped_column(BigIntID, primary_key=True, autoincrement=True)
    status: Mapped[str] = mapped_column(String(30), nullable=False, default="queued")
    emit_outbox: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    rows_offloaded: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    customers_scored: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    compression_ratio: Mapped[float] = mapped_column(Float, nullable=False, default=1.0)
    duration_ms: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    error_message: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
