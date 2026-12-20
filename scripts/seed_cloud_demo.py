"""Idempotent cloud demo initializer for Render / Neon / Upstash $0 deployments.

Safely populates realistic starter profiles, behavioral events, campaigns, sandbox
workspace keys, and DuckDB ZSTD Parquet warehouse files ONLY when tables or
ephemeral warehouse storage are empty—never overwriting existing data.
"""

import argparse
import csv
import io
import random
import time
from datetime import datetime, timedelta, timezone
from typing import List, Tuple

from sqlalchemy import create_engine, func, select, text
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import NullPool

from src.core.auth import get_or_create_default_sandbox_workspace
from src.core.config import get_settings
from src.core.logging import logger
from src.models.campaign import Campaign
from src.models.customer import Customer
from src.models.event import Event
from src.models.event_dedup_key import EventDedupKey
from src.models.saas import Destination
from src.schemas.campaign import CampaignCreate
from src.schemas.segment import SegmentPreviewRequest
from src.services.campaign_service import CampaignService
from src.warehouse.client import LocalParquetWarehouseClient
from src.warehouse.etl_pipeline import run_batch_scoring_pipeline

CITIES = ["bengaluru", "mumbai", "delhi", "hyderabad", "pune", "chennai"]
CATEGORIES = ["electronics", "fashion", "books", "home"]
FIRST_NAMES = ["Aarav", "Ananya", "Vikram", "Priya", "Rohan", "Neha", "Kabir", "Meera", "Aditya", "Kavya"]
LAST_NAMES = ["Nair", "Rao", "Sharma", "Verma", "Patel", "Menon", "Iyer", "Kapoor", "Joshi", "Reddy"]
EVENT_WEIGHTS: List[Tuple[str, float]] = [
    ("VIEW_PRODUCT", 0.55),
    ("ADD_TO_CART", 0.25),
    ("PURCHASE", 0.12),
    ("EMAIL_OPEN", 0.08),
]


def _pick_event_type(rng: random.Random) -> str:
    roll = rng.random()
    acc = 0.0
    for etype, weight in EVENT_WEIGHTS:
        acc += weight
        if roll <= acc:
            return etype
    return "VIEW_PRODUCT"


def _ensure_pg_partitions(conn, lookback_days: int = 120) -> None:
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


