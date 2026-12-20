# Customer Audience Engine — 3-Tier Hybrid CDP Architecture

An enterprise-grade Customer Data & Audience Segmentation Engine combining **hot OLTP (PostgreSQL 16 + PgBouncer + Redis)**, **streaming real-time OLAP (Redpanda + Apache Pinot)**, and **historical columnar batch ML scoring + Reverse-ETL (DuckDB/Parquet & Snowflake)**.

---

## 1. The 4-Billion-Row PostgreSQL Problem

Single-database monoliths collapse once behavioral event logs scale into the billions:

- **Storage & Index Working-Set Explosion:** Based on real measured PostgreSQL 16 storage on 1M rows (`155.59 B/event` heap + `198.62 B/event` across composite, expression, and JSONB GIN indexes = **`354.21 B/event`**, or **`471.83 B/event`** including `event_dedup_keys`), storing **4 billion events** in a single PostgreSQL table consumes **~1.29 TiB** (**~1.72 TiB** with global dedup keys). Keeping hot index pages (~740 GiB of indexes) resident in RAM forces expensive terabyte-class RDS instances running 24/7.
- **Row-by-Row Retention Bloat (`DELETE`):** Deleting 100M expired events/month generates massive dead tuples (`n_dead_tup`), saturating autovacuum IOPS and causing table bloat and transaction-ID wraparound risk.
- **HTAP Contention:** Scanning 90-day windows with `DISTINCT COUNT` or `GROUP BY` on PostgreSQL evicts hot OLTP buffer pages and starves concurrent checkout/consent writes.

**How this 3-tier architecture solves it:**
1. **PostgreSQL stays slim** (only active profiles, GDPR/CCPA consent, active campaigns, recent monthly range partitions dropped via instant O(1) `DROP TABLE`, and Reverse-ETL ML scores).
2. **Apache Pinot streams directly from Redpanda** to answer sub-second distinct reach queries (`Theta Sketch SET_DIFF`) and live conversion funnels (`Star-Tree`) without touching Postgres.
3. **DuckDB/Parquet (or Snowflake) archives historical data** at **`14.74x`** compression vs raw JSON (`16.05 B/event` = **`~59.80 GiB`** total for 4 billion events), computes batch ML scores (`buy_score`, `churn_risk`), and syncs scores back into Postgres via bulk Reverse-ETL.

---

## 2. 3-Tier Hybrid Architecture

```mermaid
flowchart LR
    API["FastAPI API Gateway"] -->|"Sync OLTP & Outbox"| PgB["PgBouncer :6432"]
    PgB --> PG["PostgreSQL 16 (Partitioned OLTP + Reverse-ETL Scores)"]
    API -->|"Cache-Aside & Fast-Path Dedup"| Redis["Redis 7 (allkeys-lru)"]
    API -->|"POST /events/async (202)"| RP["Redpanda / Kafka :19092"]
    PG -->|Outbox Relay SKIP LOCKED| RP
    RP -->|"cdp.events.raw + cdp.customers.updates"| Pinot["Apache Pinot 1.2.0 (Star-Tree + Theta Sketch + Full Upsert)"]
    API -->|Sub-Second OLAP| Pinot
    RP -->|"Consumer Sink (emit_outbox=False)"| PgB
    PG -->|"Offload & Drop Old Partitions"| WH["DuckDB + ZSTD Parquet / Snowflake"]
    WH -->|Bulk Reverse-ETL Scores| PG
```

---

## 3. Engine Responsibilities & Trade-Offs

