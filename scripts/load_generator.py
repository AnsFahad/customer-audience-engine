"""High-throughput synthetic load generator for PostgreSQL (COPY), Redpanda (LZ4), Pinot, and DuckDB/Parquet."""

import argparse
import csv
import io
import json
import random
import shutil
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import duckdb
from confluent_kafka import Producer
from sqlalchemy import create_engine, text
from sqlalchemy.pool import NullPool

from src.core.cache import cache_client
from src.core.config import get_settings
from src.core.database import SessionLocal
from src.warehouse.client import LocalParquetWarehouseClient
from src.warehouse.etl_pipeline import run_batch_scoring_pipeline

CITIES = ["bengaluru", "mumbai", "delhi", "hyderabad", "pune", "chennai"]
CATEGORIES = ["electronics", "fashion", "books", "home"]
EVENT_WEIGHTS: List[Tuple[str, float]] = [
    ("VIEW_PRODUCT", 0.55),
    ("ADD_TO_CART", 0.25),
    ("PURCHASE", 0.12),
    ("EMAIL_OPEN", 0.08),
]

COPY_CHUNK_SIZE = 50_000


def _pick_event_type(rng: random.Random) -> str:
    roll = rng.random()
    acc = 0.0
    for etype, weight in EVENT_WEIGHTS:
        acc += weight
        if roll <= acc:
            return etype
    return "VIEW_PRODUCT"


def _build_kafka_producer(bootstrap_servers: str) -> Producer:
    return Producer(
        {
            "bootstrap.servers": bootstrap_servers,
            "acks": "1",
            "batch.size": 65536,
            "linger.ms": 20,
            "compression.type": "lz4",
            "queue.buffering.max.messages": 500000,
        }
    )


def _produce_safe(producer: Producer, topic: str, key: bytes, value: bytes) -> None:
    """Produces a message while cleanly backing off on librdkafka local queue BufferError."""
    while True:
        try:
            producer.produce(topic, key=key, value=value)
            return
        except BufferError:
            producer.poll(0.1)


