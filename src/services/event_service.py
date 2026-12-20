import json
from datetime import datetime, timezone
from decimal import Decimal
from typing import Tuple, List, Union
from fastapi import HTTPException, status
from sqlalchemy.orm import Session
from src.core.cache import (
    EVENT_IDEM_TTL_SECONDS,
    build_event_idem_key,
    cache_client,
    compute_event_payload_hash,
    invalidate_segment_cache,
)
from src.core.config import get_settings
from src.core.logging import logger
from src.models.event import Event
from src.models.event_dedup_key import EventDedupKey
from src.models.outbox import OutboxEvent
from src.repositories.customer_repository import CustomerRepository
from src.repositories.event_repository import EventRepository
from src.schemas.event import EventCreate, EventResponse


def _normalize_utc(ts: datetime) -> datetime:
    """Normalizes naive or offset-aware datetimes to timezone-aware UTC."""
    if ts.tzinfo is None:
        return ts.replace(tzinfo=timezone.utc)
    return ts.astimezone(timezone.utc)


def _is_equivalent_event(existing: Event, dto: EventCreate) -> bool:
    """Checks strict payload and normalized timestamp equivalence for idempotency."""
    same_customer = existing.customer_id == dto.customer_id
    same_type = existing.event_type == dto.event_type
    same_amount = Decimal(str(existing.monetary_value)) == Decimal(str(dto.monetary_value))
    same_payload = (existing.event_payload or {}) == (dto.event_payload or {})
    same_timestamp = _normalize_utc(existing.event_timestamp) == _normalize_utc(dto.event_timestamp)
    return same_customer and same_type and same_amount and same_payload and same_timestamp


def _cache_persisted_event(clean_key: str, payload_hash: str, event: Event) -> None:
    """Best-effort cache warm in Redis after authoritative PostgreSQL resolution."""
    serialized = EventResponse.model_validate(event).model_dump(mode="json")
    cache_client.set_json(
        build_event_idem_key(clean_key),
        {"payload_hash": payload_hash, "event": serialized},
        ttl_seconds=EVENT_IDEM_TTL_SECONDS,
    )