| Component | Role in System | What Breaks If You Remove It |
|---|---|---|
| **PostgreSQL 16 (Monthly Range Partitioned)** | Authoritative ACID system of record for profiles, consent, materialized `campaign_audience`, `event_dedup_keys`, and `outbox_events`. | Loses transactional consent suppression, global idempotency guarantees, and zero-dual-write outbox durability. |
| **PgBouncer (`transaction` pooling)** | Multiplexes up to 200 concurrent API/worker connections onto 20 Postgres backends cleanly (with `NullPool` in SQLAlchemy). | High FastAPI concurrency + background consumers exhaust Postgres connection slots and memory. |
| **Redis 7 (`allkeys-lru`)** | Read-through `POST /segments/preview` cache (`segment:preview:<sha256>`) and 24h fast-path event deduplication (`event:idem:<key>`). | Repeated dashboard/retry queries hit Postgres directly; graceful degradation prevents outages if Redis stops. |
| **Redpanda (`cdp.events.raw`, `cdp.customers.updates`, `cdp.events.dlq`)** | Kafka-compatible streaming bus decoupling `POST /events/async` (`202 Accepted`) and Outbox Relay fan-out, with DLQ for poison pills. | Backpressure during traffic bursts hits Postgres synchronously; Pinot and Postgres lose guaranteed ordered fan-out. |
| **Apache Pinot 1.2.0** | Real-time OLAP with dynamic Star-Tree indexes, `DISTINCTCOUNTTHETASKETCH(..., 'SET_DIFF($1, $2)')` reach estimation, and `FULL` Upsert customer state. | Distinct customer reach + funnel queries over millions/billions of live events stall Postgres OLTP traffic. |
| **DuckDB + ZSTD Parquet / Snowflake** | Cheap columnar cold archive, batch RFM/ML scoring (`buy_score`, `churn_risk`), and PostgreSQL `UNNEST` Reverse-ETL (`bulk_update_mappings` on SQLite). | Postgres either keeps multi-year cold history (TBs) or loses predictive scoring when old partitions are dropped. |

---

## 4. Verified Multi-Engine Benchmark Results (100k Customers / 1M Live Events / 11M Archive Events)

Measured live against the Docker Compose stack (`100,000` customers and `1,000,000` live behavioral events in PostgreSQL `16.16` + Apache Pinot `1.2.0`, plus `11,000,000` total historical + hot events across `487` ZSTD Parquet partitions via DuckDB `local_parquet` — full `EXPLAIN (ANALYZE, BUFFERS)` plans and disk numbers in [docs/benchmark-report.md](docs/benchmark-report.md)):

| Tier / Engine | Workload | Measured p50 | Measured p95 | Improvement / Outcome |
|---|---|---:|---:|---|
| PostgreSQL 16 (No Indexes) | Multi-rule `EXISTS`/`NOT EXISTS` segmentation (`1,000,000` rows) | 153.43 ms | 188.85 ms | Sequential scan baseline (`318.5 ms` cold single-run EXPLAIN) |
| PostgreSQL 16 (Partitioned + Indexed) | Same query (`enable_indexscan=on`) | **3.67 ms** | **4.53 ms** | **41.81x faster** + partition pruning (`Subplans Removed: 5–6`) |
| Redis 7 (`allkeys-lru`) | `POST /api/v1/segments/preview` (`MISS` -> `HIT`, 30 runs) | 144.33 ms -> **2.54 ms** | 205.52 ms -> **3.84 ms** | **56.82x faster** read-through hit |
| Apache Pinot 1.2.0 (`Theta Sketch`) | 20 concurrent threads (60 reqs) over `1,000,000` docs | **1899.77 ms** E2E (Pinot: `98.0 ms`) | **2850.36 ms** E2E (Pinot: `692.0 ms`) | Reach: `6,295` vs. `6,313` exact Postgres (`0.29%` variance); E2E reflects 20-thread local single-worker FastAPI queueing |
| Apache Pinot 1.2.0 (Funnel) | 20 concurrent threads (60 reqs) `funnel` over `1,000,000` docs | **1048.6 ms** E2E (Pinot: `19.0 ms`) | **1456.82 ms** E2E | Pinot server p50: `19.0 ms` under 20 concurrent threads (Star-Tree indexed) |
| DuckDB + ZSTD Parquet | Offload 1M (`31.18 s`) + Score 11M (**`1.01 s`**) + Reverse-ETL 100k (`3.28 s`) | `35,509.13 ms` total | — | **14.74x** compression (`2.424 GiB` raw JSON -> `168.39 MiB` ZSTD Parquet) |
| PostgreSQL Partition Lifecycle | Instant `DROP TABLE IF EXISTS events_2020_01` | **8.32 ms** | — | `n_dead_tup = 0` (zero vacuum bloat) |

