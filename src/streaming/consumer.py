"""Idempotent Kafka/Redpanda consumer sinking cdp.events.raw into PostgreSQL with DLQ fallback."""

import argparse
import json
import sys
import time
from typing import Any, Callable, Dict, List, Optional, Tuple

from confluent_kafka import Consumer, KafkaError
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy.orm import Session

from src.core.config import get_settings
from src.core.database import SessionLocal
from src.core.logging import logger
from src.schemas.event import EventCreate
from src.services.event_service import EventService
from src.streaming.producer import KafkaProducerClient, kafka_producer


def _send_to_dlq(
    dlq_producer: KafkaProducerClient,
    dlq_topic: str,
    partition_key: str,
    reason: str,
    error: str,
    raw_payload: Any,
) -> None:
    """Publishes poison-pill / non-retryable failure details to the dead-letter queue topic."""
    envelope = {
        "reason": reason,
        "error": error,
        "original_payload": raw_payload,
    }
    dlq_producer.produce_json(
        topic=dlq_topic,
        key=partition_key,
        value=envelope,
        flush=True,
    )
    logger.warning(f"Routed message (key={partition_key}) to DLQ '{dlq_topic}' ({reason}): {error}")


def process_raw_messages(
    raw_messages: List[Tuple[Optional[str], bytes]],
    session_factory: Callable[[], Session] = SessionLocal,
    dlq_producer: KafkaProducerClient = kafka_producer,
    dlq_topic: Optional[str] = None,
) -> Tuple[int, int]:
    """
    Processes a batch of (message_key, raw_bytes) records idempotently into PostgreSQL.
    CRITICAL: Invokes EventService.ingest_event(..., emit_outbox=False) to prevent infinite loops.
    Returns (ingested_or_dedup_count, dlq_count).
    """
    settings = get_settings()
    target_dlq = dlq_topic or settings.KAFKA_DLQ_TOPIC
    processed = 0
    dlq_count = 0

    db: Session = session_factory()
    try:
        service = EventService(db)
        for msg_key, raw_bytes in raw_messages:
            key_str = msg_key or "unknown"
            raw_text = raw_bytes.decode("utf-8", errors="replace")

            try:
                parsed: Dict[str, Any] = json.loads(raw_text)
            except (json.JSONDecodeError, ValueError) as exc:
                _send_to_dlq(dlq_producer, target_dlq, key_str, "invalid_json", str(exc), raw_text)
                dlq_count += 1
                continue

            try:
                dto = EventCreate.model_validate(parsed)
            except ValidationError as exc:
                _send_to_dlq(dlq_producer, target_dlq, key_str, "validation_error", str(exc), parsed)
                dlq_count += 1
                continue

            try:
                # CRITICAL: emit_outbox=False avoids re-emitting into cdp.events.raw outbox loop
                service.ingest_event(dto, emit_outbox=False)
                processed += 1
            except HTTPException as exc:
                # Non-retryable domain failures (404 missing customer or 409 conflicting payload) -> DLQ
                _send_to_dlq(
                    dlq_producer,
                    target_dlq,
                    str(dto.customer_id),
                    f"http_{exc.status_code}",
                    str(exc.detail),
                    parsed,
                )
                dlq_count += 1
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()

    return processed, dlq_count


def run_consumer(
    group_id: str = "cdp-postgres-sink",
    batch_size: int = 50,
    poll_timeout: float = 1.0,
    max_messages: Optional[int] = None,
    idle_exit_seconds: Optional[float] = None,
) -> Tuple[int, int]:
    """Subscribes to cdp.events.raw, sinks events to PostgreSQL, and commits offsets post-commit."""
    settings = get_settings()
    consumer = Consumer(
        {
            "bootstrap.servers": settings.KAFKA_BOOTSTRAP_SERVERS,
            "group.id": group_id,
            "enable.auto.commit": False,
            "auto.offset.reset": "earliest",
        }
    )
    consumer.subscribe([settings.KAFKA_EVENTS_TOPIC])

    total_processed = 0
    total_dlq = 0
    last_activity = time.monotonic()

    try:
        while True:
            remaining = None if max_messages is None else max(1, max_messages - (total_processed + total_dlq))
            fetch_count = batch_size if remaining is None else min(batch_size, remaining)
            msgs = consumer.consume(num_messages=fetch_count, timeout=poll_timeout)

            valid_batch: List[Tuple[Optional[str], bytes]] = []
            for m in msgs:
                if m is None:
                    continue
                if m.error():
                    if m.error().code() == KafkaError._PARTITION_EOF:
                        continue
                    logger.error(f"Kafka consumer error: {m.error()}")
                    continue
                m_key = m.key().decode("utf-8", errors="replace") if m.key() else None
                m_val = m.value() or b""
                valid_batch.append((m_key, m_val))

            if valid_batch:
                last_activity = time.monotonic()
                processed, dlq_count = process_raw_messages(valid_batch)
                consumer.commit(asynchronous=False)
                total_processed += processed
                total_dlq += dlq_count
                logger.info(
                    f"Consumer committed batch: processed={processed}, dlq={dlq_count}, "
                    f"cumulative={total_processed + total_dlq}"
                )
            elif idle_exit_seconds is not None and (time.monotonic() - last_activity) >= idle_exit_seconds:
                logger.info(f"Consumer idle for {idle_exit_seconds}s; exiting cleanly.")
                break

            if max_messages is not None and (total_processed + total_dlq) >= max_messages:
                break
    finally:
        consumer.close()

    return total_processed, total_dlq


def main(argv: Optional[list[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Consume cdp.events.raw into PostgreSQL with DLQ support.")
    parser.add_argument("--group-id", type=str, default="cdp-postgres-sink")
    parser.add_argument("--batch-size", type=int, default=50)
    parser.add_argument("--poll-timeout", type=float, default=1.0)
    parser.add_argument("--max-messages", type=int, default=None)
    parser.add_argument("--idle-exit-seconds", type=float, default=None)
    args = parser.parse_args(argv)

    run_consumer(
        group_id=args.group_id,
        batch_size=args.batch_size,
        poll_timeout=args.poll_timeout,
        max_messages=args.max_messages,
        idle_exit_seconds=args.idle_exit_seconds,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