class EventService:
    """Business logic orchestrator for behavioral event ingestion, outbox emission, and idempotency."""

    def __init__(self, db: Session):
        self.db = db
        self.event_repo = EventRepository(db)
        self.customer_repo = CustomerRepository(db)

    def ingest_event(
        self,
        dto: EventCreate,
        emit_outbox: bool = True,
    ) -> Tuple[Union[Event, EventResponse], bool]:
        """
        Ingests a customer event with Redis fast-path + PostgreSQL authoritative idempotency:
        - Checks Redis `event:idem:<event_key>` first when enabled.
        - Validates/writes `event_dedup_keys` and `events` atomically.
        - When emit_outbox=True and event is new, appends a Pinot-ready envelope to `outbox_events`
          in the same ACID transaction before commit().
        """
        clean_key = dto.event_key.strip()
        payload_hash = compute_event_payload_hash(dto)

        # 1. Redis fast-path idempotency check (short-circuit repeated retries before hitting DB)
        cached = cache_client.get_json(build_event_idem_key(clean_key))
        if cached is not None:
            if cached.get("payload_hash") != payload_hash:
                logger.warning(f"Redis idempotency conflict detected for event_key '{clean_key}'.")
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=(
                        f"Idempotency conflict: event_key '{clean_key}' was previously ingested "
                        f"with a different payload."
                    ),
                )
            if cached.get("event"):
                logger.info(f"Redis fast-path idempotent HIT for event_key '{clean_key}'.")
                return EventResponse.model_validate(cached["event"]), False

        # 2. Authoritative PostgreSQL idempotency check via event_dedup_keys
        dedup = self.event_repo.get_dedup_key(clean_key)
        existing = (
            self.event_repo.get_by_key(clean_key, event_timestamp=dedup.event_timestamp)
            if dedup
            else self.event_repo.get_by_key(clean_key)
        )

        if dedup and not existing:
            logger.warning(f"Idempotency conflict: event_key '{clean_key}' already recorded in dedup index.")
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Idempotency conflict: event_key '{clean_key}' was previously ingested.",
            )

        if existing:
            if _is_equivalent_event(existing, dto):
                logger.info(f"Idempotent retry detected for event_key '{clean_key}'. Returning existing record.")
                _cache_persisted_event(clean_key, payload_hash, existing)
                return existing, False
            logger.warning(f"Idempotency conflict detected for event_key '{clean_key}'.")
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    f"Idempotency conflict: event_key '{clean_key}' was previously ingested "
                    f"with a different payload."
                ),
            )

        # 3. Validate customer existence before logging event
        customer = self.customer_repo.get_by_id(dto.customer_id)
        if not customer:
            logger.warning(f"Ingestion rejected: Customer ID {dto.customer_id} does not exist.")
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Customer with ID {dto.customer_id} not found.",
            )

        event = Event(
            event_key=clean_key,
            customer_id=dto.customer_id,
            event_type=dto.event_type,
            event_timestamp=dto.event_timestamp,
            monetary_value=dto.monetary_value,
            event_payload=dto.event_payload,
        )

        try:
            self.event_repo.create(event)
            dedup_entry = EventDedupKey(
                event_key=clean_key,
                event_id=event.id,
                event_timestamp=event.event_timestamp,
                created_at=event.created_at,
            )
            self.event_repo.create_dedup_key(dedup_entry)

            if emit_outbox:
                ts_utc = _normalize_utc(event.event_timestamp)
                raw_cat = (event.event_payload or {}).get("category")
                category_norm = str(raw_cat).strip().lower() if raw_cat is not None else ""
                city_norm = customer.city.strip().lower() if customer.city else ""
                outbox_payload = {
                    "event_key": event.event_key,
                    "customer_id": event.customer_id,
                    "event_type": event.event_type,
                    "event_timestamp_ms": int(ts_utc.timestamp() * 1000),
                    "category": category_norm,
                    "monetary_value": float(event.monetary_value),
                    "city": city_norm,
                    "event_payload_json": json.dumps(
                        event.event_payload or {},
                        sort_keys=True,
                        separators=(",", ":"),
                    ),
                }
                self.db.add(
                    OutboxEvent(
                        topic=get_settings().KAFKA_EVENTS_TOPIC,
                        partition_key=str(event.customer_id),
                        payload=outbox_payload,
                    )
                )

            self.db.commit()
            _cache_persisted_event(clean_key, payload_hash, event)
            invalidate_segment_cache()
            logger.info(f"Ingested event ID {event.id} [{event.event_type}] for customer {event.customer_id}")
            return event, True
        except Exception as exc:
            self.db.rollback()
            concurrent_dedup = self.event_repo.get_dedup_key(clean_key)
            concurrent_event = (
                self.event_repo.get_by_key(clean_key, event_timestamp=concurrent_dedup.event_timestamp)
                if concurrent_dedup
                else self.event_repo.get_by_key(clean_key)
            )
            if concurrent_event:
                if _is_equivalent_event(concurrent_event, dto):
                    logger.info(f"Concurrent idempotent match resolved for event_key '{clean_key}'.")
                    _cache_persisted_event(clean_key, payload_hash, concurrent_event)
                    return concurrent_event, False
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=(
                        f"Idempotency conflict: event_key '{clean_key}' was previously ingested "
                        f"with a different payload."
                    ),
                )
            if concurrent_dedup:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Idempotency conflict: event_key '{clean_key}' was previously ingested.",
                )
            logger.error(f"Failed to ingest event: {exc}")
            raise

    def get_customer_history(
        self,
        customer_id: int,
        limit: int = 100,
        offset: int = 0,
    ) -> List[Event]:
        """Fetches chronological behavioral activity for a customer."""
        customer = self.customer_repo.get_by_id(customer_id)
        if not customer:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Customer with ID {customer_id} not found.",
            )
        return self.event_repo.get_by_customer_id(customer_id, limit=limit, offset=offset)
