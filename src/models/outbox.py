from datetime import datetime, timezone
from typing import Any, Dict, Optional
from sqlalchemy import String, DateTime, Index, JSON
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column
from src.models.base import Base, BigIntID


class OutboxEvent(Base):
    """Transactional outbox table guaranteeing zero dual-write Kafka event publishing."""

    __tablename__ = "outbox_events"

    id: Mapped[int] = mapped_column(BigIntID, primary_key=True, autoincrement=True)
    topic: Mapped[str] = mapped_column(String(120), nullable=False)
    partition_key: Mapped[str] = mapped_column(String(120), nullable=False)
    payload: Mapped[Dict[str, Any]] = mapped_column(
        JSON().with_variant(JSONB, "postgresql"),
        nullable=False,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )
    published_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    __table_args__ = (
        Index("ix_outbox_events_unpublished_id", "published_at", "id"),
    )

    def __repr__(self) -> str:
        return f"<OutboxEvent(id={self.id}, topic='{self.topic}', key='{self.partition_key}', published_at={self.published_at})>"