def seed_cloud_demo(
    db: Session,
    num_customers: int = 5000,
    num_events: int = 40000,
    seed: int = 42,
) -> dict:
    """Seeds initial customers/events/campaigns if empty and rebuilds Parquet scores if missing."""
    t0 = time.perf_counter()
    ws = get_or_create_default_sandbox_workspace(db)
    existing_customers = db.execute(select(func.count(Customer.id))).scalar() or 0
    seeded_new = False

    if existing_customers == 0:
        seeded_new = True
        rng = random.Random(seed)
        now = datetime.now(timezone.utc)
        now_iso = now.isoformat()
        is_pg = db.bind is not None and db.bind.dialect.name == "postgresql"

        if is_pg:
            with db.bind.connect() as part_conn:
                _ensure_pg_partitions(part_conn, lookback_days=120)

            raw_conn = db.bind.raw_connection()
            try:
                cur = raw_conn.cursor()
                cust_buf = io.StringIO()
                cust_writer = csv.writer(cust_buf)
                for i in range(1, num_customers + 1):
                    fname = FIRST_NAMES[(i - 1) % len(FIRST_NAMES)]
                    lname = LAST_NAMES[((i - 1) // len(FIRST_NAMES)) % len(LAST_NAMES)]
                    city = CITIES[(i - 1) % len(CITIES)]
                    consent_email = (i % 4) != 0
                    consent_sms = (i % 3) == 0
                    created = now - timedelta(days=rng.randint(30, 180))
                    cust_writer.writerow(
                        [
                            i,
                            f"{fname.lower()}.{lname.lower()}.{i}@cloud-demo.in",
                            fname,
                            lname,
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
                cust_buf.seek(0)
                cur.copy_expert(
                    "COPY customers (id, email, first_name, last_name, country, city, "
                    "consent_email, consent_sms, buy_score, churn_risk, created_at, updated_at) "
                    "FROM STDIN WITH (FORMAT csv)",
                    cust_buf,
                )
                cur.execute(
                    "SELECT setval(pg_get_serial_sequence('customers', 'id'), "
                    "COALESCE((SELECT MAX(id) FROM customers), 1), true)"
                )

                ev_buf = io.StringIO()
                ev_writer = csv.writer(ev_buf)
                dedup_buf = io.StringIO()
                dedup_writer = csv.writer(dedup_buf)
                for i in range(1, num_events + 1):
                    cid = rng.randint(1, num_customers)
                    etype = _pick_event_type(rng)
                    cat = CATEGORIES[rng.randrange(len(CATEGORIES))]
                    ev_ts = now - timedelta(seconds=rng.randint(0, 90 * 86400))
                    ev_ts_iso = ev_ts.isoformat()
                    val_str = f"{round(rng.uniform(19.0, 390.0), 2):.2f}" if etype == "PURCHASE" else "0.00"
                    sku = f"{cat[:3].upper()}-{rng.randint(100, 999)}"
                    ev_key = f"evt_cloud_{seed}_{i:07d}"
                    ev_writer.writerow(
                        [i, ev_key, cid, etype, ev_ts_iso, val_str, f'{{"category":"{cat}","sku":"{sku}"}}', now_iso]
                    )
                    dedup_writer.writerow([ev_key, i, ev_ts_iso, now_iso])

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
                cur.execute(
                    "SELECT setval(pg_get_serial_sequence('events', 'id'), "
                    "COALESCE((SELECT MAX(id) FROM events), 1), true)"
                )
                raw_conn.commit()
                cur.close()
            finally:
                raw_conn.close()
        else:
            cust_rows = []
            for i in range(1, num_customers + 1):
                fname = FIRST_NAMES[(i - 1) % len(FIRST_NAMES)]
                lname = LAST_NAMES[((i - 1) // len(FIRST_NAMES)) % len(LAST_NAMES)]
                cust_rows.append(
                    {
                        "id": i,
                        "email": f"{fname.lower()}.{lname.lower()}.{i}@cloud-demo.in",
                        "first_name": fname,
                        "last_name": lname,
                        "country": "IN",
                        "city": CITIES[(i - 1) % len(CITIES)],
                        "consent_email": (i % 4) != 0,
                        "consent_sms": (i % 3) == 0,
                        "created_at": now - timedelta(days=rng.randint(30, 180)),
                        "updated_at": now,
                    }
                )
            db.bulk_insert_mappings(Customer, cust_rows)
            ev_rows = []
            dedup_rows = []
            for i in range(1, num_events + 1):
                cid = rng.randint(1, num_customers)
                etype = _pick_event_type(rng)
                cat = CATEGORIES[rng.randrange(len(CATEGORIES))]
                ev_ts = now - timedelta(seconds=rng.randint(0, 90 * 86400))
                ev_key = f"evt_cloud_{seed}_{i:07d}"
                ev_rows.append(
                    {
                        "id": i,
                        "event_key": ev_key,
                        "customer_id": cid,
                        "event_type": etype,
                        "event_timestamp": ev_ts,
                        "monetary_value": round(rng.uniform(19.0, 390.0), 2) if etype == "PURCHASE" else 0.0,
                        "event_payload": {"category": cat, "sku": f"{cat[:3].upper()}-{rng.randint(100, 999)}"},
                        "created_at": now,
                    }
                )
                dedup_rows.append(
                    {
                        "event_key": ev_key,
                        "event_id": i,
                        "event_timestamp": ev_ts,
                        "created_at": now,
                    }
                )
            db.bulk_insert_mappings(Event, ev_rows)
            db.bulk_insert_mappings(EventDedupKey, dedup_rows)
            db.commit()

        # Seed 2 sample campaigns and 1 sandbox webhook destination
        existing_camps = db.execute(select(func.count(Campaign.id))).scalar() or 0
        if existing_camps == 0:
            camp_svc = CampaignService(db)
            camp_svc.create_campaign_with_audience(
                CampaignCreate(
                    name="Bengaluru Electronics Cart Recovery",
                    description="Cloud demo: consented Bengaluru viewers/cart-adders excluding 14d buyers",
                    segment_rules=SegmentPreviewRequest(
                        city="bengaluru",
                        product_category="electronics",
                        activity_days=30,
                        exclude_purchase_days=14,
                        require_marketing_consent=True,
                    ),
                )
            )
            camp_svc.create_campaign_with_audience(
                CampaignCreate(
                    name="Mumbai High-Intent Fashion",
                    description="Cloud demo: consented Mumbai fashion shoppers",
                    segment_rules=SegmentPreviewRequest(
                        city="mumbai",
                        product_category="fashion",
                        activity_days=30,
                        exclude_purchase_days=14,
                        require_marketing_consent=True,
                    ),
                )
            )

        existing_dest = db.execute(select(func.count(Destination.id))).scalar() or 0
        if existing_dest == 0:
            db.add(
                Destination(
                    workspace_id=ws.id,
                    name="Sandbox Marketing Webhook",
                    kind="webhook",
                    endpoint_url="mock://webhook.pulsestack.local/audiences",
                    is_active=True,
                    config={"mode": "cloud_demo"},
                )
            )
            db.commit()

    # Rebuild local Parquet warehouse scores if disk is fresh/ephemeral
    wh = LocalParquetWarehouseClient()
    wh_status = wh.get_status()
    warehouse_rebuilt = False
    if wh_status["total_archived_rows"] == 0:
        total_events_now = db.execute(select(func.count(Event.id))).scalar() or 0
        if total_events_now > 0:
            run_batch_scoring_pipeline(db, warehouse=wh, emit_outbox=False)
            warehouse_rebuilt = True

    elapsed = round(time.perf_counter() - t0, 2)
    final_customers = db.execute(select(func.count(Customer.id))).scalar() or 0
    return {
        "seeded_new": seeded_new,
        "warehouse_rebuilt": warehouse_rebuilt,
        "customers_total": final_customers,
        "elapsed_seconds": elapsed,
    }


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Idempotently seed cloud demo data if DB/warehouse is empty.")
    parser.add_argument("--customers", type=int, default=5000)
    parser.add_argument("--events", type=int, default=40000)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args(argv)

    settings = get_settings()
    db_url = (
        settings.DATABASE_URL
        if settings.DATABASE_URL.startswith("sqlite")
        else (settings.DIRECT_DATABASE_URL or settings.DATABASE_URL)
    )
    connect_args = {"check_same_thread": False} if db_url.startswith("sqlite") else {}
    engine = create_engine(db_url, poolclass=NullPool, connect_args=connect_args)
    SessionFactory = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    db = SessionFactory()
    try:
        summary = seed_cloud_demo(
            db,
            num_customers=args.customers,
            num_events=args.events,
            seed=args.seed,
        )
        logger.info(f"Cloud demo initialization complete: {summary}")
        print(summary)
    finally:
        db.close()
        engine.dispose()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
