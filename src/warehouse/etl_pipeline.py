"""Batch Warehouse Offload, Columnar RFM/ML Scoring, and Reverse-ETL Sync Pipeline."""

import argparse
import json
import sys
import time
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any, Dict, List, Optional

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from src.core.config import get_settings
from src.core.database import SessionLocal
from src.core.logging import logger
from src.models.customer import Customer
from src.models.event import Event
from src.models.outbox import OutboxEvent
from src.warehouse.client import WarehouseClient, get_warehouse_client

BATCH_UPDATE_CHUNK_SIZE = 1000


def run_batch_scoring_pipeline(
    db: Session,
    warehouse: Optional[WarehouseClient] = None,
    emit_outbox: bool = False,
    skip_offload: bool = False,
) -> Dict[str, Any]:
    """
    Executes the 3-stage hybrid warehouse ETL & Reverse-ETL cycle:
    1. Offload events from PostgreSQL -> Warehouse (date-partitioned Parquet or Snowflake).
    2. Compute buy_score and churn_risk inside the analytical warehouse.
    3. Bulk Reverse-ETL scores back into customers in chunks of 1,000.
    """
    start = time.perf_counter()
    wh = warehouse or get_warehouse_client()
    settings = get_settings()

    # 1. Offload events from OLTP database to Warehouse via Core column streaming
    t_offload = time.perf_counter()
    if skip_offload:
        offload_stats = wh.offload_events([])
    else:
        offload_payload: List[Dict[str, Any]] = []
        last_id = 0
        chunk_size = 100_000
        while True:
            rows = db.execute(
                select(
                    Event.id,
                    Event.event_key,
                    Event.customer_id,
                    Event.event_type,
                    Event.event_timestamp,
                    Event.monetary_value,
                    Event.event_payload,
                )
                .where(Event.id > last_id)
                .order_by(Event.id)
                .limit(chunk_size)
            ).all()
            if not rows:
                break
            for row in rows:
                payload = row.event_payload or {}
                offload_payload.append(
                    {
                        "event_key": row.event_key,
                        "customer_id": row.customer_id,
                        "event_type": row.event_type,
                        "event_timestamp": row.event_timestamp,
                        "category": payload.get("category", "") if isinstance(payload, dict) else "",
                        "monetary_value": float(row.monetary_value),
                        "event_payload_json": json.dumps(payload, sort_keys=True, separators=(",", ":")),
                    }
                )
            last_id = rows[-1].id
            if len(rows) < chunk_size:
                break
        offload_stats = wh.offload_events(offload_payload)
    offload_ms = round((time.perf_counter() - t_offload) * 1000.0, 2)

    # 2. Batch RFM & ML Scoring inside Warehouse
    t_score = time.perf_counter()
    scores = wh.compute_customer_ml_scores()
    scoring_ms = round((time.perf_counter() - t_score) * 1000.0, 2)
    scored_by_id = {s["customer_id"]: s for s in scores}

    # 3. Bulk Reverse-ETL into slim Customer table in chunks of 1,000
    t_rev = time.perf_counter()
    now = datetime.now(timezone.utc)
    if not scored_by_id:
        customer_rows = []
    elif emit_outbox:
        customer_rows = db.execute(
            select(Customer.id, Customer.city, Customer.country, Customer.consent_email, Customer.consent_sms)
        ).all()
    else:
        customer_rows = db.execute(select(Customer.id)).all()

    update_mappings: List[Dict[str, Any]] = []
    outbox_rows: List[OutboxEvent] = []

    for cust in customer_rows:
        score = scored_by_id.get(cust.id)
        if score is None:
            continue
        buy_dec = Decimal(str(round(score["buy_score"], 4))).quantize(Decimal("0.0001"))
        churn_dec = Decimal(str(round(score["churn_risk"], 4))).quantize(Decimal("0.0001"))
        scored_at = score.get("scored_at") or now

        update_mappings.append(
            {
                "id": cust.id,
                "buy_score": buy_dec,
                "churn_risk": churn_dec,
                "scores_updated_at": scored_at,
            }
        )

        if emit_outbox:
            updated_utc = (
                scored_at.replace(tzinfo=timezone.utc)
                if scored_at.tzinfo is None
                else scored_at.astimezone(timezone.utc)
            )
            outbox_rows.append(
                OutboxEvent(
                    topic=settings.KAFKA_CUSTOMERS_TOPIC,
                    partition_key=str(cust.id),
                    payload={
                        "customer_id": cust.id,
                        "city": cust.city.strip().lower() if cust.city else "",
                        "country": cust.country,
                        "consent_email": bool(cust.consent_email),
                        "consent_sms": bool(cust.consent_sms),
                        "buy_score": float(buy_dec),
                        "churn_risk": float(churn_dec),
                        "updated_at_ms": int(updated_utc.timestamp() * 1000),
                    },
                )
            )

    is_pg = (
        getattr(getattr(db, "bind", None), "dialect", None) is not None
        and db.bind.dialect.name == "postgresql"
    )
    if is_pg and update_mappings:
        pg_chunk = 10_000
        unnest_sql = text(
            """
            UPDATE customers AS c
            SET buy_score = v.buy_score,
                churn_risk = v.churn_risk,
                scores_updated_at = v.scores_updated_at
            FROM UNNEST(
                CAST(:ids AS BIGINT[]),
                CAST(:buys AS NUMERIC(5, 4)[]),
                CAST(:churns AS NUMERIC(5, 4)[]),
                CAST(:ts AS TIMESTAMPTZ[])
            ) AS v(id, buy_score, churn_risk, scores_updated_at)
            WHERE c.id = v.id
            """
        )
        for i in range(0, len(update_mappings), pg_chunk):
            batch = update_mappings[i : i + pg_chunk]
            db.execute(
                unnest_sql,
                {
                    "ids": [m["id"] for m in batch],
                    "buys": [m["buy_score"] for m in batch],
                    "churns": [m["churn_risk"] for m in batch],
                    "ts": [m["scores_updated_at"] for m in batch],
                },
            )
    else:
        for i in range(0, len(update_mappings), BATCH_UPDATE_CHUNK_SIZE):
            db.bulk_update_mappings(Customer, update_mappings[i : i + BATCH_UPDATE_CHUNK_SIZE])

    if outbox_rows:
        db.add_all(outbox_rows)

    db.commit()
    reverse_etl_ms = round((time.perf_counter() - t_rev) * 1000.0, 2)
    wh.record_scoring_run(customers_scored=len(update_mappings), scored_at=now)

    duration_ms = round((time.perf_counter() - start) * 1000.0, 2)
    summary = {
        "rows_offloaded": int(offload_stats["rows_offloaded"]),
        "total_archived_rows": int(offload_stats.get("total_archived_rows") or 0),
        "customers_scored": len(update_mappings),
        "compression_ratio": float(offload_stats["compression_ratio"]),
        "raw_bytes": int(offload_stats["raw_bytes"]),
        "parquet_bytes": int(offload_stats["parquet_bytes"]),
        "partition_count": int(offload_stats["partition_count"]),
        "offload_ms": offload_ms,
        "scoring_ms": scoring_ms,
        "reverse_etl_ms": reverse_etl_ms,
        "duration_ms": duration_ms,
        "warehouse_mode": wh.mode,
    }
    logger.info(f"Warehouse ETL + Reverse-ETL finished: {summary}")
    return summary


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Run warehouse offload, ML scoring, and Reverse-ETL.")
    parser.add_argument(
        "--emit-outbox",
        action="store_true",
        help="Also emit updated customer ML scores to outbox_events.",
    )
    args = parser.parse_args(argv)

    db = SessionLocal()
    try:
        result = run_batch_scoring_pipeline(db, emit_outbox=args.emit_outbox)
        print(json.dumps(result, indent=2))
    finally:
        db.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
