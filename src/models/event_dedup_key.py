from datetime import datetime, timezone
from sqlalchemy import String, DateTime
from sqlalchemy.orm import Mapped, mapped_column
from src.models.base import Base, BigIntID


class EventDedupKey(Base):
    """Global deduplication index enforcing unique event_key across partitioned events tables."""

    __tablename__ = "event_dedup_keys"

    event_key: Mapped[str] = mapped_column(String(100), primary_key=True)
    event_id: Mapped[int] = mapped_column(BigIntID, nullable=False)
    event_timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )

    def __repr__(self) -> str:
        return f"<EventDedupKey(event_key='{self.event_key}', event_id={self.event_id})>"