def _ensure_partitions_for_days(conn, lookback_days: int = 120) -> None:
    """Ensures PostgreSQL monthly partitions exist covering lookback_days back through next month."""
    if conn.dialect.name != "postgresql":
        return
    now = datetime.now(timezone.utc)
    start_dt = now - timedelta(days=lookback_days + 31)
    cur_y, cur_m = start_dt.year, start_dt.month
    end_y, end_m = (now + timedelta(days=62)).year, (now + timedelta(days=62)).month

    while (cur_y, cur_m) <= (end_y, end_m):
        next_y = cur_y + (cur_m // 12)
        next_m = (cur_m % 12) + 1
        p_name = f"events_{cur_y:04d}_{cur_m:02d}"
        s_iso = datetime(cur_y, cur_m, 1, tzinfo=timezone.utc).isoformat()
        e_iso = datetime(next_y, next_m, 1, tzinfo=timezone.utc).isoformat()
        conn.execute(
            text(
                f"CREATE TABLE IF NOT EXISTS {p_name} PARTITION OF events "
                f"FOR VALUES FROM ('{s_iso}') TO ('{e_iso}')"
            )
        )
        cur_y, cur_m = next_y, next_m
    conn.commit()


def generate_cold_warehouse_events(
    num_warehouse_events: int,
    num_customers: int,
    seed: int = 42,
    clear_existing: bool = True,
) -> Dict[str, object]:
    """Generates millions of cold historical events directly into ZSTD Hive-partitioned Parquet via DuckDB."""
    t0 = time.perf_counter()
    wh = LocalParquetWarehouseClient()
    if clear_existing and wh.base_dir.exists():
        shutil.rmtree(wh.base_dir)
    wh.events_dir.mkdir(parents=True, exist_ok=True)

    now_naive = datetime.now(timezone.utc).replace(tzinfo=None, microsecond=0)
    cold_end = now_naive - timedelta(days=121)
    cold_start_seconds = 365 * 86400
    max_cid = max(1, num_customers)

    print(
        f"[load_generator] Generating {num_warehouse_events:,} cold Parquet events "
        f"across 365 historical days into {wh.events_dir}..."
    )

    conn = duckdb.connect(database=":memory:")
    try:
        conn.execute("PRAGMA memory_limit='2GB';")
        out_dir = wh.events_dir.as_posix()
        cold_end_str = cold_end.strftime("%Y-%m-%d %H:%M:%S")

        # Generate and stream directly to Hive-partitioned ZSTD Parquet
        copy_sql = f"""
        COPY (
            WITH base AS (
                SELECT
                    i,
                    hash(i + {seed}) AS h1,
                    hash(i * 31 + {seed}) AS h2,
                    hash(i * 131 + {seed}) AS h3
                FROM range(1, {num_warehouse_events + 1}) t(i)
            ),
            typed AS (
                SELECT
                    printf('evt_cold_%d_%08d', {seed}, i) AS event_key,
                    CAST((h1 % {max_cid}) + 1 AS BIGINT) AS customer_id,
                    CASE
                        WHEN (h2 % 100) < 55 THEN 'VIEW_PRODUCT'
                        WHEN (h2 % 100) < 80 THEN 'ADD_TO_CART'
                        WHEN (h2 % 100) < 92 THEN 'PURCHASE'
                        ELSE 'EMAIL_OPEN'
                    END AS event_type,
                    TIMESTAMP '{cold_end_str}' - to_seconds(CAST(h3 % {cold_start_seconds} AS BIGINT)) AS event_timestamp,
                    (['electronics', 'fashion', 'books', 'home'])[CAST((h1 >> 8) % 4 AS INT) + 1] AS category,
                    CASE
                        WHEN (h2 % 100) >= 80 AND (h2 % 100) < 92
                            THEN ROUND(15.0 + CAST((h3 >> 12) % 43500 AS DOUBLE) / 100.0, 2)
                        ELSE 0.0
                    END AS monetary_value,
                    CAST(100 + ((h2 >> 10) % 900) AS INT) AS sku_num
                FROM base
            )
            SELECT
                event_key,
                customer_id,
                event_type,
                event_timestamp,
                category,
                monetary_value,
                printf(
                    '{{"category":"%s","sku":"%s-%03d"}}',
                    category,
                    upper(substr(category, 1, 3)),
                    sku_num
                ) AS event_payload_json,
                strftime(event_timestamp, '%Y-%m-%d') AS dt
            FROM typed
        ) TO '{out_dir}' (
            FORMAT PARQUET,
            COMPRESSION ZSTD,
            PARTITION_BY (dt),
            FILENAME_PATTERN 'part-cold-{{uuid}}',
            OVERWRITE_OR_IGNORE 1
        );
        """
        conn.execute(copy_sql)

        # Measure exact serialized raw JSON bytes across written Parquet files in C++ vectorized scan
        glob_path = f"{out_dir}/dt=*/part-cold-*.parquet"
        raw_rows = conn.execute(
            f"""
            SELECT
                filename,
                SUM(
                    octet_length(
                        CAST(
                            to_json(
                                struct_pack(
                                    event_key := event_key,
                                    customer_id := customer_id,
                                    event_type := event_type,
                                    event_timestamp := event_timestamp,
                                    category := category,
                                    monetary_value := monetary_value,
                                    event_payload_json := event_payload_json
                                )
                            ) AS BLOB
                        )
                    )
                ) AS raw_bytes
            FROM read_parquet('{glob_path}', filename=true)
            GROUP BY filename
            """
        ).fetchall()
    finally:
        conn.close()

    raw_bytes_by_file: Dict[str, int] = {}
    for fname, rb in raw_rows:
        p = Path(fname)
        raw_bytes_by_file[f"{p.parent.name}/{p.name}"] = int(rb or 0)

    meta = wh._load_meta()
    meta["raw_bytes_by_file"] = raw_bytes_by_file
    meta["raw_bytes"] = sum(raw_bytes_by_file.values())
    wh._save_meta(meta)

    st = wh.get_status()
    elapsed = round(time.perf_counter() - t0, 2)
    print(
        f"[load_generator] Cold Parquet archive ready in {elapsed}s: "
        f"{st['total_archived_rows']:,} rows across {st['partition_count']} partitions, "
        f"{st['compression_multiplier']}x ZSTD compression "
        f"({st['raw_bytes']:,} B -> {st['parquet_bytes']:,} B)"
    )
    return {
        "cold_events_created": st["total_archived_rows"],
        "cold_partitions": st["partition_count"],
        "cold_raw_bytes": st["raw_bytes"],
        "cold_parquet_bytes": st["parquet_bytes"],
        "cold_compression_ratio": st["compression_multiplier"],
        "cold_elapsed_seconds": elapsed,
    }


def generate_direct(
    num_customers: int,
    num_events: int,
    warehouse_events: int = 0,
    seed: int = 42,
    publish_kafka: bool = True,
    run_warehouse_etl: bool = True,
) -> dict:
    """Bulk-loads customers and events via PostgreSQL COPY, streams to Redpanda, and runs Warehouse ETL."""
    rng = random.Random(seed)
    settings = get_settings()
    db_url = settings.DIRECT_DATABASE_URL or settings.DATABASE_URL
    engine = create_engine(db_url, poolclass=NullPool)
    now = datetime.now(timezone.utc)
    now_iso = now.isoformat()

    t0 = time.perf_counter()
    print("[load_generator] Resetting PostgreSQL tables and preparing monthly partitions...")
    with engine.begin() as conn:
        if conn.dialect.name != "postgresql":
            raise RuntimeError("Direct bulk loader requires a PostgreSQL connection URL.")
        conn.execute(
            text(
                "TRUNCATE TABLE outbox_events, campaign_audience, campaigns, "
                "event_dedup_keys, events, customers RESTART IDENTITY CASCADE"
            )
        )
        _ensure_partitions_for_days(conn, lookback_days=120)

    # Flush Redis cache so post-load queries see fresh state
    if settings.REDIS_ENABLED:
        try:
            r_cli = cache_client._get_client()
            if r_cli is not None:
                r_cli.flushdb()
        except Exception:
            pass

    producer: Optional[Producer] = None
    if publish_kafka:
        producer = _build_kafka_producer(settings.KAFKA_BOOTSTRAP_SERVERS)

    # 1. COPY customers in 50,000-row CSV chunks
    t_cust = time.perf_counter()
    print(f"[load_generator] COPY-loading {num_customers:,} customers in {COPY_CHUNK_SIZE:,}-row chunks...")
    customer_cities: List[str] = [""] * (num_customers + 1)

    raw_conn = engine.raw_connection()
    try:
        cur = raw_conn.cursor()
        cust_buf = io.StringIO()
        cust_writer = csv.writer(cust_buf)
        now_ms = int(now.timestamp() * 1000)

        for i in range(1, num_customers + 1):
            city = CITIES[(i - 1) % len(CITIES)]
            customer_cities[i] = city
            consent_email = (i % 4) != 0
            consent_sms = (i % 3) == 0
            created = now - timedelta(days=rng.randint(120, 365))

            cust_writer.writerow(
                [
                    i,
                    f"load.user.{i}@example.com",
                    f"User{i}",
                    "Benchmark",
                    "IN",
                    city,
                    "true" if consent_email else "false",
                    "true" if consent_sms else "false",
                    "0.0000",
                    "0.0000",
                    created.isoformat(),
                    now_iso,
                ]
            )

            if producer is not None:
                c_msg = {
                    "customer_id": i,
                    "city": city,
                    "country": "IN",
                    "consent_email": consent_email,
                    "consent_sms": consent_sms,
                    "buy_score": 0.0,
                    "churn_risk": 0.0,
                    "updated_at_ms": now_ms,
                }
                _produce_safe(
                    producer,
                    settings.KAFKA_CUSTOMERS_TOPIC,
                    str(i).encode("utf-8"),
                    json.dumps(c_msg, separators=(",", ":")).encode("utf-8"),
                )
                if i % 5000 == 0:
                    producer.poll(0)

            if i % COPY_CHUNK_SIZE == 0 or i == num_customers:
                cust_buf.seek(0)
                cur.copy_expert(
                    "COPY customers (id, email, first_name, last_name, country, city, "
                    "consent_email, consent_sms, buy_score, churn_risk, created_at, updated_at) "
                    "FROM STDIN WITH (FORMAT csv)",
                    cust_buf,
                )
                raw_conn.commit()
                cust_buf.seek(0)
                cust_buf.truncate(0)

        cur.execute(
            "SELECT setval(pg_get_serial_sequence('customers', 'id'), "
            "COALESCE((SELECT MAX(id) FROM customers), 1), true)"
        )
        raw_conn.commit()
        print(f"[load_generator] Customers COPY finished in {time.perf_counter() - t_cust:.2f}s")

        if producer is not None:
            producer.flush(timeout=30.0)

        # 2. COPY events and event_dedup_keys in 50,000-row CSV chunks + stream to Redpanda
        t_evt = time.perf_counter()
        print(f"[load_generator] COPY-loading {num_events:,} behavioral events + dedup keys over 120 days...")
        ev_buf = io.StringIO()
        ev_writer = csv.writer(ev_buf)
        dedup_buf = io.StringIO()
        dedup_writer = csv.writer(dedup_buf)

        for i in range(1, num_events + 1):
            cid = rng.randint(1, max(1, num_customers))
            etype = _pick_event_type(rng)
            cat = CATEGORIES[rng.randrange(len(CATEGORIES))]
            delta_sec = rng.randint(0, 120 * 86400)
            ev_ts = now - timedelta(seconds=delta_sec)
            ev_ts_iso = ev_ts.isoformat()
            val_float = round(rng.uniform(15.0, 450.0), 2) if etype == "PURCHASE" else 0.0
            val_str = f"{val_float:.2f}"
            sku = f"{cat[:3].upper()}-{rng.randint(100, 999)}"
            payload_json = f'{{"category":"{cat}","sku":"{sku}"}}'
            ev_key = f"evt_load_{seed}_{i:08d}"

            ev_writer.writerow(
                [i, ev_key, cid, etype, ev_ts_iso, val_str, payload_json, now_iso]
            )
            dedup_writer.writerow([ev_key, i, ev_ts_iso, now_iso])

            if producer is not None:
                kafka_msg = {
                    "event_key": ev_key,
                    "customer_id": cid,
                    "event_type": etype,
                    "event_timestamp": ev_ts_iso,
                    "event_timestamp_ms": int(ev_ts.timestamp() * 1000),
                    "category": cat,
                    "monetary_value": val_float,
                    "city": customer_cities[cid],
                    "event_payload": {"category": cat, "sku": sku},
                    "event_payload_json": payload_json,
                }
                _produce_safe(
                    producer,
                    settings.KAFKA_EVENTS_TOPIC,
                    str(cid).encode("utf-8"),
                    json.dumps(kafka_msg, separators=(",", ":")).encode("utf-8"),
                )
                if i % 5000 == 0:
                    producer.poll(0)

            if i % COPY_CHUNK_SIZE == 0 or i == num_events:
                ev_buf.seek(0)
                cur.copy_expert(
                    "COPY events (id, event_key, customer_id, event_type, event_timestamp, "
                    "monetary_value, event_payload, created_at) FROM STDIN WITH (FORMAT csv)",
                    ev_buf,
                )
                dedup_buf.seek(0)
                cur.copy_expert(
                    "COPY event_dedup_keys (event_key, event_id, event_timestamp, created_at) "
                    "FROM STDIN WITH (FORMAT csv)",
                    dedup_buf,
                )
                raw_conn.commit()
                ev_buf.seek(0)
                ev_buf.truncate(0)
                dedup_buf.seek(0)
                dedup_buf.truncate(0)

        cur.execute(
            "SELECT setval(pg_get_serial_sequence('events', 'id'), "
            "COALESCE((SELECT MAX(id) FROM events), 1), true)"
        )
        raw_conn.commit()
        cur.close()
        print(f"[load_generator] Events COPY finished in {time.perf_counter() - t_evt:.2f}s")
    finally:
        raw_conn.close()

    if producer is not None:
        t_flush = time.perf_counter()
        print("[load_generator] Flushing Redpanda producer...")
        remaining = producer.flush(timeout=180.0)
        print(f"[load_generator] Redpanda flush finished in {time.perf_counter() - t_flush:.2f}s (remaining={remaining})")

    # 3. Cold historical Parquet generation (if requested) + Warehouse ETL + Reverse-ETL
    cold_summary = None
    if warehouse_events > 0:
        cold_summary = generate_cold_warehouse_events(
            num_warehouse_events=warehouse_events,
            num_customers=num_customers,
            seed=seed,
            clear_existing=True,
        )
    elif run_warehouse_etl:
        # Clear prior warehouse runs when doing a fresh full load without cold events
        wh = LocalParquetWarehouseClient()
        if wh.base_dir.exists():
            shutil.rmtree(wh.base_dir)

    etl_summary = None
    if run_warehouse_etl:
        print("[load_generator] Running Warehouse offload, DuckDB scoring, and Reverse-ETL...")
        with SessionLocal() as db:
            etl_summary = run_batch_scoring_pipeline(db, emit_outbox=False)

    elapsed = round(time.perf_counter() - t0, 2)
    engine.dispose()
    summary = {
        "mode": "direct",
        "customers_created": num_customers,
        "events_created": num_events,
        "warehouse_events_created": warehouse_events,
        "kafka_published": publish_kafka,
        "elapsed_seconds": elapsed,
        "cold_summary": cold_summary,
        "etl_summary": etl_summary,
    }
    print(f"[load_generator] Done in {elapsed}s: {json.dumps(summary)}")
    return summary


def generate_kafka_stream(num_customers: int, num_events: int, seed: int = 42) -> dict:
    """Streams synthetic events through Redpanda producer to benchmark Kafka ingestion throughput."""
    rng = random.Random(seed)
    settings = get_settings()
    now = datetime.now(timezone.utc)
    producer = _build_kafka_producer(settings.KAFKA_BOOTSTRAP_SERVERS)

    t0 = time.perf_counter()
    for i in range(1, num_events + 1):
        cid = rng.randint(1, max(1, num_customers))
        etype = _pick_event_type(rng)
        cat = CATEGORIES[rng.randrange(len(CATEGORIES))]
        city = CITIES[cid % len(CITIES)]
        ev_ts = now - timedelta(seconds=rng.randint(0, 120 * 86400))
        val = round(rng.uniform(15.0, 450.0), 2) if etype == "PURCHASE" else 0.0
        sku = f"{cat[:3].upper()}-{rng.randint(100, 999)}"
        payload_json = f'{{"category":"{cat}","sku":"{sku}"}}'
        kafka_msg = {
            "event_key": f"evt_kafka_{seed}_{int(t0)}_{i:08d}",
            "customer_id": cid,
            "event_type": etype,
            "event_timestamp": ev_ts.isoformat(),
            "event_timestamp_ms": int(ev_ts.timestamp() * 1000),
            "category": cat,
            "monetary_value": val,
            "city": city,
            "event_payload": {"category": cat, "sku": sku},
            "event_payload_json": payload_json,
        }
        _produce_safe(
            producer,
            settings.KAFKA_EVENTS_TOPIC,
            str(cid).encode("utf-8"),
            json.dumps(kafka_msg, separators=(",", ":")).encode("utf-8"),
        )
        if i % 5000 == 0:
            producer.poll(0)

    producer.flush(timeout=120.0)
    elapsed = max(0.001, time.perf_counter() - t0)
    throughput = round(num_events / elapsed, 2)
    result = {
        "mode": "kafka",
        "events_streamed": num_events,
        "elapsed_seconds": round(elapsed, 3),
        "throughput_events_per_sec": throughput,
    }
    print(f"[load_generator] Kafka stream benchmark: {json.dumps(result)}")
    return result


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="High-throughput CDP load generator for Postgres COPY, Redpanda LZ4, Pinot, and DuckDB Parquet."
    )
    parser.add_argument("--customers", type=int, default=10000)
    parser.add_argument("--events", type=int, default=100000)
    parser.add_argument(
        "--warehouse-events",
        type=int,
        default=0,
        help="Optional cold historical events generated directly into Hive-partitioned Parquet via DuckDB.",
    )
    parser.add_argument("--mode", choices=["direct", "kafka"], default="direct")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--no-kafka", action="store_true", help="Skip Redpanda publishing in direct mode.")
    parser.add_argument("--no-etl", action="store_true", help="Skip Warehouse ETL in direct mode.")
    args = parser.parse_args(argv)

    if args.mode == "direct":
        generate_direct(
            num_customers=args.customers,
            num_events=args.events,
            warehouse_events=args.warehouse_events,
            seed=args.seed,
            publish_kafka=not args.no_kafka,
            run_warehouse_etl=not args.no_etl,
        )
    else:
        generate_kafka_stream(
            num_customers=args.customers,
            num_events=args.events,
            seed=args.seed,
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
