# PulseStack CDP — Real-Time Customer Audience & Reverse-ETL Engine

**A 3-tier Hybrid Customer Data Platform (CDP) and multi-tenant SaaS control plane built to solve the 4-billion-row PostgreSQL bottleneck.**

PulseStack collects live behavioral & checkout events, segments consented customers in sub-5 milliseconds, enforces atomic GDPR opt-outs, streams real-time conversion funnels, and compresses multi-year history **14.74x** for batch ML scoring and Reverse-ETL.

![Python](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-0.115+-009688?logo=fastapi&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-16.5_App_Router-000000?logo=nextdotjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16_Partitioned-4169E1?logo=postgresql&logoColor=white)
![Apache Pinot](https://img.shields.io/badge/Apache_Pinot-1.2.0_OLAP-E25A1C)
![Tests](https://img.shields.io/badge/Tests-63%2F63_Passing_(SQLite_%26_PG)-22C55E)

---
> 🌐 **Live Website:** [https://customer-audience-engine.vercel.app](customer-audience-engine.vercel.app)

### At a Glance (Verified Benchmarks)

| Impact Metric | Measured Result | Mechanism |
|---|---|---|
| **SQL Segmentation Speedup** | **41.81x faster** (`153.43 ms` -> **`3.67 ms` p50**) | Monthly PG 16 range partitioning + composite & functional indexes |
| **Redis Read-Through Cache** | **56.82x faster** (`144.33 ms` -> **`2.54 ms` p50**) | `segment:preview:<sha256>` cache-aside + write invalidation |
| **Cold Archive Compression** | **14.74x smaller** (`2.424 GiB` -> **`168.39 MiB`**) | Hive-partitioned ZSTD Parquet (`11M` rows in `1.01 s` DuckDB scoring) |
| **Streaming Sketch Accuracy** | **`0.211%` variance** (`6,148` vs `6,161` exact PG) | Apache Pinot `DISTINCTCOUNTTHETASKETCH(..., 'SET_DIFF')` + Star-Tree |
| **Projected 4B-Row Cloud TCO** | **~75%–94% lower monthly spend** | Slim 60-day Postgres + S3/Snowflake cold tier (`<$2.50/mo` for 4B rows) |
| **Automated & Stress Verification** | **63/63 tests** (SQLite + PG 16) · **87% cov** | 25-thread storm, Redis pause fallback, Redpanda DLQ & GDPR cascade QA |

---

## Contents

- [What it does](#what-it-does)
- [The 4-Billion-Row PostgreSQL problem](#the-4-billion-row-postgresql-problem)
- [Architecture](#architecture)
  - [System overview](#system-overview)
  - [Repository map](#repository-map)
  - [Event ingestion and zero-dual-write outbox](#event-ingestion-and-zero-dual-write-outbox)
  - [GDPR opt-out cascade and cache invalidation](#gdpr-opt-out-cascade-and-cache-invalidation)
  - [Engine responsibilities and trade-offs](#engine-responsibilities-and-trade-offs)
- [Verified multi-engine benchmark results](#verified-multi-engine-benchmark-results)
- [4-Billion-Row extrapolation and cloud unit economics](#4-billion-row-extrapolation-and-cloud-unit-economics)
- [Production hardening, failure modes and trade-offs](#production-hardening-failure-modes-and-trade-offs)
- [Run it](#run-it)
- [Using it](#using-it)
- [Configuration](#configuration)
- [Testing and verification](#testing-and-verification)
- [Project layout](#project-layout)
- [Documentation index](#documentation-index)

---

## What it does

| Area | What you get |
|---|---|
| **Storefront SDK & Webhooks** | 3-line JavaScript tracker (`GET /api/v1/sdk.js` -> `POST /api/v1/collect/track`) and idempotent Shopify/Stripe checkout webhooks (`POST /api/v1/webhooks/ecommerce`) keyed by scoped `pk_live_` / `sk_live_` workspace API keys. |
| **High-Throughput Ingestion** | Sync OLTP path (`POST /api/v1/events`) with Redis 24h fast-path deduplication + global PostgreSQL `event_dedup_keys`, plus an async Kafka-first endpoint (`POST /api/v1/events/async` returning `202 Accepted`) with DLQ isolation (`cdp.events.dlq`). |
| **Sub-5ms Segmentation** | Relational `EXISTS` / `NOT EXISTS` audience queries across partitioned Postgres (`3.67 ms` p50), cached via Redis (`2.54 ms` p50) and invalidated automatically when profiles or events mutate. |
| **Real-Time Streaming OLAP** | Redpanda streams directly into Apache Pinot (`events_realtime`, `customers_realtime`) for sub-second `VIEW_PRODUCT -> ADD_TO_CART -> PURCHASE` funnels (Star-Tree) and distinct reach (`Theta Sketch SET_DIFF`). |
| **Cold Warehouse & Reverse-ETL** | DuckDB + Hive-partitioned ZSTD Parquet (`dt=YYYY-MM-DD`) or Snowflake computes `buy_score`, `churn_risk`, and RFM cohorts, writing traits back into Postgres in `10,000`-row `UNNEST` batches. |
| **Atomic GDPR / DPDP Compliance** | Revoking `consent_email` (`PATCH /api/v1/customers/{id}`) atomically marks active `campaign_audience` rows `suppressed`, invalidates cached previews, and queues a Pinot `FULL` upsert in the same ACID commit. |
| **Campaigns & Destinations** | Background async campaign materialization (`INSERT INTO campaign_audience SELECT ...`), `after_id` keyset pagination across `100k+` rows, CSV export, and outbound webhook/Slack/Meta sync (`POST /api/v1/campaigns/{id}/sync`). |
| **Next.js 16 SaaS Control Plane** | Obsidian Dark & Light console (`frontend/`): landing page + 4B-row TCO estimator, Audience Builder, Campaigns Manager, Live Pinot Funnels, Warehouse RFM, 100k Customer Directory, Integrations/Keys, and Workspace Auth. |

---

## The 4-Billion-Row PostgreSQL problem

Single-database monoliths collapse once behavioral event logs scale into the billions:

- **Storage & Index Working-Set Explosion:** Based on measured PostgreSQL 16 storage on 1M rows (`155.59 B/event` heap + `198.62 B/event` across composite, expression, and JSONB GIN indexes = **`354.21 B/event`**, or **`471.83 B/event`** with `event_dedup_keys`), **4 billion events** consume **`~1.29 TiB`** (**`~1.72 TiB`** with dedup keys). Keeping `~740 GiB` of hot indexes resident in RAM forces expensive terabyte-class RDS nodes running 24/7.
- **Row-by-Row Retention Bloat (`DELETE`):** Deleting 100M expired events/month generates massive dead tuples (`n_dead_tup`), saturating autovacuum IOPS and risking transaction-ID wraparound.
- **HTAP Contention:** Scanning 90-day windows with `COUNT(DISTINCT)` or `GROUP BY` on PostgreSQL evicts hot OLTP buffer pages and starves concurrent checkouts and opt-outs.

**How PulseStack solves it:**
1. **PostgreSQL 16 stays slim** — retains only active profiles, consent, `campaign_audience`, recent monthly range partitions (dropped in **`8.32 ms`** via O(1) `DROP TABLE`), and Reverse-ETL ML scores.
2. **Apache Pinot streams directly from Redpanda** — answers sub-second distinct reach (`Theta Sketch SET_DIFF`) and funnel aggregations (`Star-Tree`) off the operational DB.
3. **DuckDB/Parquet or Snowflake stores multi-year history** — compresses events **`14.74x`** (`16.05 B/event` = **`~59.80 GiB`** for 4B events), computes ML propensity, and syncs compact scores back to Postgres.

---

## Architecture

### System overview

```mermaid
flowchart LR
    UI["Next.js 16 SaaS UI :3000"] -->|"/api/v1/* Proxy"| API["FastAPI Gateway :8000"]

    subgraph tier1["Tier 1 — Hot OLTP, Cache & Compliance"]
        direction TB
        PgB["PgBouncer :6432<br/>Transaction Pool (NullPool)"]
        PG["PostgreSQL 16<br/>Monthly Range Partitions +<br/>Outbox + Consent + ML Scores"]
        Redis["Redis 7 (allkeys-lru)<br/>Segment Cache + 24h Idem"]
        PgB --> PG
    end

    subgraph tier2["Tier 2 — Event Bus & Real-Time OLAP"]
        direction TB
        RP["Redpanda / Kafka :19092<br/>cdp.events.raw · dlq · updates"]
        Relay["Outbox Relay<br/>SKIP LOCKED"]
        Consumer["Postgres Sink Consumer<br/>emit_outbox=False + DLQ"]
        Pinot["Apache Pinot 1.2.0<br/>Star-Tree + Theta Sketch + Full Upsert"]
        Relay --> RP
        RP --> Consumer
        RP --> Pinot
    end

    subgraph tier3["Tier 3 — Cold Warehouse & Reverse-ETL"]
        direction TB
        WH["DuckDB + ZSTD Parquet<br/>or Snowflake X-Small"]
        ETL["Batch ML Scoring +<br/>UNNEST Reverse-ETL"]
        WH --> ETL
    end

    API -->|"Sync OLTP & Outbox"| PgB
    API -->|"Cache-Aside & Dedup"| Redis
    API -->|"POST /events/async (202)"| RP
    PG --> Relay
    Consumer --> PgB
    API -->|"Sub-Second OLAP"| Pinot
    PG -->|"Offload & Drop Old Partitions"| WH
    ETL -->|"Bulk Update Scores"| PG
```

### Repository map

Click any node to jump directly to its implementation on GitHub:

```mermaid
flowchart TD
    subgraph ui["Next.js SaaS Console (frontend/)"]
        ui_landing["Landing & TCO ROI<br/>page.tsx"]
        ui_shell["Console Shell & Theme<br/>console-shell.tsx"]
        ui_studio["Audience Builder<br/>console/page.tsx"]
        ui_camp["Campaigns & Sync<br/>campaigns/page.tsx"]
        ui_rt["Live Pinot Funnels<br/>realtime/page.tsx"]
        ui_wh["Warehouse & RFM<br/>warehouse/page.tsx"]
        ui_cust["100k Cursor Directory<br/>customers/page.tsx"]
        ui_int["SDK, Keys & Webhooks<br/>integrations/page.tsx"]
    end

    subgraph api["FastAPI API Routers (src/api/v1/)"]
        api_main["App Factory & Middleware<br/>main.py"]
        api_seg["Segments API<br/>segments.py"]
        api_evt["Events Sync/Async API<br/>events.py"]
        api_cust["Customers & RFM API<br/>customers.py"]
        api_camp["Campaigns API<br/>campaigns.py"]
        api_ana["Pinot & Warehouse API<br/>analytics.py"]
        api_ing["JS SDK & Webhooks<br/>ingest.py"]
        api_dest["Outbound Activation<br/>destinations.py"]
        api_auth["Workspace Auth & Keys<br/>auth.py"]
    end

    subgraph svc["Services, Cache & Repositories"]
        svc_seg["Segment Service & Repo<br/>segment_repository.py"]
        svc_evt["Event Idempotency Service<br/>event_service.py"]
        svc_cust["Consent Cascade Service<br/>customer_service.py"]
        svc_camp["O(1) SELECT Materializer<br/>campaign_repository.py"]
        core_cache["Resilient Redis Wrapper<br/>cache.py"]
    end

    subgraph data["Streaming, Pinot & Warehouse"]
        st_relay["Outbox Relay<br/>outbox_relay.py"]
        st_cons["Idempotent Sink + DLQ<br/>consumer.py"]
        olap_pinot["Pinot Client (Theta Sketch)<br/>pinot_client.py"]
        wh_client["DuckDB Parquet & Snowflake<br/>client.py"]
        wh_etl["UNNEST Reverse-ETL<br/>etl_pipeline.py"]
        part_cli["Partition Retention CLI<br/>manage_partitions.py"]
    end

    ui_studio --> api_seg
    ui_camp --> api_camp
    ui_camp --> api_dest
    ui_rt --> api_ana
    ui_rt --> api_evt
    ui_wh --> api_ana
    ui_cust --> api_cust
    ui_int --> api_ing
    ui_int --> api_auth
    api_main --> api_seg
    api_main --> api_evt
    api_main --> api_cust
    api_main --> api_camp
    api_main --> api_ana
    api_seg --> svc_seg
    api_seg --> core_cache
    api_evt --> svc_evt
    api_cust --> svc_cust
    api_camp --> svc_camp
    svc_evt --> st_relay
    st_cons --> svc_evt
    api_ana --> olap_pinot
    api_ana --> wh_etl
    wh_etl --> wh_client

    click ui_landing "https://github.com/AnsFahad/customer-audience-engine/blob/main/frontend/src/app/page.tsx"
    click ui_shell "https://github.com/AnsFahad/customer-audience-engine/blob/main/frontend/src/components/console-shell.tsx"
    click ui_studio "https://github.com/AnsFahad/customer-audience-engine/blob/main/frontend/src/app/console/page.tsx"
    click ui_camp "https://github.com/AnsFahad/customer-audience-engine/blob/main/frontend/src/app/console/campaigns/page.tsx"
    click ui_rt "https://github.com/AnsFahad/customer-audience-engine/blob/main/frontend/src/app/console/realtime/page.tsx"
    click ui_wh "https://github.com/AnsFahad/customer-audience-engine/blob/main/frontend/src/app/console/warehouse/page.tsx"
    click ui_cust "https://github.com/AnsFahad/customer-audience-engine/blob/main/frontend/src/app/console/customers/page.tsx"
    click ui_int "https://github.com/AnsFahad/customer-audience-engine/blob/main/frontend/src/app/console/integrations/page.tsx"
    click api_main "https://github.com/AnsFahad/customer-audience-engine/blob/main/src/main.py"
    click api_seg "https://github.com/AnsFahad/customer-audience-engine/blob/main/src/api/v1/segments.py"
    click api_evt "https://github.com/AnsFahad/customer-audience-engine/blob/main/src/api/v1/events.py"
    click api_cust "https://github.com/AnsFahad/customer-audience-engine/blob/main/src/api/v1/customers.py"
    click api_camp "https://github.com/AnsFahad/customer-audience-engine/blob/main/src/api/v1/campaigns.py"
    click api_ana "https://github.com/AnsFahad/customer-audience-engine/blob/main/src/api/v1/analytics.py"
    click api_ing "https://github.com/AnsFahad/customer-audience-engine/blob/main/src/api/v1/ingest.py"
    click api_dest "https://github.com/AnsFahad/customer-audience-engine/blob/main/src/api/v1/destinations.py"
    click api_auth "https://github.com/AnsFahad/customer-audience-engine/blob/main/src/api/v1/auth.py"
    click svc_seg "https://github.com/AnsFahad/customer-audience-engine/blob/main/src/repositories/segment_repository.py"
    click svc_evt "https://github.com/AnsFahad/customer-audience-engine/blob/main/src/services/event_service.py"
    click svc_cust "https://github.com/AnsFahad/customer-audience-engine/blob/main/src/services/customer_service.py"
    click svc_camp "https://github.com/AnsFahad/customer-audience-engine/blob/main/src/repositories/campaign_repository.py"
    click core_cache "https://github.com/AnsFahad/customer-audience-engine/blob/main/src/core/cache.py"
    click st_relay "https://github.com/AnsFahad/customer-audience-engine/blob/main/src/streaming/outbox_relay.py"
    click st_cons "https://github.com/AnsFahad/customer-audience-engine/blob/main/src/streaming/consumer.py"
    click olap_pinot "https://github.com/AnsFahad/customer-audience-engine/blob/main/src/analytics/pinot_client.py"
    click wh_client "https://github.com/AnsFahad/customer-audience-engine/blob/main/src/warehouse/client.py"
    click wh_etl "https://github.com/AnsFahad/customer-audience-engine/blob/main/src/warehouse/etl_pipeline.py"
    click part_cli "https://github.com/AnsFahad/customer-audience-engine/blob/main/scripts/manage_partitions.py"
```

### Event ingestion and zero-dual-write outbox

```mermaid
sequenceDiagram
    autonumber
    actor C as Client / Shopify / SDK
    participant A as FastAPI API
    participant R as Redis 7 (Idempotency)
    participant PG as Postgres 16 (Partitioned)
    participant RP as Redpanda (cdp.events.raw)
    participant W as Consumer / Outbox Relay
    participant P as Apache Pinot

    alt Sync Event / SDK / Webhook (zero dual-write)
        C->>A: POST /events or /collect/track or /webhooks/ecommerce
        A->>R: GET event:idem:<key>
        alt Duplicate retry with same hash
            R-->>A: Cached Event JSON -> 200 OK
        else Payload mismatch on same key
            R-->>A: Hash conflict -> 409 Conflict
        else Cache miss
            A->>PG: BEGIN: INSERT events + event_dedup_keys + outbox_events -> COMMIT
            A->>R: SETEX event:idem:<key> (24h) + invalidate segment:preview:*
            A-->>C: 201 Created / 202 Accepted
            W->>PG: SELECT ... FOR UPDATE SKIP LOCKED (outbox_events)
            W->>RP: Publish Pinot envelope + stamp published_at
            RP->>P: Ingest into events_realtime (Star-Tree)
        end
    else High-Throughput Async Burst
        C->>A: POST /events/async
        A->>R: Check event:idem:<key>
        A->>RP: Produce keyed by customer_id
        A-->>C: 202 Accepted
        RP->>P: Stream directly to events_realtime
        RP->>W: Batch consume (cdp-postgres-sink)
        alt Valid payload
            W->>PG: EventService.ingest_event(..., emit_outbox=False)
        else Malformed JSON / Schema / 404 / 409
            W->>RP: Route poison pill to cdp.events.dlq
        end
    end
```

### GDPR opt-out cascade and cache invalidation

```mermaid
flowchart LR
    Opt["PATCH /api/v1/customers/:id<br/>(consent_email = false)"] --> Cust
    subgraph tx_acid["Single Postgres ACID Commit"]
        Cust["Update customers.consent_email = false"]
        Supp["UPDATE campaign_audience<br/>SET status = 'suppressed'<br/>WHERE status = 'qualified'"]
        Out["INSERT INTO outbox_events<br/>(topic = 'cdp.customers.updates')"]
        Cust --> Supp --> Out
    end
    tx_acid --> Cache["Redis SCAN + DELETE<br/>segment:preview:* (instant invalidation)"]
    tx_acid --> Relay["Outbox Relay -> Redpanda"]
    Relay --> PinotUpsert["Pinot customers_realtime<br/>FULL Upsert (consent_email = false)"]
```

### Engine responsibilities and trade-offs

| Component | Role in System | What Breaks If You Remove It |
|---|---|---|
| **PostgreSQL 16 (Monthly Range Partitioned)** | Authoritative ACID system of record for profiles, consent, materialized `campaign_audience`, `event_dedup_keys`, and `outbox_events`. | Loses transactional consent suppression, global idempotency guarantees, and zero-dual-write outbox durability. |
| **PgBouncer (`transaction` pooling)** | Multiplexes up to 200 concurrent API/worker connections onto 20 Postgres backends cleanly (with `NullPool` in SQLAlchemy). | High FastAPI concurrency + background consumers exhaust Postgres connection slots and memory. |
| **Redis 7 (`allkeys-lru`)** | Read-through `POST /segments/preview` cache (`segment:preview:<sha256>`) with write invalidation and 24h event deduplication (`event:idem:<key>`). | Repeated queries hit Postgres directly; graceful degradation prevents outages if Redis stops. |
| **Redpanda (`cdp.events.raw`, `cdp.customers.updates`, `cdp.events.dlq`)** | Kafka-compatible streaming bus decoupling `POST /events/async` (`202 Accepted`) and Outbox Relay fan-out, with DLQ for poison pills. | Backpressure hits Postgres synchronously; Pinot and Postgres lose guaranteed ordered fan-out. |
| **Apache Pinot 1.2.0** | Real-time OLAP with dynamic Star-Tree indexes, `DISTINCTCOUNTTHETASKETCH(..., 'SET_DIFF($1, $2)')` reach estimation, and `FULL` Upsert customer state. | Distinct customer reach + funnel queries over millions/billions of live events stall Postgres OLTP traffic. |
| **DuckDB + ZSTD Parquet / Snowflake** | Columnar cold archive, batch RFM/ML scoring (`buy_score`, `churn_risk`), and PostgreSQL `UNNEST` Reverse-ETL (`bulk_update_mappings` on SQLite). | Postgres either keeps multi-year cold history (TBs) or loses predictive scoring when old partitions are dropped. |

---

## Verified multi-engine benchmark results

Measured live against the Docker Compose stack (`100,000` customers and `1,000,000` live behavioral events in PostgreSQL `16.16` + Apache Pinot `1.2.0`, plus `11,000,000` total historical + hot events across `487` ZSTD Parquet partitions via DuckDB `local_parquet` — full `EXPLAIN (ANALYZE, BUFFERS)` plans and disk numbers in [docs/benchmark-report.md](docs/benchmark-report.md)):

| Tier / Engine | Workload | Measured p50 | Measured p95 | Improvement / Outcome |
|---|---|---:|---:|---|
| **PostgreSQL 16 (No Indexes)** | Multi-rule `EXISTS`/`NOT EXISTS` segmentation (`1,000,000` rows) | 153.43 ms | 188.85 ms | Sequential scan baseline (`318.5 ms` cold single-run EXPLAIN) |
| **PostgreSQL 16 (Partitioned + Indexed)** | Same query (`enable_indexscan=on`) | **3.67 ms** | **4.53 ms** | **41.81x faster** + partition pruning (`Subplans Removed: 5–6`) |
| **Redis 7 (`allkeys-lru`)** | `POST /api/v1/segments/preview` (`MISS` -> `HIT`, 30 runs) | 144.33 ms -> **2.54 ms** | 205.52 ms -> **3.84 ms** | **56.82x faster** read-through hit |
| **Apache Pinot 1.2.0 (`Theta Sketch`)** | 20 concurrent threads (60 reqs) over `1,000,000` docs | **1899.77 ms** E2E (Pinot: `98.0 ms`) | **2850.36 ms** E2E (Pinot: `692.0 ms`) | Reach: `6,295` vs. `6,313` exact Postgres (`0.29%` variance); E2E reflects 20-thread local single-worker FastAPI queueing |
| **Apache Pinot 1.2.0 (`Funnel`)** | 20 concurrent threads (60 reqs) `funnel` over `1,000,000` docs | **1048.6 ms** E2E (Pinot: `19.0 ms`) | **1456.82 ms** E2E | Pinot server p50: `19.0 ms` under 20 concurrent threads (Star-Tree indexed) |
| **DuckDB + ZSTD Parquet** | Offload 1M (`31.18 s`) + Score 11M (**`1.01 s`**) + Reverse-ETL 100k (`3.28 s`) | `35,509.13 ms` total | — | **14.74x** compression (`2.424 GiB` raw JSON -> `168.39 MiB` ZSTD Parquet) |
| **PostgreSQL Partition Lifecycle** | Instant `DROP TABLE IF EXISTS events_2020_01` | **8.32 ms** | — | `n_dead_tup = 0` (zero vacuum bloat) |

---

## 4-Billion-Row extrapolation and cloud unit economics

Using exact on-disk byte measurements captured from `pg_table_size` / `pg_indexes_size` (1M PostgreSQL rows across 10 monthly partitions) and `data/warehouse/events` (`11,000,000` ZSTD Parquet rows across 487 daily partitions):

| Storage / Working-Set Component | Measured at Benchmark Scale | Bytes / Row | Projected at **4,000,000,000 Events** | Architectural Implication |
|---|---|---:|---:|---|
| PostgreSQL `events` Heap (`pg_table_size`) | `148.38 MiB` (1M rows) | `155.59 B/event` | **579.62 GiB** (`0.57 TiB`) | Heavy heap growth if retained unbounded |
| PostgreSQL `events` Indexes (Composite + Expr + GIN) | `189.42 MiB` (1M rows) | `198.62 B/event` | **739.93 GiB** (`0.72 TiB`) | **Indexes exceed heap by 27.7%**; active B-Tree/GIN working set requires **128–256 GiB+ RAM** |
| PostgreSQL `events` Combined (`events` table total) | `337.80 MiB` (1M rows) | `354.21 B/event` | **1,319.55 GiB** (`1.29 TiB`) | Rolling 90-day hot window (~25%) caps OLTP `events` at **~330 GiB** |
| PostgreSQL `events` + `event_dedup_keys` | `449.97 MiB` (1M rows) | `471.83 B/event` | **1,757.69 GiB** (`1.72 TiB`) | Dedup table is only kept for recent hot/replay window |
| **DuckDB / Snowflake ZSTD Parquet Warehouse** | `168.39 MiB` (11M rows; `15.55 B/row` cold) | **`16.05 B/event`** | **59.80 GiB** (`0.058 TiB`) | **22.07x smaller** than PostgreSQL `events` (**29.40x** incl. dedup) -> under **`$2/month` on S3** |

### Monthly AWS `us-east-1` TCO Comparison (Why 3-Tier Beats Sharded PostgreSQL)

Extrapolating from measured bytes/row (`354.21 B/event` Postgres `events`, `236.64 B/event` raw JSON -> `881.5 GiB` raw at 4B rows vs. **`59.80 GiB` ZSTD Parquet** at `14.74x` compression):

| Cost Driver | Naive Sharded Multi-AZ RDS PostgreSQL | 3-Tier Hybrid Architecture (Slim PG + Cold Parquet/Snowflake) |
|---|---|---|
| **Hot/Operational Storage** | `2,200–2,800 GB` Multi-AZ `gp3` @ `$0.23/GB-mo` -> **`$506–$644/mo`** | 60-day hot Postgres partition window (`~350 GB` Multi-AZ `gp3`) -> **`~$81/mo`** |
| **Operational DB Compute** | 2–4 Multi-AZ `db.r5.4xlarge` (`128 GiB` RAM) @ `$2,920/mo` 24/7 -> **`$5,840–$11,680/mo`** | 1× `db.r6g.large`–`db.r6g.xlarge` Multi-AZ (`16–32 GiB` RAM) + Redis 7 LRU -> **`~$275–$620/mo`** |
| **Cold Warehouse Storage (4B rows)** | Stored inside RDS `gp3` above | `59.80 GiB` (`0.06 TB`) S3 / Snowflake @ `$23–$40/TB-mo` -> **`$1.50–$2.50/mo`** |
| **Analytical / Scoring Compute** | Contends directly with OLTP RDS instances | Snowflake `X-Small` (`AUTO_SUSPEND=60`, `@ $2/credit`, ~30 min/day) or DuckDB worker -> **`~$30–$60/mo`** |
| **Real-Time OLAP (Optional)** | Slow `COUNT(DISTINCT)` scans on read replicas | `PINOT_ENABLED=False` (`$0`) for SMB; enabled (`~$400–$800/mo`) only for high-QPS enterprise streams |
| **Estimated Monthly Total** | **`~$6,346–$12,324 / mo`** (`$76k–$148k / yr`) | **`~$388–$764 / mo`** (Pinot gated off) · **`~$788–$1,564 / mo`** (Enterprise Pinot ON) |

---

## Production hardening, failure modes and trade-offs

| Area | Failure Mode / Constraint | Production Mitigation & Architectural Trade-Off |
|---|---|---|
| **Cold-Tier GDPR / DPDP Erasure** | Parquet files (`dt=YYYY-MM-DD`) are immutable; rewriting whole partitions per deletion causes write amplification. | Use Snowflake micro-partition `DELETE` (`EVENTS_HISTORICAL`) or Apache Iceberg delete files on S3, paired with per-customer KMS crypto-shredding so PII is unrecoverable immediately (`local_parquet` dev mode relies on daily partition drops). |
| **Pinot Upsert Memory Bounds** | `FULL` upsert (`customers_realtime`) retains key-to-location maps in memory, scaling linearly with cardinality. | Feature-flag Pinot off (`PINOT_ENABLED=False`) for smaller tenants; use off-heap/RocksDB-backed upsert metadata, retention TTL, and tiered S3 storage above 100M+ keys. |
| **End-to-End Idempotency** | Retries and at-least-once Kafka delivery can duplicate counts across OLTP, streaming OLAP, and warehouse layers. | Postgres enforces `event_dedup_keys` (`PK(event_key)`) + Redis `event:idem:<event_key>` (24h); consumer sets `emit_outbox=False`; Snowflake uses `MERGE INTO ... ON event_key`; Pinot prioritizes sub-second Theta Sketch cardinality (`±~1%`) over exact deduplication. |
| **Partial-Failure Recovery** | Redpanda outage, poison-pill JSON payloads, or mid-run Reverse-ETL failures can drop or stall events. | Sync writes buffer safely in `outbox_events` and drain via `SKIP LOCKED` (`src/streaming/outbox_relay.py`); bad records route to `cdp.events.dlq`; `UNNEST` Reverse-ETL and `warehouse_jobs` are idempotent and safely retryable. |
| **Observability SLIs** | Silent queue buildup or stale cache hides lag before users notice broken segments or dashboards. | Alert on unpublished `outbox_events` backlog (`published_at IS NULL`), `cdp-postgres-sink` consumer lag, live Pinot `ingestion_lag_ms` (`GET /api/v1/health` & `/funnel`), and Redis `X-Cache` hit ratio / `X-Query-Time-Ms` p95. |

---

## Run it

### 1. Full 3-Tier Stack + Next.js SaaS UI (Local Quickstart)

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

Background stream & partition workers:
```powershell
.\.venv\Scripts\python -m src.streaming.outbox_relay
.\.venv\Scripts\python -m src.streaming.consumer
.\.venv\Scripts\python -m scripts.manage_partitions create-partitions --months-ahead 3
.\.venv\Scripts\python -m scripts.manage_partitions drop-old-partitions --keep-months 3
```

### 2. 30-Second Switch to Live Snowflake Trial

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

### 3. Free Cloud Deploy (`$0/month` on Vercel + Render + Neon + Upstash)

Deploy the Next.js console on Vercel, FastAPI + DuckDB Parquet on Render Free ([`render.yaml`](render.yaml)), PostgreSQL 16 on Neon, and Redis on Upstash with zero credit card spend via [`docs/deploy-free-cloud.md`](docs/deploy-free-cloud.md).

---

## Using it

Once running, open **http://127.0.0.1:3000** (Next.js SaaS Console) or **http://127.0.0.1:8000/docs** (Swagger API):

| Action / Flow | API Endpoint or UI Route | What Happens Under the Hood |
|---|---|---|
| Preview consented segment | `POST /api/v1/segments/preview` (`/console`) | Checks Redis (`X-Cache: HIT/MISS/BYPASS`); falls back to PG `EXISTS`/`NOT EXISTS` on partitioned `events`. |
| Launch async campaign | `POST /api/v1/campaigns/async` (`/console`) | Returns `202` immediately; background task runs server-side `INSERT INTO campaign_audience SELECT ...`. |
| Sync campaign to webhook | `POST /api/v1/campaigns/{id}/sync` (`/console/campaigns`) | Streams `qualified` members to destination webhook/Slack and skips `suppressed` profiles. |
| Opt customer out (GDPR) | `PATCH /api/v1/customers/{id}` (`/console/customers`) | Flips `consent_email`, suppresses `campaign_audience`, clears Redis cache, and updates Pinot `FULL` upsert. |
| Stream live traffic burst | `POST /api/v1/events/async` (`/console/realtime`) | Publishes 100 events to Redpanda `cdp.events.raw`; Pinot Star-Tree & Theta Sketch update in ~2s. |
| Run ML scoring & Reverse-ETL | `POST /api/v1/analytics/warehouse/run-batch-scoring-async` (`/console/warehouse`) | Queries 11M Parquet rows via DuckDB (or Snowflake), updates `buy_score` & `churn_risk` via `UNNEST`. |
| Track storefront & checkout | `GET /api/v1/sdk.js`, `POST /api/v1/collect/track`, `POST /api/v1/webhooks/ecommerce` (`/console/integrations`) | Auto-upserts customer by email, enforces `order_id` idempotency, and meters workspace event quota. |

---

## Configuration

All backend settings live in [`src/core/config.py`](src/core/config.py) (loaded from `.env` or environment variables):

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | `postgresql+psycopg2://cdp:cdp_pass@localhost:6432/cdp_engine` | Primary runtime DB (PgBouncer `:6432` or SQLite fallback) |
| `DIRECT_DATABASE_URL` | `postgresql+psycopg2://cdp:cdp_pass@localhost:5432/cdp_engine` | Direct Postgres `:5432` URL used by Alembic DDL & partition CLI |
| `USE_PGBOUNCER` | `False` | Uses SQLAlchemy `NullPool` when routing through PgBouncer (`True` in `.env.example`) |
| `TEST_DATABASE_URL` | `sqlite:///./test_runner.db` | Isolated test database URL for `pytest` |
| `REDIS_ENABLED` / `REDIS_URL` | `False` / `redis://localhost:6379/0` | Enables cache-aside segment previews and 24h event dedup |
| `SEGMENT_CACHE_TTL_SECONDS` | `60` | Redis TTL for cached segment preview results |
| `KAFKA_ENABLED` / `KAFKA_BOOTSTRAP_SERVERS` | `False` / `localhost:19092` | Enables `POST /events/async` and Redpanda producer/consumer |
| `KAFKA_EVENTS_TOPIC` / `KAFKA_DLQ_TOPIC` / `KAFKA_CUSTOMERS_TOPIC` | `cdp.events.raw` / `cdp.events.dlq` / `cdp.customers.updates` | Redpanda / Kafka topic names |
| `PINOT_ENABLED` / `PINOT_BROKER_URL` / `PINOT_CONTROLLER_URL` | `False` / `http://localhost:8099` / `http://localhost:9000` | Enables Theta Sketch reach and live funnel queries |
| `WAREHOUSE_MODE` / `LOCAL_WAREHOUSE_DIR` | `local_parquet` / `./data/warehouse` | Switches between DuckDB ZSTD Parquet and Snowflake |
| `SNOWFLAKE_*` | `cdp_batch_wh` / `PUBLIC` (`ACCOUNT`, `USER`, `PASSWORD`, `DATABASE` optional) | Live Snowflake credentials when `WAREHOUSE_MODE=snowflake` |
| `REQUIRE_AUTH` / `SECRET_KEY` / `ACCESS_TOKEN_EXPIRE_HOURS` | `False` / dev secret / `24` | Controls workspace JWT enforcement (sandbox auto-enabled when `False`) |
| `CORS_ORIGINS` | `["http://localhost:8000", ..., "http://127.0.0.1:3000"]` | Explicit allowed origins for `CORSMiddleware` |

Frontend variable: `BACKEND_URL` in `frontend/next.config.ts` (default `http://127.0.0.1:8000`) sets the `/api/v1/:path*` proxy target for Vercel/Node deployments.

---

## Testing and verification

### Automated Unit & Integration Suite (`63/63` Passing)

```powershell
# SQLite (default isolated test runner, no Docker required — 63 passed in 13.08s, 87% coverage)
.\.venv\Scripts\python -m pytest --cov=src --cov-report=term-missing -v

# Live PostgreSQL 16 (isolated test DB — 63 passed in 25.09s)
docker compose exec postgres psql -U cdp -d cdp_engine -c "CREATE DATABASE cdp_engine_test;"
$env:TEST_DATABASE_URL="postgresql+psycopg2://cdp:cdp_pass@localhost:5432/cdp_engine_test"
.\.venv\Scripts\python -m pytest --cov=src --cov-report=term-missing -v
```

### Live End-to-End Stress QA Verified Against Docker Stack

| QA Scenario | Verified Result |
|---|---|
| **Concurrent Webhook Retries (5 threads)** | Identical `event_key` returns `[201, 200, 200, 200, 200]`; DB `events=1`, `event_dedup_keys=1`. |
| **Async Burst -> Redpanda -> Postgres & Pinot** | 10 `POST /events/async` (`202 Accepted`) persisted via `emit_outbox=False` (`outbox_delta=0`) + indexed in Pinot. |
| **Poison Pills & Real Redpanda DLQ** | Invalid HTTP payloads return `422`; malformed/invalid streaming records route cleanly to `cdp.events.dlq`. |
| **GDPR Opt-Out & Instant Cache Invalidation** | Revoking `consent_email` clears Redis (`MISS`, `count=0`), sets `campaign_audience='suppressed'`, and syncs Pinot `FULL` upsert (`consent_email=false`). |
| **25-Thread Dashboard Storm & Cursor Edge Cases** | `25/25` `200 OK` across PgBouncer + Pinot + cursor pagination; invalid `after_id` / `limit` bounds return `422`; Pinot vs. Postgres exact variance = **`0.211%`** (`6,148` vs `6,161`). |
| **11M Parquet Score Check & Redis Pause Fallback** | `100,000` DuckDB ML scores with `0` `NaN`/`Infinity`; pausing Redis gracefully falls back to Postgres (`200 OK`) and recovers automatically. |

Frontend checks (`cd frontend`): `npm run lint`, `npx tsc --noEmit`, and `npm run build` pass across all 19 routes.

---

## Project layout

```text
src/
  main.py                     FastAPI app factory, CORS middleware & SQLAlchemy 503 handler
  core/                       Config, PgBouncer NullPool DB engine, Redis wrapper, JWT/API-key auth
  models/                     SQLAlchemy ORM (Customer, Event, EventDedupKey, Campaign, OutboxEvent, SaaS tables)
  schemas/                    Pydantic v2 request/response contracts & validators
  repositories/               EXISTS/NOT EXISTS segmentation, cursor pagination, INSERT...SELECT materializer
  services/                   Business orchestration, idempotency, atomic opt-out cascade, cache invalidation
  api/v1/                     REST routers (customers, events, segments, campaigns, analytics, auth, ingest, destinations, health)
  analytics/pinot_client.py   Sanitized Pinot SQL client (Theta Sketch SET_DIFF, funnels, ingestion lag)
  streaming/                  Kafka producer, SKIP LOCKED outbox relay, idempotent consumer + DLQ
  warehouse/                  Abstract WarehouseClient (DuckDB ZSTD Parquet + Snowflake) & UNNEST Reverse-ETL
  static/index.html           Built-in 4-tab standalone HTML engineering dashboard
frontend/                     Next.js 16.5 SaaS landing page, TCO estimator & multi-tenant CDP console
alembic/versions/             4 migrations (schema, PG monthly range partitioning, outbox, SaaS control plane)
infra/
  pinot/                      Pinot controller/broker/server configs, Star-Tree & FULL Upsert table schemas
  snowflake/ddl.sql           Production Snowflake X-Small warehouse, clustered EVENTS_HISTORICAL & COPY template
scripts/                      COPY bulk loader (100k/1M/11M), live benchmark runner, partition & Pinot CLIs
tests/                        63 unit, integration, concurrency, cache, streaming & warehouse tests
docs/                         Architecture, API specs, database design, benchmark report & interview notes
```

---

## Documentation index

| Document | What it covers |
|---|---|
| [docs/benchmark-report.md](docs/benchmark-report.md) | Full `EXPLAIN (ANALYZE, BUFFERS)` query plans, disk byte tables & 20-thread Pinot telemetry |
| [docs/api-documentation.md](docs/api-documentation.md) | REST endpoint contracts (`/api/v1/*`) and idempotency semantics |
| [docs/architecture.md](docs/architecture.md) | Layered system design, modular boundaries & scalability roadmap |
| [docs/database-design.md](docs/database-design.md) | Relational ER schema, indexes & historical V1 indexing baseline |
| [docs/interview-notes.md](docs/interview-notes.md) | Architectural trade-offs, SQL optimizations & dialect portability defenses |
| [docs/resume-evidence.md](docs/resume-evidence.md) | Verified feature & historical V1 baseline audit |
| [docs/deploy-free-cloud.md](docs/deploy-free-cloud.md) | `$0/month` cloud deployment walkthrough (Vercel + Render Blueprint + Neon + Upstash) |
| [frontend/README.md](frontend/README.md) | Next.js 16 App Router console routes, `/api/v1/*` proxy & Vercel deploy guide |