---

## 5. 4-Billion-Row Extrapolation & Capacity Math

Using exact on-disk byte measurements captured from `pg_table_size` / `pg_indexes_size` (1M PostgreSQL rows across 10 monthly partitions) and `data/warehouse/events` (`11,000,000` ZSTD Parquet rows across 487 daily partitions):

| Storage / Working-Set Component | Measured at Benchmark Scale | Measured Bytes / Row | Projected at **4,000,000,000 Events** | Architectural Implication |
|---|---|---:|---:|---|
| PostgreSQL `events` Heap (`pg_table_size`) | `148.38 MiB` (1M rows) | `155.59 B/event` | **579.62 GiB** (`0.57 TiB`) | Heavy heap growth if retained unbounded |
| PostgreSQL `events` Indexes (Composite + Expr + GIN) | `189.42 MiB` (1M rows) | `198.62 B/event` | **739.93 GiB** (`0.72 TiB`) | **Indexes exceed heap by 27.7%**; active B-Tree/GIN working set requires **128–256 GiB+ RAM** |
| PostgreSQL `events` Combined (`events` table total) | `337.80 MiB` (1M rows) | `354.21 B/event` | **1,319.55 GiB** (`1.29 TiB`) | Partitioned rolling 90-day hot window (~25%) caps OLTP `events` at **~330 GiB** |
| PostgreSQL `events` + `event_dedup_keys` | `449.97 MiB` (1M rows) | `471.83 B/event` | **1,757.69 GiB** (`1.72 TiB`) | Dedup table is only kept for recent hot/replay window |
| **DuckDB / Snowflake ZSTD Parquet Warehouse** | `168.39 MiB` (11M rows; `15.55 B/row` cold) | **`16.05 B/event`** | **59.80 GiB** (`0.058 TiB`) | **22.07x smaller** than PostgreSQL `events` (**29.40x** incl. dedup) -> under **`$2/month` on S3** |

> **Why Hybrid Scales Linearly:** Dropping old monthly PostgreSQL partitions takes **`8.32 ms`** (`DROP TABLE`) with zero dead tuples, capping PostgreSQL RAM and disk to the hot operational window while DuckDB / Snowflake scans the multi-year columnar Parquet archive in seconds (`1,007.9 ms` for `11M` rows) and writes compact ML scores (`437.37 B/customer` in `customers`) back via `UNNEST` batches (`3.28 s` for `100k` customers).

---

## 6. 4-Billion-Row Cloud Unit Economics (Why 3-Tier Beats Sharded PostgreSQL)

Extrapolating directly from measured bytes/row (`354.21 B/event` Postgres `events` table+indexes, `236.64 B/event` raw JSON, `16.05 B/event` compressed ZSTD Parquet at **14.74x** compression):

- **4B Events Storage Comparison:**
  - **Sharded PostgreSQL Monolith:** `4B × 354.21 B` = **`1,319.55 GiB` (`1.29 TiB`)** minimum (`1,757.69 GiB` / `1.72 TiB` with `event_dedup_keys`), requiring **~2,200–2,800 GB** Multi-AZ `gp3` once 1.5x–2x WAL/vacuum/index headroom is provisioned.
  - **Compressed Cold Archive (Parquet / Snowflake):** `4B × 236.64 B` = **`881.5 GiB` raw JSON** -> **`59.80 GiB` (`~64.2 GB`)** ZSTD Parquet at `14.74x` compression (**22.07x smaller** than Postgres `events`).

