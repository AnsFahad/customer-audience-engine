import json
from datetime import timezone
from typing import List
from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.orm import Session
from src.core.cache import (
    EVENT_IDEM_TTL_SECONDS,
    build_event_idem_key,
    cache_client,
    compute_event_payload_hash,
)
from src.core.config import get_settings
from src.core.database import get_db
from src.schemas.event import EventCreate, EventQueuedResponse, EventResponse
from src.services.event_service import EventService
from src.streaming.producer import kafka_producer

router = APIRouter()


@router.post(
    "/events",
    response_model=EventResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Ingest Customer Event",
)
def ingest_event(
    dto: EventCreate,
    response: Response,
    db: Session = Depends(get_db),
):
    """
    Ingests customer behavioral activity (VIEW_PRODUCT, ADD_TO_CART, PURCHASE, EMAIL_OPEN).
    Enforces strict idempotency via client-supplied event_key:
    - New event: 201 Created (persisted + outbox emitted atomically)
    - Idempotent retry with identical payload: 200 OK
    - Idempotent key reused with conflicting payload: 409 Conflict
    """
    service = EventService(db)
    event, is_new = service.ingest_event(dto, emit_outbox=True)
    if not is_new:
        response.status_code = status.HTTP_200_OK
    return event


@router.post(
    "/events/async",
    response_model=EventQueuedResponse,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Queue Customer Event to Kafka/Redpanda",
)
def ingest_event_async(dto: EventCreate):
    """
    High-throughput Kafka-first ingestion endpoint returning 202 Accepted without hitting PostgreSQL.
    Checks Redis fast-path idempotency and publishes strictly to cdp.events.raw keyed by customer_id.
    Returns 503 Service Unavailable when KAFKA_ENABLED=False.
    """
    settings = get_settings()
    if not settings.KAFKA_ENABLED:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "Async event streaming is disabled because KAFKA_ENABLED=False. "
                "Set KAFKA_ENABLED=True and configure KAFKA_BOOTSTRAP_SERVERS to enable /api/v1/events/async."
            ),
        )

    clean_key = dto.event_key.strip()
    payload_hash = compute_event_payload_hash(dto)
    idem_cache_key = build_event_idem_key(clean_key)

    cached = cache_client.get_json(idem_cache_key)
    if cached is not None:
        if cached.get("payload_hash") != payload_hash:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    f"Idempotency conflict: event_key '{clean_key}' was previously ingested "
                    f"with a different payload."
                ),
            )
        return EventQueuedResponse(
            status="queued",
            event_key=clean_key,
            topic=settings.KAFKA_EVENTS_TOPIC,
        )

    ts_utc = (
        dto.event_timestamp.replace(tzinfo=timezone.utc)
        if dto.event_timestamp.tzinfo is None
        else dto.event_timestamp.astimezone(timezone.utc)
    )
    raw_cat = (dto.event_payload or {}).get("category")
    category_norm = str(raw_cat).strip().lower() if raw_cat is not None else ""
    kafka_payload = {
        **dto.model_dump(mode="json"),
        "event_timestamp_ms": int(ts_utc.timestamp() * 1000),
        "category": category_norm,
        "city": "",
        "monetary_value": float(dto.monetary_value),
        "event_payload_json": json.dumps(
            dto.event_payload or {},
            sort_keys=True,
            separators=(",", ":"),
        ),
    }

    kafka_producer.produce_json(
        topic=settings.KAFKA_EVENTS_TOPIC,
        key=str(dto.customer_id),
        value=kafka_payload,
        flush=True,
    )
    cache_client.set_json(
        idem_cache_key,
        {"payload_hash": payload_hash, "queued": True},
        ttl_seconds=EVENT_IDEM_TTL_SECONDS,
    )
    return EventQueuedResponse(
        status="queued",
        event_key=clean_key,
        topic=settings.KAFKA_EVENTS_TOPIC,
    )


@router.get(
    "/customers/{customer_id}/events",
    response_model=List[EventResponse],
    status_code=status.HTTP_200_OK,
    summary="Get Customer Activity History",
)
def get_customer_events(
    customer_id: int,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
):
    """Retrieves paginated behavioral interactions for a specific customer in reverse chronological order."""
    service = EventService(db)
    return service.get_customer_history(customer_id, limit=limit, offset=offset)
