from datetime import datetime
from typing import Optional, List
from sqlalchemy import select, desc
from sqlalchemy.orm import Session
from src.models.event import Event
from src.models.event_dedup_key import EventDedupKey


class EventRepository:
    """Data access repository for Event and EventDedupKey entity operations."""

    def __init__(self, db: Session):
        self.db = db

    def get_dedup_key(self, event_key: str) -> Optional[EventDedupKey]:
        """Fetches global idempotency record by primary key."""
        stmt = select(EventDedupKey).where(EventDedupKey.event_key == event_key.strip())
        return self.db.execute(stmt).scalar_one_or_none()

    def create_dedup_key(self, dedup_entry: EventDedupKey) -> EventDedupKey:
        """Persists global deduplication key record inside active transaction."""
        self.db.add(dedup_entry)
        self.db.flush()
        return dedup_entry

    def get_by_key(
        self,
        event_key: str,
        event_timestamp: Optional[datetime] = None,
    ) -> Optional[Event]:
        """
        Fetches event by idempotency key.
        When event_timestamp is supplied, PostgreSQL prunes partitions directly to that month.
        """
        clean_key = event_key.strip()
        stmt = select(Event).where(Event.event_key == clean_key)
        if event_timestamp is not None:
            stmt = stmt.where(Event.event_timestamp == event_timestamp)
        return self.db.execute(stmt).scalar_one_or_none()

    def create(self, event: Event) -> Event:
        """Persist new event record."""
        self.db.add(event)
        self.db.flush()
        return event

    def get_by_customer_id(
        self,
        customer_id: int,
        limit: int = 100,
        offset: int = 0,
    ) -> List[Event]:
        """Fetch paginated chronological events for a specific customer."""
        stmt = (
            select(Event)
            .where(Event.customer_id == customer_id)
            .order_by(desc(Event.event_timestamp))
            .limit(limit)
            .offset(offset)
        )
        return list(self.db.execute(stmt).scalars().all())
