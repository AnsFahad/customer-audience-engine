# PulseStack CDP — Real-Time Customer Audience & Reverse-ETL Engine

**An end-to-end, 3-tier Hybrid Customer Data Platform (CDP) and full-stack SaaS control plane** combining **sub-5ms operational segmentation (PostgreSQL 16 + PgBouncer + Redis 7)**, **real-time streaming analytics (Redpanda + Apache Pinot)**, **columnar cold storage + ML propensity scoring (DuckDB ZSTD Parquet / Snowflake)**, and a **Next.js 16 + TypeScript commercial UI**.

![Python](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-0.115+-009688?logo=fastapi&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-16.5_App_Router-000000?logo=nextdotjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16_Partitioned-4169E1?logo=postgresql&logoColor=white)
![Apache Pinot](https://img.shields.io/badge/Apache_Pinot-1.2.0_OLAP-E25A1C)
![Tests](https://img.shields.io/badge/Tests-63%2F63_Passing_(SQLite_%26_PG)-22C55E)

---

### At a Glance (Verified Benchmark Highlights)

| Impact Metric | Measured Result | Engineering Mechanism |
|---|---|---|
| **SQL Segmentation Speedup** | **41.81x faster** (`153.43 ms` -> **`3.67 ms` p50**) | Monthly PG 16 range partitioning + composite/expression `EXISTS`/`NOT EXISTS` indexes |
| **Redis Segment Cache** | **56.82x faster** (`144.33 ms` -> **`2.54 ms` p50**) | Read-through `segment:preview:<sha256>` cache + instant write invalidation |
| **Cold Warehouse Compression** | **14.74x smaller** (`2.424 GiB` -> **`168.39 MiB`**) | Hive-partitioned ZSTD Parquet (`11M` rows in `1.01 s` DuckDB ML scoring) |
| **Real-Time Streaming Accuracy** | **`0.211%` variance** (`6,148` vs `6,161` exact) | Apache Pinot `DISTINCTCOUNTTHETASKETCH(..., 'SET_DIFF')` + Star-Tree indexes |
| **Cloud Cost Optimization** | **~75%–94% lower TCO** vs. sharded RDS | Slim 60-day hot Postgres + S3/Snowflake cold tier (`<$2.50/mo` for 4B rows) |
| **Reliability & Verification** | **63/63 tests** (SQLite + PG 16) · **87% cov** | 25-thread concurrency storm, Redis pause fallback, DLQ routing & GDPR cascade QA |

---

## 1. What This Project Solves (The 4-Billion-Row PostgreSQL Bottleneck)

Single-database monoliths collapse once behavioral event logs scale into the billions:

- **Storage & Index Working-Set Explosion:** Based on real measured PostgreSQL 16 storage on 1M rows (`155.59 B/event` heap + `198.62 B/event` across composite, expression, and JSONB GIN indexes = **`354.21 B/event`**, or **`471.83 B/event`** including `event_dedup_keys`), storing **4 billion events** in a single PostgreSQL table consumes **~1.29 TiB** (**~1.72 TiB** with global dedup keys). Keeping ~740 GiB of indexes warm in RAM forces expensive terabyte-class RDS instances running 24/7.
- **Row-by-Row Retention Bloat (`DELETE`):** Deleting 100M expired events/month generates massive dead tuples (`n_dead_tup`), saturating autovacuum IOPS and risking transaction-ID wraparound.
- **HTAP Contention:** Scanning 90-day windows with `DISTINCT COUNT` or `GROUP BY` on PostgreSQL evicts hot OLTP buffer pages and starves concurrent checkout and consent writes.

**How PulseStack's 3-Tier Architecture Solves It:**
1. **PostgreSQL 16 Stays Slim:** Stores only active profiles, GDPR/DPDP opt-out consent, materialized `campaign_audience`, recent monthly range partitions (dropped in **`8.32 ms`** via O(1) `DROP TABLE`), and Reverse-ETL ML scores.
2. **Apache Pinot Streams Directly from Redpanda:** Answers sub-second distinct reach queries (`Theta Sketch SET_DIFF`) and live conversion funnels (`Star-Tree`) without touching Postgres.
3. **DuckDB/Parquet (or Snowflake) Archives Cold History:** Compresses behavioral logs **`14.74x`** (`16.05 B/event` = **`~59.80 GiB`** for 4 billion events), computes batch RFM/ML propensity (`buy_score`, `churn_risk`), and syncs traits back into Postgres via `UNNEST` Reverse-ETL.

---

## 2. Full-Stack SaaS Product & Features (`PulseStack CDP`)

Beyond the 3-tier data engine, the repository ships a complete multi-tenant SaaS application in [frontend/](frontend/README.md) (`Next.js 16 App Router`, `TypeScript`, `Tailwind CSS`, `shadcn/ui`, `Framer Motion`) with **Obsidian Dark** & **Light** themes:

- **Commercial Landing & Interactive TCO Estimator (`/`):** Live cluster telemetry, interactive segment/funnel/warehouse product tour, and dynamic 4B-row storage/cost calculator.
- **Audience Builder (`/console`):** Real-time Postgres + Redis cache-aside (`X-Cache: HIT|MISS|BYPASS`) segment builder and async campaign launch (`202 Accepted` background materialization).
- **Campaigns & Outbound Activation (`/console/campaigns`):** Keyset-paginated audience inspection, pause/resume controls, CSV export, and outbound webhook/Slack/Meta sync (`POST /api/v1/campaigns/{id}/sync`) that automatically skips `suppressed` opted-out users.
- **Live Streaming Funnels (`/console/realtime`):** Real-time Apache Pinot conversion funnel (`VIEW_PRODUCT -> ADD_TO_CART -> PURCHASE`) with a 100-event Redpanda burst simulator.
- **Propensity Scoring & RFM (`/console/warehouse`):** DuckDB/Snowflake archive telemetry, cohort charts, and async Reverse-ETL scoring job triggers.
- **100k Customer Directory (`/console/customers`):** `after_id` cursor-paginated profile explorer, per-customer timelines, and atomic GDPR opt-out toggle.
- **Developer Integrations, SDK & Metering (`/console/integrations`, `/signup`, `/login`):** Multi-tenant workspace auth (PBKDF2 + HS256 JWT), scoped `pk_live_` / `sk_live_` API keys, 3-line storefront JS SDK (`GET /api/v1/sdk.js`), and idempotent Shopify/Stripe checkout webhooks (`POST /api/v1/webhooks/ecommerce`).

---

## 3. 3-Tier Hybrid Architecture

```mermaid
flowchart LR
    UI["Next.js 16 SaaS UI :3000"] -->|"/api/v1/* Proxy"| API["FastAPI API Gateway :8000"]
    API -->|"Sync OLTP & Outbox"| PgB["PgBouncer :6432"]
    PgB --> PG["PostgreSQL 16 (Partitioned OLTP + Reverse-ETL Scores)"]
    API -->|"Cache-Aside & Fast-Path Dedup"| Redis["Redis 7 (allkeys-lru)"]
    API -->|"POST /events/async (202)"| RP["Redpanda / Kafka :19092"]
    PG -->|Outbox Relay SKIP LOCKED| RP
    RP -->|"cdp.events.raw + cdp.customers.updates"| Pinot["Apache Pinot 1.2.0 (Star-Tree + Theta Sketch + Full Upsert)"]
    API -->|Sub-Second OLAP| Pinot
    RP -->|"Consumer Sink (emit_outbox=False)"| PgB
    PG -->|"Offload & Drop Old Partitions"| WH["DuckDB + ZSTD Parquet / Snowflake"]
    WH -->|Bulk UNNEST Reverse-ETL| PG
```

### Engine Responsibilities & Trade-Offs

| Component | Role in System | What Breaks If You Remove It |
|---|---|---|
| **PostgreSQL 16 (Monthly Range Partitioned)** | Authoritative ACID system of record for profiles, consent, `campaign_audience`, `event_dedup_keys`, and `outbox_events`. | Loses transactional consent suppression, global idempotency guarantees, and zero-dual-write outbox durability. |
| **PgBouncer (`transaction` pooling)** | Multiplexes up to 200 concurrent API/worker connections onto 20 Postgres backends cleanly (with `NullPool` in SQLAlchemy). | High FastAPI concurrency + background consumers exhaust Postgres connection slots and memory. |
| **Redis 7 (`allkeys-lru`)** | Read-through `POST /segments/preview` cache (`segment:preview:<sha256>`) with write invalidation + 24h event deduplication (`event:idem:<key>`). | Repeated queries hit Postgres directly; graceful no-op degradation prevents API outages if Redis goes offline. |
| **Redpanda (`cdp.events.raw`, `cdp.customers.updates`, `cdp.events.dlq`)** | Kafka-compatible streaming bus decoupling `POST /events/async` (`202 Accepted`) and Outbox Relay fan-out, with DLQ for poison pills. | Traffic spikes hit Postgres synchronously; Pinot and Postgres lose guaranteed ordered fan-out. |
| **Apache Pinot 1.2.0** | Real-time OLAP with dynamic Star-Tree indexes, `DISTINCTCOUNTTHETASKETCH(..., 'SET_DIFF')` reach, and `FULL` Upsert customer state. | Distinct customer reach + funnel queries over millions/billions of live events stall Postgres OLTP traffic. |
| **DuckDB + ZSTD Parquet / Snowflake** | Columnar cold archive, batch RFM/ML scoring (`buy_score`, `churn_risk`), and PostgreSQL `UNNEST` Reverse-ETL. | Postgres either keeps multi-year cold history (TBs) or loses predictive scoring when old partitions are dropped. |

---

## 4. Verified Multi-Engine Benchmark Results (100k Customers / 1M Live / 11M Archive)

Measured live against the Docker Compose stack (`100,000` customers and `1,000,000` live events in PostgreSQL `16.16` + Apache Pinot `1.2.0`, plus `11,000,000` archived events across `487` ZSTD Parquet partitions via DuckDB — full `EXPLAIN (ANALYZE, BUFFERS)` plans and disk metrics in [docs/benchmark-report.md](docs/benchmark-report.md)):

| Tier / Engine | Workload | Measured p50 | Measured p95 | Improvement / Outcome |
|---|---|---:|---:|---|
| **PostgreSQL 16 (No Indexes)** | Multi-rule `EXISTS`/`NOT EXISTS` segmentation (`1,000,000` rows) | 153.43 ms | 188.85 ms | Sequential scan baseline (`318.5 ms` cold single-run EXPLAIN) |
| **PostgreSQL 16 (Partitioned + Indexed)** | Same query (`enable_indexscan=on`) | **3.67 ms** | **4.53 ms** | **41.81x faster** + partition pruning (`Subplans Removed: 5–6`) |
| **Redis 7 (`allkeys-lru`)** | `POST /api/v1/segments/preview` (`MISS` -> `HIT`, 30 runs) | 144.33 ms -> **2.54 ms** | 205.52 ms -> **3.84 ms** | **56.82x faster** read-through cache hit |
| **Apache Pinot 1.2.0 (`Theta Sketch`)** | 20 concurrent threads (60 reqs) over `1,000,000` docs | **1899.77 ms** E2E (Pinot: `98.0 ms`) | **2850.36 ms** E2E (Pinot: `692.0 ms`) | Reach: `6,295` vs. `6,313` exact PG (`0.29%` variance; E2E reflects 20-thread local single-worker FastAPI queueing) |
| **Apache Pinot 1.2.0 (`Funnel`)** | 20 concurrent threads (60 reqs) `funnel` over `1,000,000` docs | **1048.6 ms** E2E (Pinot: `19.0 ms`) | **1456.82 ms** E2E | Pinot server p50: `19.0 ms` under 20 concurrent threads (Star-Tree indexed) |
| **DuckDB + ZSTD Parquet** | Offload 1M (`31.18 s`) + Score 11M (**`1.01 s`**) + Reverse-ETL 100k (`3.28 s`) | `35,509.13 ms` total | — | **14.74x** compression (`2.424 GiB` raw JSON -> `168.39 MiB` ZSTD Parquet) |
| **PostgreSQL Partition Lifecycle** | Instant `DROP TABLE IF EXISTS events_2020_01` | **8.32 ms** | — | `n_dead_tup = 0` (zero autovacuum bloat) |

---

## 5. 4-Billion-Row Extrapolation & Cloud Unit Economics

Using exact on-disk byte measurements captured from `pg_table_size` / `pg_indexes_size` (1M PostgreSQL rows across 10 monthly partitions) and `data/warehouse/events` (`11,000,000` ZSTD Parquet rows):

| Storage / Working-Set Component | Measured at Benchmark Scale | Bytes / Row | Projected at **4,000,000,000 Events** | Architectural Implication |
|---|---|---:|---:|---|
| PostgreSQL `events` Heap | `148.38 MiB` (1M rows) | `155.59 B/event` | **579.62 GiB** (`0.57 TiB`) | Heavy heap growth if retained unbounded |
| PostgreSQL `events` Indexes (Composite + Expr + GIN) | `189.42 MiB` (1M rows) | `198.62 B/event` | **739.93 GiB** (`0.72 TiB`) | **Indexes exceed heap by 27.7%**; active working set requires **128–256 GiB+ RAM** |
| PostgreSQL `events` Combined | `337.80 MiB` (1M rows) | `354.21 B/event` | **1,319.55 GiB** (`1.29 TiB`) | Rolling 90-day hot window (~25%) caps OLTP `events` at **~330 GiB** |
| PostgreSQL `events` + `event_dedup_keys` | `449.97 MiB` (1M rows) | `471.83 B/event` | **1,757.69 GiB** (`1.72 TiB`) | Dedup index bounded to active hot/replay window |
| **DuckDB / Snowflake ZSTD Parquet Warehouse** | `168.39 MiB` (11M rows) | **`16.05 B/event`** | **59.80 GiB** (`0.058 TiB`) | **22.07x smaller** than Postgres `events` (**29.40x** incl. dedup) -> under **`$2/month` on S3** |

### Monthly AWS `us-east-1` TCO Comparison (4B Events)

| Cost Driver | Naive Sharded Multi-AZ RDS PostgreSQL | 3-Tier Hybrid Architecture (Slim PG + Cold Parquet/Snowflake) |
|---|---|---|
| **Hot/Operational Storage** | `2,200–2,800 GB` Multi-AZ `gp3` @ `$0.23/GB-mo` -> **`$506–$644/mo`** | 60-day hot Postgres partition window (`~350 GB` Multi-AZ `gp3`) -> **`~$81/mo`** |
| **Operational DB Compute** | 2–4 Multi-AZ `db.r5.4xlarge` (`128 GiB` RAM) @ `$2,920/mo` 24/7 -> **`$5,840–$11,680/mo`** | 1× `db.r6g.large`–`db.r6g.xlarge` Multi-AZ + Redis 7 LRU -> **`~$275–$620/mo`** |
| **Cold Storage (4B rows)** | Stored inside RDS `gp3` above | `59.80 GiB` (`0.06 TB`) S3 / Snowflake @ `$23–$40/TB-mo` -> **`$1.50–$2.50/mo`** |
| **Analytical / Scoring Compute** | Contends directly with OLTP RDS instances | Snowflake `X-Small` (`AUTO_SUSPEND=60`, `@ $2/credit`) or DuckDB worker -> **`~$30–$60/mo`** |
| **Real-Time OLAP (Optional)** | Slow `COUNT(DISTINCT)` scans on read replicas | `PINOT_ENABLED=False` (`$0`) for SMB; enabled (`~$400–$800/mo`) for high-QPS enterprise |
| **Estimated Monthly Total** | **`~$6,346–$12,324 / mo`** (`$76k–$148k / yr`) | **`~$388–$764 / mo`** (Pinot off) · **`~$788–$1,564 / mo`** (Enterprise Pinot ON) |

---

## 6. Production Hardening, Failure Modes & Trade-Offs

| Area | Failure Mode / Constraint | Production Mitigation & Architectural Trade-Off |
|---|---|---|
| **Cold-Tier GDPR / DPDP Erasure** | Parquet files (`dt=YYYY-MM-DD`) are immutable; rewriting whole partitions per deletion causes write amplification. | Use Snowflake micro-partition `DELETE` (`EVENTS_HISTORICAL`) or Apache Iceberg delete files on S3, paired with per-customer KMS crypto-shredding so PII is unrecoverable immediately. |
| **Pinot Upsert Memory Bounds** | `FULL` upsert (`customers_realtime`) retains key-to-location maps in memory, scaling linearly with cardinality. | Feature-flag Pinot off (`PINOT_ENABLED=False`) for smaller tenants; use off-heap/RocksDB upsert metadata, TTL, and tiered S3 storage above 100M+ keys. |
| **End-to-End Idempotency** | Retries and at-least-once Kafka delivery can duplicate counts across OLTP, OLAP, and warehouse layers. | Postgres enforces `event_dedup_keys` (`PK(event_key)`) + Redis `event:idem:<event_key>`; consumer sets `emit_outbox=False`; Snowflake uses `MERGE INTO ... ON event_key`; Pinot prioritizes sub-second Theta Sketch cardinality over exact dedup. |
| **Partial-Failure Recovery** | Redpanda outage, poison-pill JSON payloads, or mid-run Reverse-ETL failures can drop or stall events. | Sync writes buffer safely in `outbox_events` and drain via `SKIP LOCKED` (`src/streaming/outbox_relay.py`); bad payloads route to `cdp.events.dlq`; `UNNEST` Reverse-ETL is idempotent and retryable. |
| **Observability SLIs** | Silent queue buildup or stale cache hides lag before users notice broken segments. | Monitor unpublished `outbox_events` backlog, `cdp-postgres-sink` consumer lag, live Pinot `ingestion_lag_ms` (`GET /api/v1/health` & `/funnel`), and Redis `X-Cache` hit ratio / `X-Query-Time-Ms` p95. |

---

## 7. Quickstart (Full 3-Tier Stack + Next.js SaaS UI)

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

# 6. Start FastAPI Backend (:8000) and Next.js SaaS UI (:3000)
.\.venv\Scripts\python -m uvicorn src.main:app --host 127.0.0.1 --port 8000
cd frontend; npm install; npm run dev
```

Background workers when running live async/outbox flows:
```powershell
.\.venv\Scripts\python -m src.streaming.outbox_relay
.\.venv\Scripts\python -m src.streaming.consumer
.\.venv\Scripts\python -m scripts.manage_partitions create-partitions --months-ahead 3
.\.venv\Scripts\python -m scripts.manage_partitions drop-old-partitions --keep-months 3
```

---

## 8. 30-Second Switch to Live Snowflake Trial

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

## 9. Verification, Testing & Deep-Dive Docs

Verified **63/63 passing automated tests** (`87%` statement coverage) across **both SQLite and live PostgreSQL 16**, plus live stress QA across 25-thread PgBouncer+Pinot storms, Redis outage fallback, Redpanda DLQ routing, and atomic GDPR suppression:

```powershell
# SQLite (default isolated test runner, no Docker required — 63 passed in 13.08s)
.\.venv\Scripts\python -m pytest --cov=src --cov-report=term-missing -v

# Live PostgreSQL 16 (isolated test DB — 63 passed in 25.09s)
docker compose exec postgres psql -U cdp -d cdp_engine -c "CREATE DATABASE cdp_engine_test;"
$env:TEST_DATABASE_URL="postgresql+psycopg2://cdp:cdp_pass@localhost:5432/cdp_engine_test"
.\.venv\Scripts\python -m pytest --cov=src --cov-report=term-missing -v
```

### Deep-Dive Documentation Index
- **[docs/benchmark-report.md](docs/benchmark-report.md)** — Full `EXPLAIN (ANALYZE, BUFFERS)` query plans, disk byte tables, and concurrent Pinot metrics.
- **[docs/api-documentation.md](docs/api-documentation.md)** — REST endpoint contracts (`/api/v1/*`) and idempotency semantics.
- **[docs/architecture.md](docs/architecture.md)** & **[docs/database-design.md](docs/database-design.md)** — Domain modeling, partitioning rationale, and relational schema design.
- **[frontend/README.md](frontend/README.md)** — Next.js 16 App Router console architecture, theming, and Vercel deployment guide.
