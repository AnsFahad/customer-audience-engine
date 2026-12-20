"""Transactional Outbox Relay polling unpublished outbox_events and publishing to Kafka/Redpanda."""

import argparse
import sys
import time
from datetime import datetime, timezone
from typing import Callable, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from src.core.database import SessionLocal
from src.core.logging import logger
from src.models.outbox import OutboxEvent
from src.streaming.producer import KafkaProducerClient, kafka_producer


def relay_once(
    db: Session,
    producer: KafkaProducerClient = kafka_producer,
    batch_size: int = 100,
) -> int:
    """
    Polls one batch of unpublished outbox_events, publishes to Kafka keyed by partition_key,
    and stamps published_at cleanly inside the transaction.
    Uses SELECT ... FOR UPDATE SKIP LOCKED on PostgreSQL for multi-relay safety.
    """
    stmt = (
        select(OutboxEvent)
        .where(OutboxEvent.published_at.is_(None))
        .order_by(OutboxEvent.id)
        .limit(batch_size)
    )
    if db.bind is not None and db.bind.dialect.name == "postgresql":
        stmt = stmt.with_for_update(skip_locked=True)

    rows = list(db.execute(stmt).scalars().all())
    if not rows:
        return 0

    published_count = 0
    for row in rows:
        producer.produce_json(
            topic=row.topic,
            key=row.partition_key,
            value=row.payload,
            flush=True,
        )
        row.published_at = datetime.now(timezone.utc)
        published_count += 1

    db.commit()
    logger.info(f"Outbox relay published {published_count} event(s) cleanly.")
    return published_count


def run_relay_loop(
    session_factory: Callable[[], Session] = SessionLocal,
    producer: KafkaProducerClient = kafka_producer,
    batch_size: int = 100,
    poll_interval: float = 1.0,
    once: bool = False,
) -> int:
    """Continuously polls outbox_events until stopped (or runs one cycle when once=True)."""
    total = 0
    while True:
        db = session_factory()
        try:
            count = relay_once(db, producer=producer, batch_size=batch_size)
            total += count
        except Exception as exc:
            db.rollback()
            logger.error(f"Outbox relay cycle failed: {exc}")
            if once:
                raise
        finally:
            db.close()

        if once:
            break
        if count == 0:
            time.sleep(poll_interval)
    return total


def main(argv: Optional[list[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Publish pending outbox_events rows to Kafka/Redpanda.")
    parser.add_argument("--batch-size", type=int, default=100)
    parser.add_argument("--poll-interval", type=float, default=1.0)
    parser.add_argument("--once", action="store_true", help="Run one relay batch and exit.")
    args = parser.parse_args(argv)

    run_relay_loop(
        batch_size=args.batch_size,
        poll_interval=args.poll_interval,
        once=args.once,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