| Cost Driver (AWS `us-east-1` Est.) | Naive Sharded Multi-AZ RDS PostgreSQL | 3-Tier Hybrid Architecture (Slim PG + Cold Parquet/Snowflake) |
|---|---|---|
| **Hot/Operational Storage** | `2,200–2,800 GB` Multi-AZ `gp3` @ `$0.23/GB-mo` -> **`$506–$644/mo`** | 60-day hot Postgres partition window (`~220 GiB` + `customers`/`campaigns`, `~350 GB` Multi-AZ `gp3`) -> **`~$81/mo`** |
| **Operational DB Compute** | 2–4 Multi-AZ `db.r5.4xlarge` (`128 GiB` RAM each) @ `$2,920/mo` 24/7 to keep `~740 GiB` indexes warm -> **`$5,840–$11,680/mo`** | 1× `db.r6g.large`–`db.r6g.xlarge` Multi-AZ (`16–32 GiB` RAM) + Redis 7 LRU cache -> **`~$275–$620/mo`** |
| **Cold Warehouse Storage (4B rows)** | Stored inside RDS `gp3` above | `59.80 GiB` (`0.06 TB`) S3 / Snowflake storage @ `$23–$40/TB-mo` -> **`$1.50–$2.50/mo`** |
| **Analytical / Scoring Compute** | Contends directly with OLTP RDS instances above | Snowflake `X-Small` (`AUTO_SUSPEND=60`, `@ $2/credit`, ~30 min/day) or DuckDB worker -> **`~$30–$60/mo`** |
| **Real-Time OLAP (Optional)** | Slow `COUNT(DISTINCT)` scans on read replicas | `PINOT_ENABLED=False` (`$0`) for SMB; enabled (`~$400–$800/mo`) only for high-QPS enterprise streams |
| **Estimated Monthly Total** | **`~$6,346–$12,324 / mo`** (`$76k–$148k / yr`) | **`~$388–$764 / mo`** (Pinot gated off) · **`~$788–$1,564 / mo`** (Enterprise Pinot ON) |

---

## 7. Production Hardening, Failure Modes & Trade-Offs

| Area | Failure Mode / Constraint | Production Mitigation & Architectural Trade-Off |
|---|---|---|
| **Cold-Tier GDPR / DPDP Erasure** | Parquet files (`dt=YYYY-MM-DD`) are immutable; rewriting whole partitions per deletion causes write amplification. | Use Snowflake micro-partition `DELETE` (`EVENTS_HISTORICAL`) or Apache Iceberg delete files on S3, paired with per-customer KMS crypto-shredding so PII is unrecoverable immediately (`local_parquet` dev mode relies on partition drops). |
| **Pinot Upsert Memory Bounds** | `FULL` upsert (`customers_realtime`) retains key-to-location maps in memory, scaling linearly with cardinality. | Feature-flag Pinot off (`PINOT_ENABLED=False`) for smaller tenants to save compute; use off-heap/RocksDB-backed upsert metadata, retention TTL, and tiered S3 storage above 100M+ keys. |
| **End-to-End Idempotency** | Retries and at-least-once Kafka delivery can duplicate counts across OLTP, streaming OLAP, and warehouse layers. | Postgres enforces `event_dedup_keys` (`PK(event_key)`) + Redis `event:idem:<event_key>` (24h); consumer sets `emit_outbox=False`; Snowflake uses `MERGE INTO ... ON event_key`; Pinot prioritizes sub-second Theta Sketch cardinality (`±~1%`) over exact deduplication. |
| **Partial-Failure Recovery** | Redpanda outage, poison-pill JSON payloads, or mid-run Reverse-ETL failures can drop or stall events. | Sync writes buffer safely in `outbox_events` and drain via `SKIP LOCKED` (`src/streaming/outbox_relay.py`); bad records route to `cdp.events.dlq`; `UNNEST` Reverse-ETL and `warehouse_jobs` are idempotent and safely retryable. |
| **Observability SLIs** | Silent queue buildup or stale cache hides lag before users notice broken segments or dashboards. | Alert on `outbox_events` unpublished depth (`published_at IS NULL`), `cdp-postgres-sink` consumer lag, live Pinot `ingestion_lag_ms` (`GET /api/v1/health` & `/funnel`), and Redis `X-Cache` hit ratio / `X-Query-Time-Ms` p95. |

---

## 8. 5-Minute Local Quickstart

```powershell
# 1. Start PostgreSQL 16, PgBouncer, Redis 7, Redpanda, Zookeeper & Apache Pinot
docker compose up -d

# 2. Install Python dependencies inside .venv
.\.venv\Scripts\python -m pip install -r requirements.txt

# 3. Configure environment for full 3-tier Docker stack
$env:DATABASE_URL="postgresql+psycopg2://cdp:cdp_pass@localhost:6432/cdp_engine"
$env:DIRECT_DATABASE_URL="postgresql+psycopg2://cdp:cdp_pass@localhost:5432/cdp_engine"
$env:USE_PGBOUNCER="True"
$env:REDIS_ENABLED="True"
$env:KAFKA_ENABLED="True"
$env:PINOT_ENABLED="True"
$env:WAREHOUSE_MODE="local_parquet"

# 4. Run Alembic migrations & bootstrap Pinot REALTIME tables
.\.venv\Scripts\python -m alembic upgrade head
.\.venv\Scripts\python -m scripts.setup_pinot

# 5. Seed 100k customers + 1M live events (PG + Pinot) + 10M cold Parquet events
#    (For a quick 10-second smoke test, omit --warehouse-events and use --customers 5000 --events 50000)
.\.venv\Scripts\python -m scripts.load_generator --customers 100000 --events 1000000 --warehouse-events 10000000 --mode direct --seed 42

# Note for 8 GB RAM laptops: set Pinot JAVA_OPTS to "-Xms256m -Xmx768m" in docker-compose.yml (default is "-Xms512m -Xmx1536m").

# 6. Start FastAPI + Interactive 4-Tab Dashboard (http://localhost:8000)
.\.venv\Scripts\python -m uvicorn src.main:app --host 127.0.0.1 --port 8000
```

Background workers when running live async/outbox flows:
```powershell
.\.venv\Scripts\python -m src.streaming.outbox_relay
.\.venv\Scripts\python -m src.streaming.consumer
.\.venv\Scripts\python -m scripts.manage_partitions create-partitions --months-ahead 3
.\.venv\Scripts\python -m scripts.manage_partitions drop-old-partitions --keep-months 3
```

---

## 9. 30-Second Switch to Live Snowflake Trial

1. Install optional Snowflake connector (kept separate from `requirements.txt` for clean Windows `pyarrow` resolution):
   ```powershell
   .\.venv\Scripts\python -m pip install -r requirements-snowflake.txt
   ```
2. Provision warehouse & tables in Snowflake using [infra/snowflake/ddl.sql](infra/snowflake/ddl.sql) (`cdp_batch_wh` with `AUTO_SUSPEND = 60`, `EVENTS_HISTORICAL` clustered by `(event_date, customer_id)`, and `CUSTOMER_ML_SCORES`).
3. Flip environment variables and trigger ETL:
   ```powershell
   $env:WAREHOUSE_MODE="snowflake"
   $env:SNOWFLAKE_ACCOUNT="<account>"
   $env:SNOWFLAKE_USER="<user>"
   $env:SNOWFLAKE_PASSWORD="<password>"
   $env:SNOWFLAKE_DATABASE="<database>"
   .\.venv\Scripts\python -m src.warehouse.etl_pipeline
   ```

---

## 10. Automated Testing

Verified with **59/59 passing tests** across OLTP, caching, streaming, and warehouse tiers:

```powershell
# SQLite (default isolated test runner, no Docker required)
.\.venv\Scripts\python -m pytest --cov=src --cov-report=term-missing -v

# Live PostgreSQL via PgBouncer
$env:TEST_DATABASE_URL="postgresql+psycopg2://cdp:cdp_pass@localhost:6432/cdp_engine"
.\.venv\Scripts\python -m pytest --cov=src --cov-report=term-missing -v
```
