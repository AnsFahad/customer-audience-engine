# PROJECT INTERVIEW MASTER GUIDE
## Customer Data & Audience Segmentation Engine (`customer-audience-engine`)

> **Document Purpose:** Self-contained, evidence-backed technical reference and interview preparation handbook derived directly from source-code inspection and live test/benchmark execution on this repository. Every file path, class, method, schema constraint, query, test count, and benchmark number in this guide is verified against the actual codebase. Where documentation drifts from implementation, both are explicitly recorded.

---

## Table of Contents

1. [Repository Architecture Map & Audit Findings (Phase 1)](#1-repository-architecture-map--audit-findings)
2. [Project Overview & Problem Understanding (Phase 2)](#2-project-overview--problem-understanding)
3. [Architecture & Complete System Workflow (Phase 3)](#3-architecture--complete-system-workflow)
4. [Deep Dive into Implementation (Phase 4)](#4-deep-dive-into-implementation)
5. [Technology Stack & Justification (Phase 5)](#5-technology-stack--justification)
6. [Metrics, Measurements, Benchmarks & Justification (Phase 6)](#6-metrics-measurements-benchmarks--justification)
7. [Data Structures, Algorithms & Engineering Decisions (Phase 7)](#7-data-structures-algorithms--engineering-decisions)
8. [Database, APIs & System Design (Phase 8)](#8-database-apis--system-design)
9. [Testing, Reliability & Failure Scenarios (Phase 9)](#9-testing-reliability--failure-scenarios)
10. [Limitations & Future Improvements (Phase 10)](#10-limitations--future-improvements)
11. [Interview Questions & Detailed Answers (Phase 11)](#11-interview-questions--detailed-answers)
12. [Personal Contribution & Ownership Framework (Phase 12)](#12-personal-contribution--ownership-framework)
13. [Challenges, Trade-offs & Lessons Learned (Phase 13)](#13-challenges-trade-offs--lessons-learned)
14. [How to Defend This Project in an Interview (Phase 14)](#14-how-to-defend-this-project-in-an-interview)
15. [Repository Verification and Evidence Index (Phase 15)](#15-repository-verification-and-evidence-index)

---

## 1. Repository Architecture Map & Audit Findings

### 1.1 Complete Repository Structure

```text
customer-audience-engine/
├── .env                          # Local runtime configuration (gitignored; points to SQLite)
├── .env.example                  # Template config (defaults to PostgreSQL URL + SQLite fallback note)
├── .gitignore                    # Excludes .venv/, .env, *.db, __pycache__/, .coverage, .pytest_cache/
├── README.md                     # Project overview, diagrams, SQL examples, test/benchmark summary
├── PROJECT_INTERVIEW_MASTER_GUIDE.md  # This standalone technical handbook
├── alembic.ini                   # Alembic configuration (prepend_sys_path = ., script_location = alembic)
├── requirements.txt              # Direct Python dependency constraints (13 packages)
├── run_dashboard.bat             # Windows launcher opening browser & starting Uvicorn on 127.0.0.1:8000
├── viewer.html                   # Standalone client-side HTML/JS demo dashboard (no backend calls)
├── alembic/
│   ├── README                    # Default Alembic note
│   ├── env.py                    # Injects settings.DATABASE_URL & Base.metadata; uses render_as_batch=True
│   ├── script.py.mako            # Migration file template
│   └── versions/
│       └── b7d66650bce9_create_initial_cdp_tables.py  # Initial 4-table DDL + indexes + constraints
├── docs/
│   ├── api-documentation.md      # REST contracts (contains current + stale Phase 3/4 draft sections)
│   ├── architecture.md           # Modular monolith spec & transaction flow
│   ├── database-design.md        # ER diagram, DDL specs, segmentation SQL, benchmark table
│   ├── interview-notes.md        # 9 Q&A defenses including SQLite vs PostgreSQL honesty note
│   └── resume-evidence.md        # Verified metrics, coverage, feature audit, resume bullets
├── scripts/
│   ├── benchmark_segmentation.py # Generates 5k customers + 50k events in benchmark_engine.db & times queries
│   ├── seed_data.py              # Deterministic seeder: 5 customers, 8 events, 2 campaigns, 3 memberships
│   └── verify_data.py            # Raw SQL diagnostic verification script against engine
├── src/
│   ├── main.py                   # FastAPI app factory, lifespan logger, CORS, GET / HTML route, 5 v1 routers
│   ├── core/
│   │   ├── config.py             # Pydantic BaseSettings (@lru_cache get_settings())
│   │   ├── database.py           # Sync SQLAlchemy engine, SessionLocal, declarative_base(), get_db()
│   │   └── logging.py            # StreamHandler(sys.stdout) logging configuration
│   ├── models/
│   │   ├── base.py               # BigIntID = BigInteger().with_variant(Integer, "sqlite")
│   │   ├── customer.py           # Customer ORM model (customers table)
│   │   ├── event.py              # Event ORM model (events table)
│   │   ├── campaign.py           # Campaign ORM model (campaigns table)
│   │   └── campaign_audience.py  # CampaignAudience ORM model (campaign_audience bridge table)
│   ├── schemas/
│   │   ├── analytics.py          # CustomerRFMMetrics, RFMAnalyticsResponse
│   │   ├── campaign.py           # CampaignCreate/Response, CampaignAudienceMember/ListResponse
│   │   ├── customer.py           # CustomerBase/Create/Update/Response
│   │   ├── event.py              # EventCreate/Response + event_type/timestamp validators
│   │   └── segment.py            # SegmentPreviewRequest/FilterSummary/CustomerSample/PreviewResponse
│   ├── repositories/
│   │   ├── campaign_repository.py  # Campaign CRUD & bulk audience insert/pagination
│   │   ├── customer_repository.py  # Customer CRUD & RFM LEFT OUTER JOIN + GROUP BY SQL query
│   │   ├── event_repository.py     # Event lookup by event_key, create, paginated history
│   │   └── segment_repository.py   # Dynamic EXISTS / NOT EXISTS segmentation queries
│   ├── services/
│   │   ├── analytics_service.py  # RFM recency computation, persona classification, optional filters
│   │   ├── campaign_service.py   # Atomic campaign + audience transaction orchestration
│   │   ├── customer_service.py   # Customer registration (409 conflict guard), lookup, PATCH updates
│   │   ├── event_service.py      # Idempotent event ingestion + race-condition recovery
│   │   └── segment_service.py    # Segment preview orchestration + DTO mapping
│   ├── api/v1/
│   │   ├── campaigns.py          # POST /campaigns, GET /campaigns/{campaign_id}/audience
│   │   ├── customers.py          # POST /customers, GET /customers/analytics/rfm, GET/PATCH /customers/{id}
│   │   ├── events.py             # POST /events, GET /customers/{customer_id}/events
│   │   ├── health.py             # GET /health (SELECT 1 connectivity probe)
│   │   └── segments.py           # POST /segments/preview
│   └── static/
│       └── index.html            # Tailwind CDN web UI served at GET / (calls POST /segments/preview)
└── tests/
    ├── conftest.py               # File-based SQLite (test_runner.db) + NullPool + per-test schema reset
    ├── test_analytics.py         # 4 tests for RFM aggregation and filtering
    ├── test_campaigns.py         # 8 tests for campaign materialization, composite PK, mock rollbacks
    ├── test_concurrency.py       # 2 ThreadPoolExecutor tests (10 event threads, 8 customer threads)
    ├── test_customers.py         # 6 tests for create, duplicate email 409, validation, patch, 404
    ├── test_events.py            # 6 tests for event types, idempotency 200/409, 404, history, 422
    ├── test_health.py            # 2 tests for 200 OK and mocked 503 DB failure
    ├── test_segment_edge_cases.py# 3 tests for city/category whitespace, exclusion boundary, cross-category
    └── test_segments.py          # 6 tests for matching, wrong city, no activity, suppression, consent, empty
```

### 1.2 Critical Audit Findings: Code vs. Documentation Discrepancies

Inspecting the actual code alongside the documentation revealed several concrete gaps that an interviewer or AI must know upfront to stay **100% technically honest**:

| Area | What Documentation / UI States | What the Source Code Actually Does | Source Verification |
|---|---|---|---|
| **Runtime Database Engine** | `.env.example` shows PostgreSQL first; `README.md` shows PostgreSQL syntax (`NOW() - INTERVAL '30 days'`, `->>`). | `.env`, `tests/conftest.py`, and `scripts/benchmark_segmentation.py` all execute on **SQLite 3.45.3**. PostgreSQL is **not installed** in the current environment, though models use SQLAlchemy `.with_variant()` for PostgreSQL schema compatibility. | `.env:10`, `tests/conftest.py:14-15`, `scripts/benchmark_segmentation.py:17-18` |
| **Customer Table Composite Index** | `README.md`, `docs/database-design.md`, and `docs/resume-evidence.md` reference `ix_customers_consent_city`. | The ORM model (`src/models/customer.py:47`) and Alembic migration (`b7d66650bce9:51`) actually define **`ix_customers_consent_country`** on `(consent_email, country)`. Only `scripts/benchmark_segmentation.py:236` creates `ix_customers_consent_city` on `(consent_email, city)`. | `src/models/customer.py:47`, `scripts/benchmark_segmentation.py:236` |
| **Benchmark Query vs. Production Endpoint** | Docs present the 9.21 ms / 12.13 ms benchmark as representing `POST /segments/preview`. | `benchmark_segmentation.py` executes **one** SQLite-native query with `LIMIT 20` and `datetime('now', ...)`. In contrast, `SegmentRepository.preview_segment()` executes **two** queries per request: a full `SELECT count(customers.id)` (no limit) plus a `LIMIT 20` fetch. | `scripts/benchmark_segmentation.py:144-173`, `src/repositories/segment_repository.py:129-139` |
| **Live Benchmark vs. Older Docs** | `docs/resume-evidence.md`, `README.md`, and `viewer.html` cite an earlier run (`194.91 ms -> 9.21 ms`, `21.16x`). | Re-running `scripts/benchmark_segmentation.py` in this environment produced **`248.37 ms -> 12.13 ms` (`20.48x`)** with p95 **`306.37 ms -> 12.62 ms`**. Both are valid SQLite runs under different OS/CPU state. | `scripts/benchmark_segmentation.py` execution; `docs/resume-evidence.md:21-22` |
| **Test Count & Coverage Drift** | `README.md:182-184` and `src/static/index.html:59-60` still state `33 tests`, `3.44s`, `96%` coverage. | After adding RFM analytics (`tests/test_analytics.py`), the live Pytest suite executes **`37 passed in 3.75s`** with **`95%` coverage** (`748` statements, `35` missed). | Live `pytest --cov=src` run; `docs/resume-evidence.md:49-53` |
| **Consent Revocation Cascade** | `docs/architecture.md:111-112` claims revoking consent atomically purges the customer from active `campaign_audience` rows. | **Not implemented.** `CustomerService.update_customer()` (`src/services/customer_service.py:67-95`) only updates the `customers` table and never queries or modifies `campaign_audience`. | `src/services/customer_service.py:67-95` |
| **Stale Draft Endpoints in API Docs** | `docs/api-documentation.md:292-370` lists a second `POST /campaigns` (with `min_total_spend`) and `POST /campaigns/{id}/evaluate`. | **Not implemented.** Those are leftover draft specs from an earlier design iteration. Also, `GET /api/v1/customers/analytics/rfm` and `GET /api/v1/health` are missing from `docs/api-documentation.md`. | `src/api/v1/campaigns.py`, `src/api/v1/customers.py` |
| **Dashboard UI Reality** | `src/static/index.html` shows a "Refresh Table" button; `viewer.html` looks like a live DB viewer. | `src/static/index.html` calls live `POST /api/v1/segments/preview`, but its customer table & KPI cards are hardcoded HTML and `loadCustomers()` is an empty stub (no `GET /api/v1/customers` list endpoint exists). `viewer.html` is 100% static client-side JS with hardcoded mock records that differ from `scripts/seed_data.py`. | `src/static/index.html:276-354`, `viewer.html:685-754`, `scripts/seed_data.py` |
| **Installed Package Versions** | `docs/resume-evidence.md:12` states `SQLAlchemy 2.0.36`. | `requirements.txt` uses `>=` bounds, so `.venv` actually has **SQLAlchemy 2.1.9**, **FastAPI 0.163.2**, **Pydantic 2.14.3**, **Alembic 1.20.1**, **Starlette 0.52.1**. | `.venv` runtime inspection; `requirements.txt` |

---

## 2. Project Overview & Problem Understanding

### 2.1 Core Identity & Problem Statement

- **Project Name:** Customer Data & Audience Segmentation Engine (`customer-audience-engine`)
- **Domain:** Marketing Technology (MarTech) / Customer Data Platform (CDP) backend core.
- **Problem Statement:** Modern e-commerce and digital businesses collect continuous streams of customer profile updates and behavioral events (`VIEW_PRODUCT`, `ADD_TO_CART`, `PURCHASE`). Marketing teams must repeatedly slice this data to build targeted campaign audiences—for example: *"Find customers in Bengaluru who viewed or carted Electronics in the past 30 days, have NOT purchased Electronics in the past 14 days, and have explicitly opted into email marketing."*
- **Why This Problem Matters:**
  1. **Marketing ROI & User Experience:** Sending generic blasts to an entire customer database wastes delivery budget and causes opt-outs (e.g., recommending a product the user purchased yesterday).
  2. **Regulatory Compliance:** Laws such as GDPR, CCPA, and CAN-SPAM prohibit messaging users who have not consented. Consent checks must be a first-class system invariant, not an optional UI checkbox.
  3. **Data Integrity Under Retries:** Mobile SDKs and webhook producers retry failed HTTP requests; naive ingestion pipelines create duplicate purchase/event rows and inflate spend calculations.
  4. **Query Scalability:** Evaluating behavioral rules across tens of thousands of events in application memory ($O(N \cdot M)$ Python loops) collapses latency and memory limits; filtering must happen inside the relational query planner via indexes and semi-joins.

### 2.2 Conventional Approaches vs. What This Project Does

| Conventional / Naive Approach | Limitation | This Project's Approach |
|---|---|---|
| Load customers and all events into Python (`ORM .all()`), loop and filter in memory | Transfers huge payloads over DB socket, exhausts RAM, slow $O(N \cdot E)$ filtering | Push evaluation into SQL using correlated `EXISTS` / `NOT EXISTS` subqueries + composite B-Tree index (`ix_events_customer_type_time`) |
| `INNER JOIN customers ON events` for behavioral segments | Multiplies customer rows per event, requiring expensive `DISTINCT` or `GROUP BY` | Correlated `EXISTS` short-circuits on the *first* matching event row |
| Auto-increment `id` alone on event ingestion | Network retries insert duplicate purchases | Client-supplied `event_key` with `UNIQUE` DB constraint + payload equivalence check (`201` new, `200` replay, `409` conflict) |
| Create campaign, then insert audience in separate request/commit | Mid-flight failure leaves empty or partially populated "active" campaigns | Single ACID database transaction wrapping campaign creation + audience query + bulk `campaign_audience` insert with explicit `rollback()` |

### 2.3 Target Users, Objectives, Features & Boundaries

- **Target Users / Consumers:**
  - **Marketing Operations UI / Dashboard** (simulated by `src/static/index.html` and `viewer.html`): previews segment reach before launching a campaign and inspects RFM customer personas.
  - **Event Ingestion Producers** (web/mobile storefronts, checkout services): stream behavioral events reliably via `POST /api/v1/events`.
  - **Campaign Orchestration Services**: materialize snapshot audiences into `campaign_audience` for downstream email/SMS delivery workers.
- **Scope & Boundaries (Deliberate Monolith Constraints):**
  - **In Scope:** Synchronous REST API, PostgreSQL-compatible 4-table relational schema, Alembic migrations, idempotent event ingestion, database-side cohort preview, transactional campaign materialization, RFM aggregation analytics, unit/integration/concurrency tests, and reproducible local benchmarking.
  - **Out of Scope (Not Implemented):** Kafka/SQS ingestion queues, Redis caching, Celery background workers, actual SMTP/SMS dispatch integrations, authentication/RBAC/JWT, API rate limiting, and horizontal database sharding.

### 2.4 Input, Processing, and Output Summary

1. **Profile Ingestion (`POST/PATCH /api/v1/customers`):** JSON profile + consent flags $\rightarrow$ Pydantic email/ISO-country validation $\rightarrow$ lowercase email uniqueness check + DB unique index $\rightarrow$ persisted `Customer` row.
2. **Event Ingestion (`POST /api/v1/events`):** JSON event + `event_key` $\rightarrow$ event type normalization + timestamp drift validation $\rightarrow$ idempotency lookup/insert race handling $\rightarrow$ persisted `Event` row.
3. **Audience Preview (`POST /api/v1/segments/preview`):** JSON filter criteria (`city`, `product_category`, `activity_days`, `exclude_purchase_days`, `require_marketing_consent`) $\rightarrow$ SQL `COUNT` + `LIMIT 20` query with `EXISTS` / `NOT EXISTS` $\rightarrow$ total reach count + up to 20 sample profiles.
4. **Campaign Materialization (`POST /api/v1/campaigns`):** Campaign metadata + `segment_rules` $\rightarrow$ single ACID transaction inserting `campaigns` row, querying all matching IDs, and bulk-inserting `campaign_audience` rows with composite PK `(campaign_id, customer_id)` $\rightarrow$ committed campaign with `audience_count`.
5. **RFM Analytics (`GET /api/v1/customers/analytics/rfm`):** Optional `min_spend`, `segment`, `limit` query params $\rightarrow$ SQL `LEFT OUTER JOIN` + `GROUP BY` + conditional `SUM(CASE ...)` $\rightarrow$ recency calculation and marketing persona breakdown (`Champion`, `Recent Buyer`, `Engaged Prospect`, `New Lead`, `At Risk`, `Dormant`).

### 2.5 Three-Level Explanations & Interview Walkthrough Scripts

- **Beginner Level:** Think of this project as the smart brain behind an online store's marketing team. Whenever someone registers, browses laptops, adds items to a cart, or buys something, this system safely saves those actions without accidentally double-counting if the internet glitches. When the store wants to run a promotion—like *"Email people in Bengaluru who looked at Electronics this month but haven't bought one yet"*—our system finds the exact list in milliseconds, automatically skips anyone who asked not to receive marketing emails, and groups customers into labels like "VIP Champion" or "New Lead."
- **Technical Level:** It is a layered Modular Monolith built with Python 3.12, FastAPI, Pydantic v2, and synchronous SQLAlchemy 2.1 over a 4-table relational schema (`customers`, `events`, `campaigns`, `campaign_audience`) designed with SQLAlchemy dialect variants for PostgreSQL and SQLite. It separates HTTP routing (`src/api/v1`), domain rules/transactions (`src/services`), and SQLAlchemy Core query builders (`src/repositories`). Core technical guarantees include idempotent event ingestion via a `UNIQUE` `event_key` with concurrent `IntegrityError` recovery, database-level cohort evaluation using correlated `EXISTS`/`NOT EXISTS` subqueries over JSON payloads accelerated by composite B-Tree indexing, ACID transactional campaign audience materialization with a composite primary key, and SQL `GROUP BY` RFM aggregations.
- **Interview Level:** The interesting engineering challenges here are *correctness under concurrency* and *database query performance without premature distributed complexity*. Instead of introducing Kafka or Redis on day one, the system pushes heavy filtering into relational semi-joins/anti-joins (cutting 55,000-row benchmark median latency by ~20.5x–21.2x), enforces idempotency both in application logic and at the database storage engine level, and demonstrates clean transaction boundaries alongside 95% test coverage across 37 tests including multi-threaded race-condition tests.

#### Spoken Interview Scripts

> **30-Second Pitch:**
> "I built a Customer Data and Audience Segmentation Engine in Python using FastAPI and SQLAlchemy. It ingests customer profiles and behavioral events like product views, cart additions, and purchases with strict idempotency, then evaluates dynamic marketing segmentation rules—including GDPR consent checks and recent-purchase suppression—directly in SQL using correlated `EXISTS` and `NOT EXISTS` queries. On a 55,000-row synthetic benchmark, adding a composite B-Tree index reduced query latency by over 20x, from around 200–250 milliseconds down to roughly 9–12 milliseconds."

> **1-Minute Explanation:**
> "In e-commerce and marketing platforms, you constantly need to target specific user cohorts without double-counting events or emailing users who opted out or already bought the item. I designed this backend as a modular monolith with separate API, service, repository, and ORM model layers.
> First, event ingestion enforces idempotency using a client-supplied `event_key` backed by a unique database constraint, so network retries return `200 OK` instead of creating duplicate purchases, while reusing a key with a different payload returns `409 Conflict`.
> Second, audience segmentation runs completely in the database using `EXISTS` for engagement and `NOT EXISTS` for purchase suppression, rather than loading events into Python.
> Third, campaign creation wraps creating the campaign and materializing its audience into a single ACID transaction, rolling back cleanly if anything fails. Finally, I added an RFM analytics endpoint using SQL `GROUP BY` and conditional `SUM(CASE ...)` aggregations, backed by 37 automated tests at 95% coverage."

> **2–3-Minute Detailed Explanation:**
> "Let me walk through how the engine solves four core backend engineering problems in a Customer Data Platform.
> First, **Schema & Portability**: The database has four relational tables managed via Alembic migrations: `customers` with opt-in consent defaults and ISO country check constraints; `events` with a JSON/JSONB payload and non-negative monetary checks; `campaigns` storing declarative filter rules; and `campaign_audience` as a bridge table using a composite primary key `(campaign_id, customer_id)` to prevent duplicate enrollments at the storage level. Using SQLAlchemy type variants, it runs locally on SQLite with zero setup while staying portable to PostgreSQL.
> Second, **Idempotency & Concurrency**: In `EventService`, every event carries an `event_key`. If two threads submit the same key at the exact same millisecond, both might pass the initial lookup, hit the `UNIQUE` index on `event_key`, and the loser gets an `IntegrityError`. My service rolls back the failed transaction, re-queries the winning committed row, verifies payload equivalence, and returns `200 OK`—or `409 Conflict` if the payload mutated. I verified this with a 10-thread concurrent Pytest test.
> Third, **Segmentation & Indexing**: When previewing a segment, `SegmentRepository` builds parameterized SQLAlchemy expressions checking city, `consent_email = True`, an `EXISTS` subquery for views/carts within `activity_days`, and a `NOT EXISTS` subquery excluding buyers within `exclude_purchase_days`. On 5,000 customers and 50,000 events in SQLite, adding composite index `(customer_id, event_type, event_timestamp)` changed full table scans into index seeks, cutting median query latency from 248.37 ms to 12.13 ms in my latest verification run (and 194.91 ms to 9.21 ms in our earlier benchmark).
> Fourth, **Transactions & Analytics**: `CampaignService` runs campaign creation, audience querying, and bulk insertion inside one `commit()`/`rollback()` boundary so zero orphaned campaigns persist on failure. And `CustomerRepository` runs a `LEFT OUTER JOIN` and `GROUP BY` query to compute Recency, Frequency, and Monetary metrics for persona classification."

> **5-Minute Technical Walkthrough (Outline):**
> 1. *(0:00–0:45)* **Domain & Architecture:** Introduce Modular Monolith (`src/api/v1` $\rightarrow$ `src/services` $\rightarrow$ `src/repositories` $\rightarrow$ `src/models`), dependency-injected session-per-request via `get_db()`, and Pydantic v2 validation boundaries.
> 2. *(0:45–1:45)* **Database Model Deep Dive:** Walk through the 4 tables, explain why `campaign_audience` uses a composite PK instead of a surrogate ID, check constraints (`event_type`, `monetary_value >= 0`, `length(country) = 2`), and `BigIntID` / `JSONB` variants.
> 3. *(1:45–2:45)* **Event Ingestion & Race Conditions:** Trace `POST /api/v1/events` $\rightarrow$ `EventCreate` validators (clock drift 60s, type normalization) $\rightarrow$ `EventService.ingest_event` double-check + `IntegrityError` rollback + re-read recovery.
> 4. *(2:45–3:45)* **Segmentation Query & Benchmark:** Explain why `EXISTS`/`NOT EXISTS` beats `INNER JOIN + DISTINCT` and `LEFT JOIN ... IS NULL`; walk through the `EXPLAIN QUERY PLAN` transition (`SCAN` $\rightarrow$ `SEARCH USING INDEX ix_events_customer_type_time`) and honestly contrast the SQLite benchmark (`LIMIT 20`) with the two-query `preview_segment` endpoint (`COUNT` + `LIMIT 20`).
> 5. *(3:45–4:30)* **Transactions & RFM:** Trace `POST /campaigns` atomicity (`flush()` to get `campaign.id`, segment query, `bulk_insert_audience`, `commit()` or `rollback()`), then explain `GET /customers/analytics/rfm` SQL aggregation (`LEFT OUTER JOIN`, `SUM(CASE ...)`).
> 6. *(4:30–5:00)* **Testing, Limitations & Scale Path:** Mention 37 Pytest tests (`NullPool` isolation, mocked failure rollbacks, 10-thread concurrency, 95% coverage) and how you'd evolve to Kafka ingestion + async keyset pagination + PostgreSQL monthly range partitioning at 100x scale.

---

## 3. Architecture & Complete System Workflow

### 3.1 High-Level System Architecture Diagram

```mermaid
flowchart TB
    Client["HTTP Client / Swagger UI / Dashboard (index.html)"]
    subgraph FastAPI["FastAPI Application (src/main.py)"]
        Middleware["CORSMiddleware + Static HTML Route (GET /)"]
        Routers["Presentation Layer: src/api/v1/*.py\n(health, customers, events, segments, campaigns)"]
        DI["Dependency Injection: get_db() -> SessionLocal()"]
        Schemas["Pydantic v2 Schemas: src/schemas/*.py\n(Input Validation & Output DTOs)"]
    end

    subgraph Domain["Domain & Service Layer: src/services/*.py"]
        CS["CustomerService"]
        ES["EventService"]
        SS["SegmentService"]
        CampS["CampaignService (ACID Tx Boundary)"]
        AS["AnalyticsService"]
    end

    subgraph DataAccess["Repository Layer: src/repositories/*.py"]
        CR["CustomerRepository"]
        ER["EventRepository"]
        SR["SegmentRepository"]
        CampR["CampaignRepository"]
    end

    subgraph Storage["Persistence Layer (SQLAlchemy 2.1 + Relational DB)"]
        DB[("SQLite 3.45.3 (Local/Test)\nor PostgreSQL (Target Config)")]
    end

    Client -->|HTTP JSON| Middleware --> Routers
    Routers --> Schemas
    Routers -->|Depends get_db| DI
    Routers --> CS & ES & SS & CampS & AS
    CS --> CR
    ES --> ER & CR
    SS --> SR
    CampS --> CampR & SR
    AS --> CR
    CR & ER & SR & CampR -->|SQLAlchemy Session| DB
```

### 3.2 Component Interaction & Responsibility Matrix

| Component & File | Responsibility | Input | Output | Called By | Depends On | Failure Impact | Design Rationale |
|---|---|---|---|---|---|---|---|
| **App Factory & Root UI** (`src/main.py`) | Configures FastAPI, lifespan logging, CORS, `GET /` dashboard, registers 5 v1 routers | HTTP requests | HTML (`/`), OpenAPI docs, routed API responses | Uvicorn / `TestClient` | `config`, `logging`, `api/v1/*`, `static/index.html` | Service fails to start or routes 404 | Factory pattern cleanly isolates app creation from module import side effects |
| **Settings** (`src/core/config.py`) | Loads `.env` & env vars via `pydantic-settings`; caches singleton with `@lru_cache` | Environment variables / `.env` | Typed `Settings` object | `main.py`, `database.py`, `logging.py`, `health.py`, `alembic/env.py` | `pydantic_settings.BaseSettings` | Startup crash if types invalid | Prevents hardcoded secrets; fail-fast config validation |
| **Database Infrastructure** (`src/core/database.py`) | Builds SQLAlchemy `engine`, `SessionLocal`, `Base`, and `get_db()` generator | `settings.DATABASE_URL` | Request-scoped `Session` | FastAPI `Depends(get_db)`, `scripts/seed_data.py`, `verify_data.py` | `config.py`, `logging.py`, SQLAlchemy | HTTP 500/503; `finally` still closes session | Ensures one session per request and guaranteed `rollback()` + `close()` on exceptions |
| **Logging** (`src/core/logging.py`) | Initializes stdout `StreamHandler` with level, timestamp, module, line number | `settings.LOG_LEVEL` | `logging.Logger` | `main.py`, `database.py`, `services/*`, `health.py`, `seed_data.py` | `config.py`, Python `logging` | Loss of observability only | Centralized formatting without external log agent dependencies |
| **ORM Models** (`src/models/*.py`) | Maps 4 relational tables, FKs, check constraints, indexes, dialect variants | Python attribute assignments | SQLAlchemy mapped classes & DDL metadata | Repositories, Services, `alembic/env.py`, `conftest.py` | `src/models/base.py` (`Base`, `BigIntID`) | Schema mismatch or `IntegrityError` | Enforces data invariants in the DB engine regardless of caller |
| **Pydantic Schemas** (`src/schemas/*.py`) | Request parsing, type coercion, field validators (`event_type`, timestamps), DTO serialization | Raw JSON dicts / ORM models | Validated Pydantic objects / JSON | API routers & Services | `pydantic`, `email-validator` | Returns structured HTTP `422` before business logic runs | Prevents malformed payloads from reaching services or DB |
| **API Routers** (`src/api/v1/*.py`) | Maps HTTP verbs/paths, triggers `Depends(get_db)`, sets HTTP status codes (e.g. `201` vs `200`) | Path/query params, JSON bodies, `Session` | Serialized Pydantic response / `HTTPException` | FastAPI dispatcher | `database.get_db`, `schemas/*`, `services/*` | HTTP `422` / `404` / `409` / `503` / `500` | Keeps routers thin (~10–25 lines per endpoint) with zero SQL |
| **Services** (`src/services/*.py`) | Orchestrates domain rules, idempotency, transaction `commit()`/`rollback()`, RFM scoring | Validated DTOs + `Session` | Domain models / response DTOs | `src/api/v1/*.py` | `repositories/*`, `models/*`, `logging` | Explicit `rollback()` + HTTP error or re-raised exception | Single place for transaction boundaries and cross-repository coordination |
| **Repositories** (`src/repositories/*.py`) | Constructs parameterized SQLAlchemy 2.0 Core queries (`select`, `exists`, `outerjoin`, `add_all`) | Primitive filters / ORM instances | ORM instances, scalar counts, `Row` tuples | `src/services/*.py` | SQLAlchemy `Session`, `models/*` | Database exceptions bubble to service rollback | Encapsulates SQL dialect details and query tuning away from business logic |

### 3.3 Database Entity-Relationship (ER) Diagram

```mermaid
erDiagram
    CUSTOMERS ||--o{ EVENTS : "generates (1:N, ON DELETE CASCADE)"
    CAMPAIGNS ||--o{ CAMPAIGN_AUDIENCE : "targets (1:N, ON DELETE CASCADE)"
    CUSTOMERS ||--o{ CAMPAIGN_AUDIENCE : "enrolled_in (1:N, ON DELETE CASCADE)"

    CUSTOMERS {
        BigIntID id PK "Autoincrement Identity"
        varchar_255 email UK "Unique, Indexed, Lowercased"
        varchar_100 first_name "NOT NULL"
        varchar_100 last_name "NOT NULL"
        varchar_2 country "CHECK length(country) = 2"
        varchar_100 city "Nullable"
        boolean consent_email "Default FALSE, Indexed w/ country"
        boolean consent_sms "Default FALSE"
        timestamptz created_at "UTC NOT NULL"
        timestamptz updated_at "UTC NOT NULL"
    }

    EVENTS {
        BigIntID id PK "Autoincrement Identity"
        varchar_100 event_key UK "Unique Idempotency Key, Indexed"
        BigIntID customer_id FK "REFERENCES customers(id)"
        varchar_50 event_type "CHECK IN 8 allowed types"
        timestamptz event_timestamp "UTC NOT NULL"
        numeric_10_2 monetary_value "CHECK >= 0"
        json_jsonb event_payload "JSON (SQLite) / JSONB (PG)"
        timestamptz created_at "UTC NOT NULL"
    }

    CAMPAIGNS {
        BigIntID id PK "Autoincrement Identity"
        varchar_150 name "NOT NULL"
        text description "Nullable"
        varchar_30 status "CHECK draft|active|paused|completed"
        json_jsonb segment_rules "JSON / JSONB NOT NULL"
        timestamptz created_at "UTC NOT NULL"
        timestamptz updated_at "UTC NOT NULL"
    }

    CAMPAIGN_AUDIENCE {
        BigIntID campaign_id PK_FK "Composite PK Part 1"
        BigIntID customer_id PK_FK "Composite PK Part 2, Indexed"
        timestamptz matched_at "UTC NOT NULL"
        varchar_30 status "CHECK qualified|sent|suppressed|failed"
    }
```

### 3.4 End-to-End Execution Flow & Sequence Diagrams

#### Flow A: Atomic Campaign Creation (`POST /api/v1/campaigns`)

```mermaid
sequenceDiagram
    autonumber
    actor Client
    participant Router as campaigns.py
    participant DBDep as get_db()
    participant Svc as CampaignService
    participant CampRepo as CampaignRepository
    participant SegRepo as SegmentRepository
    participant DB as Relational DB

    Client->>Router: POST /api/v1/campaigns (CampaignCreate JSON)
    Router->>Router: Pydantic validates name, SegmentPreviewRequest rules
    Router->>DBDep: Inject SessionLocal()
    Router->>Svc: create_campaign_with_audience(dto)
    Svc->>CampRepo: create(Campaign status="active")
    CampRepo->>DB: session.add + flush() -> INSERT INTO campaigns
    DB-->>CampRepo: Generated campaign.id
    Svc->>SegRepo: get_matching_customer_ids(rules)
    SegRepo->>DB: SELECT c.id FROM customers WHERE city & consent & EXISTS & NOT EXISTS
    DB-->>SegRepo: List[int] matching_ids
    Svc->>CampRepo: bulk_insert_audience(campaign.id, matching_ids)
    CampRepo->>DB: session.add_all(CampaignAudience...) + flush() -> INSERT INTO campaign_audience
    alt Any SQL/Runtime Failure Before Commit
        DB-->>Svc: Exception raised
        Svc->>DB: db.rollback() (Campaign & Audience both erased)
        Svc-->>Router: Re-raise exception -> HTTP 500
    else All Inserts Succeed
        Svc->>DB: db.commit() & db.refresh(campaign)
        Svc-->>Router: CampaignResponse (201 Created, audience_count)
        Router-->>Client: 201 Created JSON
    end
    DBDep->>DB: finally: db.close()
```

#### Flow B: Concrete Code Trace — Concurrent Idempotent Event Ingestion (`POST /api/v1/events`)

Tracing an actual request step-by-step through the repository:
1. **HTTP Arrival & Middleware (`src/main.py:31-37`):** `CORSMiddleware` intercepts headers; FastAPI dispatches `/api/v1/events` to `src/api/v1/events.py:17` (`ingest_event`).
2. **Schema Validation (`src/schemas/event.py:10-65`):** FastAPI deserializes JSON into `EventCreate`:
   - `event_key` must be `1..100` chars; `customer_id > 0`; `monetary_value >= 0`.
   - `validate_and_normalize_event_type` strips whitespace and maps aliases (e.g., `"view_product"` / `"page_view"` $\rightarrow$ `"VIEW_PRODUCT"`, `"purchase"` $\rightarrow$ `"PURCHASE"`); rejects unknown types with HTTP `422`.
   - `validate_timestamp_not_future` normalizes naive datetimes to UTC and rejects timestamps $> 60$ seconds in the future with HTTP `422`.
3. **Dependency Injection (`src/core/database.py:35-45`):** `Depends(get_db)` opens a fresh `SessionLocal()` session for this single request.
4. **Pre-Insert Idempotency Check (`src/services/event_service.py:28-50`):**
   - Strips `event_key` and calls `EventRepository.get_by_key(clean_key)` (`SELECT * FROM events WHERE event_key = :key`).
   - If found: compares `customer_id`, `event_type`, `Decimal(str(monetary_value))`, and `event_payload`. Exact match returns `(existing, False)`, causing `events.py:31-32` to override status from `201` to `200 OK`. Mismatch raises `HTTPException(409 Conflict)`.
5. **Customer Existence Guard (`src/services/event_service.py:52-58`):** Calls `CustomerRepository.get_by_id(dto.customer_id)`; missing customer raises `404 Not Found`.
6. **Persist & Race-Condition Recovery (`src/services/event_service.py:60-95`):**
   - Calls `EventRepository.create(event)` (`add` + `flush`) then `self.db.commit()`.
   - If a concurrent thread committed the exact same `event_key` between step 4 and step 6, the database `UNIQUE` index (`ix_events_event_key`) rejects the second insert.
   - `except Exception as exc:` executes `self.db.rollback()`, re-queries `self.event_repo.get_by_key(clean_key)`, checks payload equivalence again, and safely returns `(concurrent_event, False)` (`200 OK`) or raises `409 Conflict` without ever returning a `500`.
7. **Cleanup (`src/core/database.py:44-45`):** Generator `finally: db.close()` returns the connection cleanly.

---

## 4. Deep Dive into Implementation

### 4.1 Audience Segmentation Engine (`src/repositories/segment_repository.py`, `src/services/segment_service.py`)

- **Responsibility:** Evaluates dynamic cohort filters purely inside the database engine and returns either full qualifying `Customer.id` lists (`get_matching_customer_ids`, lines 15–65) or `(total_count, sample_customers[:20])` (`preview_segment`, lines 67–141).
- **Internal Logic:**
  1. Computes UTC cutoff timestamps in Python: `activity_cutoff = now - timedelta(days=activity_days)` and optionally `purchase_cutoff = now - timedelta(days=exclude_purchase_days)`.
  2. **Rule 1 (City):** `func.lower(Customer.city) == city.strip().lower()` when `city` is non-empty whitespace.
  3. **Rule 4 (Consent):** `Customer.consent_email.is_(True)` when `require_marketing_consent=True`.
  4. **Rule 2 (Qualifying Activity via `EXISTS`):**
     ```python
     activity_types = ["VIEW_PRODUCT", "ADD_TO_CART", "page_view", "product_view", "cart_abandoned"]
     activity_subquery = exists(
         select(Event.id).where(
             Event.customer_id == Customer.id,
             Event.event_type.in_(activity_types),
             Event.event_timestamp >= activity_cutoff,
             Event.event_payload["category"].as_string() == product_category.strip(),
         )
     )
     ```
  5. **Rule 3 (Purchase Suppression via `~exists` / `NOT EXISTS`):** Only added when `exclude_purchase_days is not None and exclude_purchase_days > 0`, checking `Event.event_type.in_(["PURCHASE", "purchase"])` within `purchase_cutoff` for the same category.
- **Complexity (Theoretical):**
  - **Without Indexes:** $O(C \cdot E)$ time (nested loop full scans across $C$ customers and $E$ events for both `EXISTS` and `NOT EXISTS`), $O(R)$ space where $R$ is returned rows ($\le 20$ for preview, $|M|$ for campaign materialization).
  - **With Composite Index `ix_events_customer_type_time`:** For each candidate customer matching city/consent ($C'$), each correlated subquery performs an index range seek bounded by `(customer_id, event_type, event_timestamp >= cutoff)` in $O(\log E + k)$ where $k$ is scanned index entries until the first matching JSON category (short-circuits immediately on match).
- **Important Edge Cases & Quirks Found in Code:**
  - **JSON Category Case-Sensitivity:** Unlike `Customer.city` (wrapped in `func.lower()`), `Event.event_payload["category"].as_string() == product_category.strip()` is **case-sensitive** (`"Electronics"` != `"electronics"`). Note that `tests/test_segment_edge_cases.py:6` is named `test_segment_case_insensitive_and_whitespace_category`, but actually passes `"  bengaluru  "` (city lowercase) and `"  Apparel  "` (matching case for category).
  - **Code Duplication:** `get_matching_customer_ids()` (lines 24–63) and `preview_segment()` (lines 83–127) duplicate the entire predicate-building logic instead of sharing a private helper `_build_conditions(...)`.
  - **Two-Query Non-Snapshot Behavior in `preview_segment`:** `count_stmt` and `sample_stmt` are executed sequentially without locking; under concurrent writes, `matching_count` and `sample_customers` could theoretically reflect slightly different points in time under `READ COMMITTED`. Also, `count_stmt` still scans all matching rows even when >20 match.

### 4.2 Idempotent Event Ingestion (`src/services/event_service.py`, `src/schemas/event.py`)

- **Responsibility:** Validates incoming events, guarantees exactly-once insertion per `event_key`, enforces payload immutability per key, and prevents foreign key crashes on unknown customers.
- **Key Implementation Details:**
  - **Type Normalization (`src/schemas/event.py:35-53`):** Maps `"view_product"`, `"page_view"`, `"product_view"` $\rightarrow$ `"VIEW_PRODUCT"`; `"add_to_cart"`, `"cart_abandoned"` $\rightarrow$ `"ADD_TO_CART"`; `"purchase"` $\rightarrow$ `"PURCHASE"`. **Subtle mismatch:** `ALLOWED_EVENT_TYPES` (line 7) and the DB `CheckConstraint` (`src/models/event.py:50`) include `'email_open'`, yet the Pydantic validator rejects `'email_open'` with `422`!
  - **Clock Drift Tolerance (`src/schemas/event.py:55-65`):** Allows `event_timestamp` up to `60` seconds ahead of server UTC time to tolerate client clock skew, rejecting anything further in the future.
  - **Payload Equivalence Check (`src/services/event_service.py:33-36`):** Checks `(customer_id, event_type, Decimal(monetary_value), event_payload)`. **Edge Case:** `event_timestamp` is intentionally or unintentionally **excluded** from this equivalence check, meaning replaying the same `event_key` with a different `event_timestamp` returns `200 OK` with the original event rather than `409 Conflict`.
  - **Why `self.db.rollback()` + Re-query Instead of `db.refresh()`:** When `self.db.commit()` fails due to a concurrent duplicate `event_key` insert, the uncommitted `Event` object has `id=None` and the session enters a failed transaction state. Rolling back and calling `get_by_key(clean_key)` cleanly fetches the winning thread's persisted row. (Broad `except Exception` catches `IntegrityError` as well as SQLite lock/busy exceptions, though if `concurrent_event` is `None` it logs and re-raises).

### 4.3 Transactional Campaign Materialization (`src/services/campaign_service.py`, `src/repositories/campaign_repository.py`)

- **Responsibility:** Atomically creates a `Campaign` row (forced `status="active"`), queries qualifying customer IDs via `SegmentRepository`, and persists `(campaign_id, customer_id)` rows into `campaign_audience`.
- **Internal Mechanics:**
  1. `self.campaign_repo.create(campaign)` calls `db.add(campaign)` + `db.flush()` (`src/repositories/campaign_repository.py:16-20`). `flush()` sends the `INSERT INTO campaigns` SQL inside the open transaction so PostgreSQL/SQLite assigns `campaign.id` without committing!
  2. `SegmentRepository.get_matching_customer_ids(...)` runs within that same transaction.
  3. `CampaignRepository.bulk_insert_audience(campaign.id, matching_ids)` builds `CampaignAudience` objects in Python memory and calls `self.db.add_all(memberships)` + `self.db.flush()`.
  4. `self.db.commit()` atomically makes both `campaigns` and `campaign_audience` visible. Any exception runs `self.db.rollback()`, undoing the flushed `Campaign` row as well.
- **Complexity & Scale Limit:** Time is $O(M)$ to construct $M$ ORM objects and insert $M$ rows; Space is $O(M)$ RAM in Python (`matching_ids` list + `memberships` list of ORM models). For millions of customers, `INSERT INTO campaign_audience SELECT ...` or chunked Core `insert()` would avoid Python memory bloat.

### 4.4 RFM Customer Analytics & Aggregation (`src/repositories/customer_repository.py`, `src/services/analytics_service.py`)

- **Responsibility:** Computes per-customer Recency (`days since last_active_at`), Frequency (`total_events`), and Monetary (`total_spend` across `PURCHASE` events only), and assigns one of 6 marketing personas.
- **SQL Aggregation (`src/repositories/customer_repository.py:35-84`):**
  - Uses `LEFT OUTER JOIN events` so customers with **zero events** still appear (`total_events = 0`, `total_spend = 0`, `last_active_at = None`).
  - Uses conditional aggregation `func.sum(case((Event.event_type == "PURCHASE", Event.monetary_value), else_=0))` so only `PURCHASE` events contribute to revenue. **Subtle nuance:** Because `EventCreate` normalizes `"purchase"` $\rightarrow$ `"PURCHASE"`, API-ingested events match `"PURCHASE"`; however, `scripts/seed_data.py` inserts lowercase `"purchase"`, so running RFM directly on `seed_data.py` rows would yield `$0.00` spend for seeded lowercase `"purchase"` rows!
- **Persona Classification Logic (`src/services/analytics_service.py:54-75`):**
  - `Champion`: `total_spend >= 100.0` AND `recency_days <= 30`
  - `Recent Buyer`: `0 < total_spend < 100.0` AND `recency_days <= 30`
  - `At Risk`: `total_spend > 0` AND (`recency_days is None` or `recency_days > 30`)
  - `Engaged Prospect`: `total_spend == 0`, `total_events >= 2`, `recency_days <= 30`
  - `New Lead`: `total_spend == 0`, `total_events == 1`, `recency_days <= 30`
  - `Dormant`: `total_events == 0`, OR `total_spend == 0` and `recency_days > 30`
- **Important Subtle Bug / Limitation Found in Code (`analytics_service.py:25, 77-85`):**
  1. `get_rfm_aggregation_data(limit=limit)` applies `LIMIT` (default `50`) in SQL ordered by `(total_spend DESC, total_events DESC)` **before** Python filters by `min_spend` or `segment_filter`! If >50 customers exist, filtering `?segment=New Lead` only searches the top 50 spenders/actors and may miss leads further down.
  2. `cohort_breakdown` and `total_revenue` accumulate totals across **all** fetched rows *before* the `if min_spend ... continue` and `if segment_filter ... continue` checks, while `total_customers` returns `len(customer_metrics)` (the filtered count).

### 4.5 Customer Profile & Session Lifecycle (`src/services/customer_service.py`, `src/core/database.py`)

- `CustomerService.create_customer()` normalizes `email` (`lower().strip()`), uppercases `country`, performs an optimistic pre-check (`get_by_email`), and wraps `commit()` in `except IntegrityError` to translate concurrent duplicate email races into `409 Conflict`.
- `CustomerService.update_customer()` uses `dto.model_dump(exclude_unset=True)` so omitted JSON fields are preserved while explicitly passing `"city": null` clears the city (`PATCH` semantics).
- `get_db()` (`src/core/database.py:35-45`) yields a `SessionLocal()` instance (`autocommit=False, autoflush=False`) and guarantees `rollback()` on exceptions + `close()` in `finally`.

### 4.6 Frontend UI Files & Scripts (`src/static/index.html`, `viewer.html`, `scripts/*`)

- `src/static/index.html` (served at `GET /` via `src/main.py:40-45`): Interactive playground calling real `POST /api/v1/segments/preview`, **but** KPI summary cards (`33 / 33`, `96% Cov`) and initial table rows are hardcoded HTML, and `loadCustomers()` (`line 350`) is an empty stub.
- `viewer.html`: Pure static client-side HTML/JS demo with 5 tabs (Audience Simulator using hardcoded JS array, RFM tab, Customers, Events, Benchmark). Does **not** communicate with FastAPI; its numbers/cities (`Amit Patel` in Bengaluru, `$255` revenue, `10 repetitions` in Benchmark tab) are illustrative mock data that differ from `scripts/seed_data.py` and `docs/resume-evidence.md`.

---

## 5. Technology Stack & Justification

| Technology | Exact Version in `.venv` | Role in Project | Why Selected | Key Alternatives | Why Alternatives Were Not Chosen / Limitations |
|---|---|---|---|---|---|
| **Python** | `3.12.4` | Core runtime language | Rapid backend/data engineering velocity, strong ecosystem (`FastAPI`, `SQLAlchemy`, `Pydantic`), type hints | Go, Java (Spring Boot), Node.js/TypeScript | Python has slower raw CPU throughput and GIL for CPU-bound tasks, though I/O-bound DB web handlers release GIL during socket I/O |
| **FastAPI + Starlette** | `0.163.2` / `0.52.1` | REST API framework, OpenAPI docs, DI (`Depends`), `TestClient` | Automatic Swagger/ReDoc generation, Pydantic v2 integration, lightweight vs Django | Flask, Django REST Framework | Flask lacks native typed schema validation/OpenAPI; DRF carries unneeded ORM/admin bloat. Note: `starlette` was pinned `<1.0.0` in `requirements.txt` because `>=1.0` broke `TestClient` compatibility |
| **Uvicorn** | `>=0.32.0` (`uvicorn[standard]`) | ASGI web server | Serves FastAPI app and dispatches sync endpoints in AnyIO worker threadpool | Gunicorn + Uvicorn workers, Hypercorn | Single Uvicorn process (`--port 8000`) lacks multi-worker process supervision unless run under Gunicorn/process manager in production |
| **Pydantic + pydantic-settings** | `2.14.3` | Request/response DTOs, custom validators, `.env` config loading | Fast Rust-backed (`pydantic-core`) validation, `from_attributes=True`, typed `BaseSettings` | Marshmallow, dataclasses | Extra serialization overhead vs raw dicts on massive payloads, negligible here vs `LIMIT 20/50` outputs |
| **SQLAlchemy** | `2.1.9` | Sync ORM & Core SQL query builder, dialect variants | 2.0 `Mapped` typing, explicit transactions, seamless `PostgreSQL` / `SQLite` abstraction | Raw `psycopg2` SQL, Tortoise ORM, Prisma | Sync engine blocks a worker thread per DB wait (unlike `asyncpg`), but gives deterministic transaction boundaries and simpler debugging |
| **Alembic** | `1.20.1` | Schema migration versioning | Autogenerates DDL diffs from `Base.metadata`; `render_as_batch=True` supports SQLite `ALTER` | Flyway, raw `.sql` migration scripts | Single initial migration (`b7d66650bce9`) only; adding complex custom PG partial/GIN indexes requires manual `op.execute()` |
| **SQLite** | `3.45.3` | Active local runtime, test runner, and benchmark engine | Zero-setup embedded file DB; deterministic local reproducibility | Live PostgreSQL container (`Docker` / local service) | **Major limitation:** No true concurrent multi-writer MVCC (file-level write locking), no native `JSONB` GIN indexes, no table partitioning, no `READ COMMITTED` snapshot parity with PostgreSQL |
| **PostgreSQL + psycopg2-binary** | Target DB (`psycopg2-binary>=2.9.10`) | Production database target configured in `.env.example` | ACID, `JSONB` + GIN indexing, concurrent MVCC writes, range partitioning | MySQL, MongoDB | Relational joins + strict foreign keys + `JSONB` make PostgreSQL superior to pure NoSQL (MongoDB) or basic MySQL for CDP profiles + semi-structured events; requires external server |
| **Pytest + pytest-cov + HTTPX** | Pytest `9.2.0` (`pytest-cov>=5.0`, `httpx>=0.27.2`) | Automated unit, integration, concurrency, and coverage testing | Fixtures (`conftest.py`), `monkeypatch`/`unittest.mock`, clean parametrized assertions | `unittest`, `locust` | No load-testing framework (`locust`/`k6`) is included yet |

### Likely Technology Interview Questions (Quick Answers)
- *"Why FastAPI over Flask/Django?"* $\rightarrow$ Native Pydantic v2 request/response validation, automatic OpenAPI `/docs`, and clean `Depends(get_db)` generator lifecycle without Django ORM coupling.
- *"Why SQL instead of MongoDB for customer events?"* $\rightarrow$ We need strict ACID multi-table transactions (`campaigns` + `campaign_audience`), relational foreign-key integrity, and fast semi-joins across profiles and events—while `JSON`/`JSONB` in `events.event_payload` still captures flexible schema-less product attributes.
- *"What breaks if you swap SQLite for PostgreSQL?"* $\rightarrow$ Nothing in `src/` ORM queries (due to `BigIntID` and `JSON.with_variant(JSONB)` and parameterized `datetime` filters), **except** `scripts/benchmark_segmentation.py` and `scripts/verify_data.py` contain SQLite-specific raw SQL (`AUTOINCREMENT`, `datetime('now', '-30 days')`, `json_extract(...)`, `c.consent_email = 1`) that must be adapted for PostgreSQL.

---

## 6. Metrics, Measurements, Benchmarks & Justification

### 6.1 Complete Inventory of Verified & Unverified Metrics

| Metric Name | Where Produced | Latest Verified Value (Live Dec 8, 2026) | Earlier Documented Value (`docs/resume-evidence.md`) | Engine / Scope | Verification Status |
|---|---|---|---|---|---|
| **Baseline Median Query Latency** | `scripts/benchmark_segmentation.py` | **248.37 ms** (Min: 190.64 ms, Max: 329.99 ms) | **194.91 ms** (Min: 184.85 ms, Max: 230.33 ms) | SQLite 3.45.3, 5k customers, 50k events, 30 runs | **Verified (SQLite)** |
| **Indexed Median Query Latency** | `scripts/benchmark_segmentation.py` | **12.13 ms** (Min: 11.86 ms, Max: 13.27 ms) | **9.21 ms** (Min: 8.34 ms, Max: 13.00 ms) | SQLite 3.45.3 + 2 composite indexes, 30 runs | **Verified (SQLite)** |
| **Baseline p95 Tail Latency** | `scripts/benchmark_segmentation.py` | **306.37 ms** | **221.96 ms** | SQLite 3.45.3, 30 runs | **Verified (SQLite)** |
| **Indexed p95 Tail Latency** | `scripts/benchmark_segmentation.py` | **12.62 ms** | **12.84 ms** | SQLite 3.45.3, 30 runs | **Verified (SQLite)** |
| **Index Speedup Ratio** | `scripts/benchmark_segmentation.py:251` | **20.48x faster** (**95.12%** median reduction) | **21.16x faster** (**95.27%** median reduction) | Derived (`Baseline / Indexed`) | **Verified (SQLite)** |
| **Test Suite Pass Rate** | `pytest --cov=src` | **37 / 37 passed (100%)** in **3.75 s** | `33 / 33` in `3.44 s` (stale in `README.md` & `index.html`) | SQLite `test_runner.db`, 1 deprecation warning | **Verified** |
| **Statement Code Coverage** | `pytest --cov=src --cov-report=term-missing` | **95%** (`748` statements, `35` missed) | `96%` (pre-RFM feature) | Line/statement coverage across `src/` | **Verified** |
| **RFM Metrics (`R`, `F`, `M`)** | `AnalyticsService` + `CustomerRepository` | Unit-tested on synthetic fixtures (e.g., `$400.00` rev across 4 users) | Hardcoded `$255.00` in `viewer.html` | SQL `GROUP BY` + `SUM(CASE)` | **Verified in code/tests; `viewer.html` hardcoded** |
| **PostgreSQL `EXPLAIN ANALYZE`** | Claimed in early git history, corrected in `df14668` | Not executed on PostgreSQL | Replaced with SQLite `EXPLAIN QUERY PLAN` | No PostgreSQL instance locally | **Unverified on PostgreSQL** |
| **Throughput (RPS) / Load Latency** | Not implemented | None | Not measured | No `locust`/`k6` load test | **Unverified / Not Measured** |

---

### 6.2 Deep Analysis of Each Metric

#### Metric 1: Segmentation Query Median Execution Time ($L_{\text{median}}$)
1. **What it measures:** Wall-clock time from issuing SQLite `conn.execute(text(SEGMENTATION_SQL)).fetchall()` to receiving up to 20 matching rows, taking the 50th percentile across $N=30$ repetitions after 1 warmup run.
2. **Relevance:** Marketing preview endpoints must return near-instantly (`< 50 ms`) so interactive rule-builders remain responsive without spinning spinners or blocking Uvicorn threads.
3. **Mathematical Formula:**
   For sorted ascending durations $D = [d_0, d_1, \dots, d_{N-1}]$ with $N=30$ (even), Python's `statistics.median(D)` computes:
   $$L_{\text{median}} = \frac{d_{N/2 - 1} + d_{N/2}}{2} = \frac{d_{14} + d_{15}}{2}$$
   where $d_i = (t_{\text{end},i} - t_{\text{start},i}) \times 1000\text{ ms}$ via `time.perf_counter()`.
4. **How calculated & Source:** `scripts/benchmark_segmentation.py:176-201` (`benchmark_query`).
5. **Workload:** Deterministic `random.seed(42)` dataset in `benchmark_engine.db`: 5,000 customers across 6 cities (75% `consent_email = 1`), 50,000 events across 4 categories and 4 event types (`VIEW_PRODUCT` twice, `ADD_TO_CART`, `PURCHASE`), 60-day history.
6. **Measured vs. Baseline:**
   - **Live Run (Dec 8, 2026):** `248.37 ms` (no index) $\rightarrow$ `12.13 ms` (indexed).
   - **Prior Run (Nov 18, 2026 in docs):** `194.91 ms` (no index) $\rightarrow$ `9.21 ms` (indexed).
   - **Percentage Improvement:**
     $$\text{Improvement \%} = \frac{L_{\text{old}} - L_{\text{new}}}{L_{\text{old}}} \times 100$$
     - Live run: $\frac{248.37 - 12.13}{248.37} \times 100 = 95.12\%$ reduction (**20.48x** speedup).
     - Earlier run: $\frac{194.91 - 9.21}{194.91} \times 100 = 95.27\%$ reduction (**21.16x** speedup).
7. **Why it improved:** `EXPLAIN QUERY PLAN` changed from nested full table scans (`SCAN c`, `SCAN e`, `SCAN pe`) to B-Tree index seeks (`SEARCH c USING INDEX ix_customers_consent_city (consent_email=?)`, `SEARCH e USING INDEX ix_events_customer_type_time (customer_id=? AND event_type=? AND event_timestamp>?)`).
8. **What it does NOT tell us:**
   - Latency of `SegmentRepository.preview_segment()` in production, which runs a second `COUNT(Customer.id)` query without `LIMIT 20`.
   - Performance on a cold OS page cache, under concurrent writes, across a TCP network hop to PostgreSQL, or with multi-million-row event tables exceeding RAM.
9. **Fairness & Factors Affecting Variance:** Both scenarios ran on the exact same `benchmark_engine.db` rows within the same script invocation with 1 warmup query. Variance between the Nov 18 run (9.21 ms) and Dec 8 run (12.13 ms) is explained by Windows 11 CPU power/thermal scaling and background processes. Also, `SEGMENTATION_SQL` uses `LIMIT 20` on `'bengaluru'`, stopping once 20 Bengaluru matches are found rather than scanning all 5,000 customers.
10. **How to improve further:**
    - Add a functional/expression index `CREATE INDEX ix_customers_consent_lower_city ON customers (consent_email, LOWER(city))` (note: current `src/models/customer.py` doesn't even have `city` indexed, only `(consent_email, country)`!).
    - In PostgreSQL, add a GIN index on `events.event_payload` (or extract `category` as a generated/indexed column) so category filtering doesn't require parsing JSON for every timestamp-matched row.

#### Metric 2: Tail Latency ($p_{95}$)
1. **What it measures:** The 95th percentile execution time—the upper latency bound experienced by 95% of queries.
2. **Relevance:** Averages hide occasional stalls caused by OS scheduling, garbage collection, or worst-case index key scans. In production SLAs, tail latency dictates P95 timeout budgets.
3. **Formula in Code (`scripts/benchmark_segmentation.py:190`):**
   $$L_{p95} = D\left[\left\lfloor 0.95 \times N \right\rfloor\right]$$
   For $N=30$, $\lfloor 0.95 \times 30 \rfloor = \lfloor 28.5 \rfloor = 28$ (0-indexed, i.e. the 29th slowest value out of 30).
4. **Measured Values:** Dropped from **306.37 ms** $\rightarrow$ **12.62 ms** (live run, **95.88%** reduction) and from **221.96 ms** $\rightarrow$ **12.84 ms** (earlier run, **94.22%** reduction). Notice how tight the spread became after indexing: Min `11.86 ms` to Max `13.27 ms` (`1.41 ms` range) vs. `190.64 ms` to `329.99 ms` (`139.35 ms` range) unindexed!
5. **Limitation:** With only $N=30$, the 95th percentile is a single sample near the maximum (`index 28 of 29`), making it sensitive to one OS jitter spike (`N >= 200` is preferable for stable p95/p99).

#### Metric 3: Test Suite Pass Rate & Execution Time
1. **Definition:** $\text{Pass Rate} = \frac{\text{Passed Tests}}{\text{Total Executed Tests}} \times 100$.
2. **Measured Value:** $37 / 37 = 100\%$ passing in `3.75 s` (Pytest `9.2.0` on Windows 11, Python `3.12.4`, executed with `BypassSandbox: true` because Windows sandbox blocks AnyIO Proactor `socketpair()` used by `TestClient`).
3. **What it does NOT tell us:** Pass rate depends on test quality—for instance, `test_database_failure_during_audience_insertion_triggers_rollback` mocks `bulk_insert_audience`, and `test_health_check_database_failure` mocks `get_db`. Also, `tests/` runs against SQLite (`test_runner.db`), not PostgreSQL.

#### Metric 4: Statement Code Coverage ($C_{\text{stmt}}$)
1. **Formula:**
   $$C_{\text{stmt}} = \frac{\text{Executed Statements}}{\text{Total Executable Statements}} \times 100 = \frac{748 - 35}{748} \times 100 = 95.32\% \approx 95\%$$
2. **Source:** `pytest --cov=src --cov-report=term-missing -v` across all `src/` modules.
3. **Exact Uncovered Lines (`35` missed statements):**
   - `src/core/database.py` (59% cov, missed lines `14, 37-45`): Non-SQLite `pool_pre_ping`/`pool_size` branch (`line 14`) and real `get_db()` generator (`lines 37-45`, bypassed by `conftest.py`'s `override_get_db`).
   - `src/main.py` (87% cov, missed `42-45`): Root HTML route `GET /` (`serve_dashboard()`).
   - `src/schemas/event.py` (95% cov, missed `63-64`): Future `event_timestamp` >60s rejection error path.
   - `src/services/analytics_service.py` (92% cov, missed `63, 68, 73, 84`): Minor persona branches (e.g., `At Risk` with `spend <= 100`, `Dormant` with old events, non-matching `segment_filter`).
   - `src/services/customer_service.py` (87% cov, missed `51-54, 92-95`): Generic non-IntegrityError exception rollback handlers.
   - `src/services/event_service.py` (93% cov, missed `87-95, 106`): Concurrent race-condition conflict (`409` inside `except` block) and 404 on `get_customer_history`.
   - `src/models/*.py` (93–95% cov): `__repr__()` debug methods.
4. **Limitation:** Statement coverage is NOT branch coverage and does not prove absence of concurrency or SQL dialect bugs.

#### Metric 5: RFM Analytical Metrics ($R$, $F$, $M$)
- **Recency ($R$):** $R = \max\big(0, \lfloor (t_{\text{now,UTC}} - \max(\text{event\_timestamp}))_{\text{days}} \rfloor\big)$ (`None` if 0 events).
- **Frequency ($F$):** $F = \text{COUNT}(\text{events.id})$ per `Customer.id` via `LEFT OUTER JOIN`.
- **Monetary ($M$):** $M = \sum_{e \in \text{events}} \mathbb{1}[e.\text{type} = \text{'PURCHASE'}] \cdot e.\text{monetary\_value}$ (defaults to `0.00`).
- **Total Revenue:** $\sum_{\text{rows returned by SQL}} M_i$ (note: sums across top-`limit` rows before Python `min_spend`/`segment` filters).

### 6.3 Conceptual Distinctions Required for Interviews

- **Theoretical Complexity vs. Actual Runtime:** Big-O ($O(\log E)$ vs $O(C \cdot E)$) ignores constant factors like SQLite C-extension vs Python FFI overhead, OS page cache residency, JSON string parsing (`json_extract`), and B-Tree node fanout. On 50,000 rows fitting completely in RAM (~few MBs), a sequential scan takes ~200–250 ms; on 50M rows spilling to SSD, the constant factor diverges dramatically.
- **Average Latency vs. Tail Latency ($p_{95}$):** Average (mean) is skewed by outliers and hides bimodal distributions (e.g., cache hits at 2 ms + disk misses at 400 ms). Median ($p_{50}$) shows typical experience; $p_{95}$ captures worst-case responsiveness for 1 in 20 requests.
- **Throughput vs. Latency:** Latency is duration of one query (ms); Throughput is requests completed per second (RPS). Adding worker threads can raise throughput while *increasing* per-request latency due to DB lock contention or connection pool queueing.
- **Offline Synthetic Benchmark vs. Real-World Performance:** `benchmark_segmentation.py` runs single-threaded against static uniform synthetic data (`1/6` Bengaluru, `1/4` each category) with hot OS file cache and `LIMIT 20`. Production traffic introduces skewed hot customers (celebrities/bots with 100k events), concurrent `INSERT`s mutating B-Tree pages, network round-trips to PostgreSQL, and uncached `COUNT(*)` overhead.

---

## 7. Data Structures, Algorithms & Engineering Decisions

### 7.1 Core Data Structures & Algorithms in the Codebase

| Structure / Algorithm | Location | Problem Solved | Time Complexity | Space Complexity | Trade-offs & Alternatives |
|---|---|---|---|---|---|
| **Composite B-Tree Index (`ix_events_customer_type_time`)** | `src/models/event.py:54`, `benchmark_segmentation.py:235` | Avoids scanning all $E$ events for each customer | Seek: $O(\log E + k)$ where $k$ = matching window rows until category hit | $O(E)$ extra disk/cache index pages; $O(\log E)$ insert overhead per event | Faster reads vs slower `INSERT`s and extra storage. Alternative: Partial index (`WHERE event_type = 'PURCHASE'`) or `JSONB` GIN index on `event_payload` in PostgreSQL |
| **Correlated Semi-Join (`EXISTS`) & Anti-Join (`NOT EXISTS`)** | `src/repositories/segment_repository.py:41-63, 104-126` | Checks presence of view/cart and absence of recent purchase without row multiplication | Best-case $O(1)$ leaf hit after $O(\log E)$ seek due to short-circuiting | $O(1)$ per customer (no intermediate join buffer) | Beats `INNER JOIN + DISTINCT` (which duplicates rows and sorts/hashes) and `LEFT JOIN ... WHERE id IS NULL` (which materializes outer matches) |
| **Idempotency Lookup + Unique Constraint Fallback** | `src/services/event_service.py:28-95` | Prevents duplicate events under retries and concurrent threads | Normal: $O(\log E)$ unique index probe + $O(\log E)$ insert | $O(1)$ (compares scalar fields + payload dict) | Optimistic fast-path read avoids write-lock on retries; DB `UNIQUE` constraint closes the TOCTOU window |
| **Composite Primary Key `(campaign_id, customer_id)`** | `src/models/campaign_audience.py:12-21` | Guarantees a customer cannot appear twice in the same campaign | $O(\log A)$ uniqueness check + prefix index lookup by `campaign_id` | Eliminates surrogate `BIGINT id` column + extra unique index storage | Beats surrogate `id` + `UNIQUE(campaign_id, customer_id)` for bridge tables; slightly less convenient if future tables need a single-column FK to `campaign_audience` |
| **SQL Hash/Sort `GROUP BY` + Conditional `CASE` Aggregation** | `src/repositories/customer_repository.py:41-83` | Computes Recency, Frequency, Monetary per customer in 1 DB pass | $O(C + E + K \log K)$ (single pass over joined rows + sort top $K$) | $O(C)$ hash/group table for $C$ customers | Computes all 3 metrics in 1 query instead of 3 separate queries or $N+1$ Python queries |
| **Type Normalization Hash Map** | `src/schemas/event.py:40-48` | Canonicalizes legacy/client event aliases in $O(1)$ | $O(1)$ dict lookup | $O(1)$ static dict | Cleaner and easier to extend than chained `if/elif` |
| **`@lru_cache` Singleton Settings** | `src/core/config.py:25-28` | Parses `.env` once instead of disk I/O per request | $O(1)$ cached lookup | $O(1)$ | Must call `get_settings.cache_clear()` if env changes dynamically in tests |

### 7.2 Engineering Decisions Reflected in the Repository

1. **Modular Monolith vs. Microservices:** Single FastAPI deployable split logically by `api -> services -> repositories -> models`. Allows direct in-process ACID transactions between `CampaignRepository` and `SegmentRepository` with zero network hops or Saga orchestration.
2. **Synchronous SQLAlchemy 2.1 vs. `asyncio` / `asyncpg`:** Uses blocking sync SQLAlchemy sessions dispatched onto FastAPI/AnyIO's threadpool. Gives straightforward transaction boundaries (`flush`, `commit`, `rollback`) without `MissingGreenlet` lazy-load traps or coroutine cancellation edge cases.
3. **Materialized Snapshot (`campaign_audience`) vs. Dynamic Re-Evaluation:** `POST /campaigns` snapshots qualifying IDs at creation time into `campaign_audience`. Ensures auditability of *who* was targeted when the campaign launched, though audiences become stale if customers opt out later.
4. **Offset/Limit Pagination vs. Keyset Pagination:** Both `get_by_customer_id` (`event_repository.py:35-36`) and `get_paginated_audience` (`campaign_repository.py:72-73`) use `LIMIT/OFFSET` with deterministic ordering (`desc(event_timestamp)` / `order_by(Customer.id)`). Simple for UI paging, but $O(\text{offset} + \text{limit})$ at deep pages.

---

## 8. Database, APIs & System Design

### 8.1 Database Schema, Constraints & Indexes

| Table | Primary Key | Foreign Keys | Unique & Check Constraints | Indexes (`alembic/.../b7d66650bce9.py`) |
|---|---|---|---|---|
| **`customers`** | `id` (`BigIntID`, autoincrement) | None | `email` UNIQUE; `chk_customers_country_length`: `length(country) = 2` | `ix_customers_email` (unique); `ix_customers_consent_country` (`consent_email`, `country`) |
| **`events`** | `id` (`BigIntID`, autoincrement) | `customer_id -> customers.id` (`ON DELETE CASCADE`) | `event_key` UNIQUE; `chk_events_valid_type` (8 types); `chk_events_monetary_positive` (`monetary_value >= 0`) | `ix_events_event_key` (unique); `ix_events_customer_type_time` (`customer_id`, `event_type`, `event_timestamp`); `ix_events_timestamp` (`event_timestamp`) |
| **`campaigns`** | `id` (`BigIntID`, autoincrement) | None | `chk_campaigns_status`: `status IN ('draft','active','paused','completed')` | PK index on `id` |
| **`campaign_audience`** | Composite PK `(campaign_id, customer_id)` | `campaign_id -> campaigns.id` (`CASCADE`), `customer_id -> customers.id` (`CASCADE`) | `chk_campaign_audience_status`: `status IN ('qualified','sent','suppressed','failed')` | Composite PK `(campaign_id, customer_id)`; `ix_campaign_audience_customer` (`customer_id`) |

- **Normalization & Hybrid JSONB:** Profiles (`customers`) and campaign definitions (`campaigns`) are normalized (3NF) so email/consent updates occur in one place without duplicating customer details across 50,000 events. Meanwhile, `events.event_payload` and `campaigns.segment_rules` intentionally use `JSON`/`JSONB` to store heterogeneous category/SKU attributes without schema migrations per attribute.
- **ACID Properties in Action:**
  - *Atomicity:* `CampaignService` commits or rolls back `Campaign` + `CampaignAudience` together.
  - *Consistency:* `CheckConstraint`, `ForeignKey`, and `UNIQUE` constraints prevent negative spend, orphan events, or duplicate enrollments.
  - *Isolation:* Concurrent `event_key` inserts cannot both commit due to unique index locking/constraint checks.
  - *Durability:* Committed transactions persist to disk (`customer_engine.db` or PostgreSQL WAL).

### 8.2 Complete Implemented REST API Surface (Verified Against `src/api/v1/` & `src/main.py`)

| Method & Path | Handler File & Function | Request Input | Success Response | Error Codes Handled | Idempotency & Validation |
|---|---|---|---|---|---|
| `GET /` | `src/main.py:40` (`serve_dashboard`) | None | `200 OK` (`HTMLResponse` serving `src/static/index.html`) | None (fallback HTML if file missing) | Idempotent read; hidden from OpenAPI (`include_in_schema=False`) |
| `GET /api/v1/health` | `health.py:20` (`check_health`) | None | `200 OK` (`status`, `app_name`, `environment`, `database="connected"`) | `503 Service Unavailable` if `SELECT 1` fails | Idempotent readiness probe |
| `POST /api/v1/customers` | `customers.py:13` (`create_customer`) | `CustomerCreate` (`email`, `first_name`, `last_name`, `country` 2-char, optional `city`, `consent_email`, `consent_sms`) | `201 Created` (`CustomerResponse`) | `409 Conflict` (duplicate email), `422` (bad email/country) | Not idempotent; normalizes email lowercase + country uppercase |
| `GET /api/v1/customers/{customer_id}` | `customers.py:53` (`get_customer`) | Path `customer_id: int` | `200 OK` (`CustomerResponse`) | `404 Not Found`, `422` (non-int ID) | Idempotent read |
| `PATCH /api/v1/customers/{customer_id}` | `customers.py:68` (`update_customer`) | Path `customer_id` + `CustomerUpdate` (`first_name`, `last_name`, `city`, `consent_email`, `consent_sms`) | `200 OK` (`CustomerResponse`) | `404 Not Found`, `422` | Idempotent partial update (`exclude_unset=True`) |
| `GET /api/v1/customers/analytics/rfm` | `customers.py:28` (`get_customer_rfm_analytics`) | Query `min_spend: float?`, `segment: str?`, `limit: int=50 (1..500)` | `200 OK` (`RFMAnalyticsResponse`) | `422` (invalid limit/type) | Idempotent read; **declared before `/{customer_id}`** so FastAPI doesn't treat `"analytics"` as `int` |
| `POST /api/v1/events` | `events.py:11` (`ingest_event`) | `EventCreate` (`event_key`, `customer_id>0`, `event_type`, `event_timestamp`, `monetary_value>=0`, `event_payload`) | `201 Created` (new) or `200 OK` (exact replay) | `404` (unknown customer), `409` (key reused w/ different payload), `422` | Strictly idempotent on `event_key` |
| `GET /api/v1/customers/{customer_id}/events` | `events.py:36` (`get_customer_events`) | Path `customer_id`, Query `limit=100 (1..500)`, `offset=0 (>=0)` | `200 OK` (`List[EventResponse]`) | `404` (unknown customer), `422` | Idempotent read, `DESC(event_timestamp)` |
| `POST /api/v1/segments/preview` | `segments.py:10` (`preview_segment`) | `SegmentPreviewRequest` (`city?`, `product_category`, `activity_days 1..365`, `exclude_purchase_days 1..365?`, `require_marketing_consent=True`) | `200 OK` (`matching_count`, `sample_customers` max 20, `applied_filters`) | `422` (invalid bounds) | Read-only `POST` (used to support complex structured filter body cleanly) |
| `POST /api/v1/campaigns` | `campaigns.py:14` (`create_campaign`) | `CampaignCreate` (`name`, `description?`, `segment_rules: SegmentPreviewRequest`) | `201 Created` (`CampaignResponse` w/ `audience_count`) | `422` (invalid name/rules), `500` (if DB crash forces rollback) | Not idempotent (creates new campaign each call) |
| `GET /api/v1/campaigns/{campaign_id}/audience` | `campaigns.py:33` (`get_campaign_audience`) | Path `campaign_id`, Query `limit=50 (1..500)`, `offset=0 (>=0)` | `200 OK` (`CampaignAudienceListResponse`) | `404` (unknown campaign), `422` | Idempotent paginated read |

> **Security Note:** Authentication, authorization (JWT/API keys), and rate limiting are **NOT implemented**. `CORSMiddleware` in `src/main.py:31-37` sets `allow_origins=["*"]` with `allow_credentials=True`.

### 8.3 Behavior at 10x / 100x Scale
- **10x Users / Events (50k customers, 500k events):** Segmentation query latency remains bounded if PostgreSQL uses `ix_events_customer_type_time` + a `(consent_email, LOWER(city))` index + GIN index on `event_payload`, though `COUNT(*)` in `preview_segment` and in-memory `matching_ids` in `create_campaign_with_audience` will begin taking hundreds of milliseconds.
- **100x Users / Events / RPS (500k+ customers, 5M–50M events, 5,000+ req/s):**
  1. SQLite breaks immediately on concurrent writes (`database is locked`).
  2. Synchronous FastAPI threads saturate `SessionLocal` pool (`pool_size=10, max_overflow=20` = 30 max PG connections).
  3. Bulk campaign materialization (`add_all` on 500k ORM objects) stalls HTTP requests past gateway timeouts (504) and spikes Python RAM.
  4. `events` table bloat slows B-Tree writes without time-based partitioning, and `OFFSET` pagination degrades linearly on deep pages.

---

## 9. Testing, Reliability & Failure Scenarios

### 9.1 Testing Strategy & Suite Breakdown (37 Tests, 95% Coverage)

- **Isolation Fixture (`tests/conftest.py`):** Uses a file-based SQLite DB (`./test_runner.db`) with `NullPool` (`check_same_thread=False`, `timeout=30`) rather than `:memory:` `StaticPool`, allowing `ThreadPoolExecutor` threads in `test_concurrency.py` to open independent database connections safely. Every test drops and recreates all 4 tables (`Base.metadata.drop_all` / `create_all`) for zero cross-test state leakage.

| Test File | Count | Scope & What It Verifies | Mocks / Special Setup |
|---|---|---|---|
| `tests/test_health.py` | 2 | `GET /health` `200 OK` + mocked `MagicMock` session throwing exception $\rightarrow$ `503 Service Unavailable` | Overrides `get_db` with broken mock session |
| `tests/test_customers.py` | 6 | Registration `201`, duplicate email `409`, invalid country/email `422`, empty/partial/null `PATCH`, missing customer `404` | Real `TestClient` + SQLite |
| `tests/test_events.py` | 6 | `VIEW_PRODUCT`/`ADD_TO_CART`/`PURCHASE` `201`, exact idempotent replay `200` (1 row in DB), conflicting payload `409`, unknown customer `404`, reverse-chronological history, invalid type & negative value `422` | Real `TestClient` + SQLite |
| `tests/test_segments.py` | 6 | End-to-end 5-user cohort evaluation: matching user, wrong city, unmatched category, `exclude_purchase_days` toggling, `require_marketing_consent` toggling, empty result | Real `TestClient` + SQLite |
| `tests/test_segment_edge_cases.py` | 3 | Whitespace/case handling on city (`"  bengaluru  "`) & whitespace on category (`"  Apparel  "`), purchase 16d ago outside 14d exclusion qualifies, purchase in `'Books'` does not suppress `'Electronics'` | Real `TestClient` + SQLite |
| `tests/test_campaigns.py` | 8 | Atomic campaign materialization + audience pagination, empty audience (`count=0`), negative `activity_days` `422`, purchase suppression inside campaign, missing campaign `404`, direct `IntegrityError` on duplicate composite PK `(campaign_id, customer_id)`, simulated crashes in `bulk_insert_audience` & `get_matching_customer_ids` proving `db.rollback()` leaves 0 campaign rows | `unittest.mock.patch` on repository methods for crash tests |
| `tests/test_concurrency.py` | 2 | **10 concurrent threads** posting identical `event_key` $\rightarrow$ all `201`/`200`, zero `500`s, `COUNT == 1`; **8 concurrent threads** registering same email $\rightarrow$ one `201`, rest `409`, `COUNT == 1` | `concurrent.futures.ThreadPoolExecutor` |
| `tests/test_analytics.py` | 4 | Empty DB `RFMAnalyticsResponse`, 4-user persona check (`Champion`, `At Risk`, `Engaged Prospect`, `Dormant` + `total_revenue = 400.0`), `?min_spend=100`, `?segment=New Lead` | Real `TestClient` + SQLite |

- **Not Currently Tested:**
  - `GET /` HTML dashboard (`src/main.py:42-45`).
  - Future timestamp $>60$s rejection (`src/schemas/event.py:63-64`).
  - Concurrent **conflicting** payload race condition in `EventService` (`src/services/event_service.py:87-93`).
  - Live **PostgreSQL** execution (Alembic migrations on PG, `JSONB ->>`, PG `IntegrityError` under `READ COMMITTED`).
  - Pagination boundary tests (`offset`/`limit` on `/customers/{id}/events` and `/campaigns/{id}/audience`), `RFM` `limit`-before-filter edge case, and load/stress testing.

### 9.2 Failure Scenarios & System Behavior Matrix

| Failure Scenario | Why It Happens | Current System Behavior | Handled? | Ideal Production Handling |
|---|---|---|---|---|
| **Malformed JSON / Negative spend / Bad ISO country** | Buggy client SDK or malicious input | Pydantic rejects at router boundary with `422 Unprocessable Content` before service/DB | **Yes** | Current handling is solid |
| **Duplicate event retry (serial or concurrent)** | Network timeout causes client retry | Returns `200 OK` with original event; DB unique key blocks duplicate row | **Yes** | Current handling is solid; add `event_timestamp` to equality check if desired |
| **Event key reused with changed amount/type** | Buggy producer reusing IDs | Raises `409 Conflict` cleanly (except if caught concurrently — lines 87-93 are untested) | **Yes** (untested in concurrent race branch) | Add concurrent conflicting-payload test |
| **DB crash mid-campaign creation** | Disk full, lock timeout, constraint failure during bulk insert | `CampaignService` runs `db.rollback()`; zero orphan campaign persists; exception re-raises as HTTP `500` | **Yes** (verified via mocks) | Catch DB errors in router/exception handler to return clean JSON `500`/`503` instead of raw stack trace in debug |
| **Database unreachable** | PostgreSQL down / network split | `/api/v1/health` returns `503`; other endpoints fail with unhandled `OperationalError` (500) | **Partial** (`health` only) | Global FastAPI exception handler for `SQLAlchemyError` returning structured `503` |
| **Submitting `email_open` event type via API** | DB check constraint allows it, `EventCreate` validator rejects it | API returns `422` even though schema metadata implies it's allowed | **Inconsistent** | Align `EventCreate` validator with `ALLOWED_EVENT_TYPES` |
| **Massive campaign audience (500k+ users)** | Broad segment filter (e.g., all opted-in users) | Synchronous HTTP request materializes 500k `CampaignAudience` ORM objects in RAM; risks OOM or HTTP timeout | **No** | Async background job (`202 Accepted`) + SQL `INSERT INTO ... SELECT` or chunked keyset batches |
| **Customer withdraws consent (`PATCH consent_email=false`)** | User unsubscribes after campaign creation | Updates `customers` row only; customer remains `qualified` inside existing `campaign_audience` snapshots | **No** (docs overclaim) | Cascade `UPDATE campaign_audience SET status='suppressed'` in `CustomerService.update_customer` + re-check consent at dispatch time |
| **RFM `?segment=New Lead` with >50 customers** | SQL `LIMIT 50` cuts off lower-spend users before Python filtering | Only searches top 50 spenders/actors; `total_revenue` & `cohort_breakdown` reflect unfiltered top 50 while `customers` is filtered | **Partial / Buggy at >50 users** | Push persona logic / filtering into SQL CTE/subquery or separate unfiltered summary from filtered list |

---

## 10. Limitations & Future Improvements

*(Every item below is explicitly **proposed future work** based on actual gaps found in the current source code—none of these are implemented today.)*

### Quick Roadmap Grouping by Scope

- **No Architecture Change Required (Drop-In Improvements):** A1 (`SegmentRepository` helper refactor), A2 (`EventCreate` + `event_timestamp` + RFM SQL filtering fixes), A3 (Remove `viewer.html`/`index.html` hardcoding & stale `api-documentation.md`), B1 (Add `ix_customers_consent_city` / expression index to `Customer` ORM & Alembic), B2 (`INSERT INTO ... SELECT` for `bulk_insert_audience`), D1 (Fix CORS + add API Key/JWT auth), E1 (Cover missing 5% error branches & future timestamps).
- **Requires Architectural Additions:** C1 (Global SQLAlchemy exception handlers + consent-revocation cascade), D2 (Rate limiting middleware), E2 (Structured JSON logging + Prometheus `/metrics`), F1 (Audience Overlap & Frequency Capping + `GET /api/v1/customers` list endpoint).
- **Worthwhile Only at Large Scale (100k+ RPS / 10M+ Events):** B3 (Read-through Redis cache + PostgreSQL monthly range partitioning on `events`), C2 (Async `202 Accepted` campaign worker queue via Celery/SQS/Kafka + Keyset pagination).

---

### A. Code-Level Improvements

#### A1. Deduplicate Segmentation Predicate Builder (`src/repositories/segment_repository.py`)
1. **Existing limitation:** `get_matching_customer_ids` (lines 24–63) and `preview_segment` (lines 83–127) duplicate identical `city`, `consent`, `EXISTS`, and `NOT EXISTS` expression construction.
2. **Proposed change:** Extract a private helper `_build_segment_conditions(...) -> List[ColumnElement[bool]]`.
3. **Technical mechanism:** Compute cutoffs and return the SQLAlchemy predicate list once; both methods pass `*conditions` into `select(...)`.
4. **Why it helps:** Prevents rule drift (for example, changing `activity_days` logic in `preview` while forgetting `campaign` materialization).
5. **Expected benefit:** Eliminates ~40 lines of duplicated logic and ensures 100% parity between segment preview and campaign creation.
6. **Potential disadvantages:** None.
7. **Complexity:** Low | **Priority:** P0 | **Architecture change:** No.
8. **Verification:** Existing `test_segments.py`, `test_segment_edge_cases.py`, and `test_campaigns.py` pass unchanged.

#### A2. Fix RFM Filter-Before-Limit & Inconsistent Totals (`src/services/analytics_service.py`, `src/repositories/customer_repository.py`)
1. **Existing limitation:** `get_rfm_aggregation_data(limit=limit)` applies SQL `LIMIT` *before* Python `min_spend`/`segment_filter` filtering, and accumulates `total_revenue`/`cohort_breakdown` before filtering out non-matching rows (`analytics_service.py:25, 77-85`). Also, `scripts/seed_data.py` uses lowercase `"purchase"` which `case(Event.event_type == "PURCHASE")` ignores.
2. **Proposed change:** Move `min_spend` (`HAVING`), persona/date classification (or unfiltered query before limit), and lowercase/uppercase `'PURCHASE'/'purchase'` normalization into SQL/repository, and separate filtered `customers` count from unfiltered `cohort_breakdown` clearly (or apply filters consistently).
3. **Technical mechanism:** Use `func.upper(Event.event_type) == "PURCHASE"` (or normalize in seed script) and filter in SQL CTE + `HAVING` before applying `LIMIT`.
4. **Why it helps:** Ensures `?segment=New Lead&limit=50` works accurately when the database holds >50 customers.
5. **Expected benefit:** Accurate analytics pagination and zero silent omission of lower-spend segments.
6. **Potential disadvantages:** Slightly more complex SQLAlchemy CTE expression.
7. **Complexity:** Low | **Priority:** P0 | **Architecture change:** No.
8. **Verification:** Seed 60 Champions + 5 New Leads and assert `GET /customers/analytics/rfm?segment=New Lead&limit=10` returns all 5 leads.

#### A3. Align `EventCreate` Validator, Idempotency Equality, and Docs/UI (`src/schemas/event.py`, `src/services/event_service.py`, `docs/api-documentation.md`)
1. **Existing limitation:** `email_open` is in `ALLOWED_EVENT_TYPES` and the DB `CheckConstraint` but rejected by `EventCreate` validator; `event_timestamp` isn't verified during idempotency replay check; `docs/api-documentation.md` retains stale draft endpoints (`/{id}/evaluate`).
2. **Proposed change:** Allow `email_open` in `EventCreate` (or remove from constraint), normalize & compare `event_timestamp` in `EventService.ingest_event`, and clean stale sections in `docs/api-documentation.md` & `README.md`.
3. **Technical mechanism:** Add `EMAIL_OPEN` handling and `same_ts = existing.event_timestamp == dto.event_timestamp` (normalizing UTC).
4. **Why it helps:** Eliminates contract inconsistency between Pydantic, ORM DDL, and docs.
5. **Expected benefit:** Predictable API behavior and 100% doc accuracy.
6. **Potential disadvantages:** Timestamp comparison must normalize naive/UTC offsets cleanly across SQLite (`naive` return) and PostgreSQL (`aware` return).
7. **Complexity:** Low | **Priority:** P1 | **Architecture change:** No.
8. **Verification:** Unit tests for `email_open` ingestion and same-key different-timestamp `409 Conflict`.

---

### B. Performance Improvements

#### B1. Sync Missing City/Expression Index & JSONB GIN Index (`src/models/customer.py`, `src/models/event.py`, Alembic)
1. **Existing limitation:** `src/models/customer.py` defines `ix_customers_consent_country`, NOT `ix_customers_consent_city` (which only existed in `benchmark_segmentation.py`). Moreover, `LOWER(Customer.city) = ...` prevents standard B-Tree range seeks on `city`, and `Event.event_payload["category"]` performs JSON parsing per timestamp-matched event.
2. **Proposed change:** Add functional index `Index("ix_customers_consent_lower_city", "consent_email", func.lower(city))` and (for PostgreSQL) a GIN index (`postgresql_using="gin"`) or extracted `category` column/index on `events`.
3. **Technical mechanism:** Create a new Alembic revision (`alembic revision -m "add_city_and_payload_indexes"`). Lowercase city lookups hit both leading columns `(consent_email, lower(city))` directly in B-Tree order.
4. **Why it helps:** Reduces rows inspected inside `customers` and eliminates JSON deserialization overhead inside `EXISTS`/`NOT EXISTS`.
5. **Expected benefit:** Further drop in `EXPLAIN` cost when `city` filter selectivity is high (e.g., 100k+ customers across 50 cities).
6. **Potential disadvantages:** Functional B-Tree/GIN indexes increase write amplification (`INSERT`/`UPDATE` cost) and index disk footprint.
7. **Complexity:** Low | **Priority:** P0 | **Architecture change:** No.
8. **Verification:** Run `EXPLAIN QUERY PLAN` (SQLite) and `EXPLAIN (ANALYZE, BUFFERS)` (PostgreSQL) verifying `(consent_email=? AND lower(city)=?)` index seek.

#### B2. Replace Python ORM `add_all()` With Server-Side `INSERT INTO ... SELECT` (`src/repositories/campaign_repository.py`)
1. **Existing limitation:** `CampaignService` fetches all `matching_ids` into Python RAM and instantiates $M$ `CampaignAudience` ORM objects before calling `add_all()`.
2. **Proposed change:** Execute SQL `INSERT INTO campaign_audience (campaign_id, customer_id, matched_at, status) SELECT :cid, c.id, :now, 'qualified' FROM customers c WHERE ...`.
3. **Technical mechanism:** SQLAlchemy Core `insert(CampaignAudience).from_select(...)` keeps the entire materialization inside PostgreSQL/SQLite without pulling $M$ IDs over the network or allocating ORM objects.
4. **Why it helps:** Constant $O(1)$ Python memory regardless of audience size (100 vs. 1,000,000 customers).
5. **Expected benefit:** Dramatically faster campaign creation and zero Python OOM risk on large cohorts.
6. **Potential disadvantages:** Fewer ORM Python lifecycle hooks fired (acceptable since `CampaignAudience` has none).
7. **Complexity:** Medium | **Priority:** P1 | **Architecture change:** No.
8. **Verification:** Benchmark `POST /campaigns` on 50k matching customers comparing Python RSS peak memory (`tracemalloc`) and latency.

#### B3. Monthly Range Partitioning on `events` + Redis Read-Through Cache *(Large Scale Only)*
1. **Existing limitation:** Single monolithic `events` table grows indefinitely; every `preview_segment` recomputes full `COUNT(*)`.
2. **Proposed change:** In PostgreSQL, partition `events` by month (`PARTITION BY RANGE (event_timestamp)`); cache frequent `preview_segment` results in Redis (TTL 60–300s) keyed by SHA-256 of normalized rules.
3. **Technical mechanism:** Queries with `event_timestamp >= cutoff` hit PostgreSQL partition pruning, skipping historical partitions; Redis serves repeat dashboard clicks in `<2 ms`.
4. **Why it helps:** Prevents B-Tree depth degradation at 50M+ rows and drops old data via `DROP TABLE events_2025_01` instead of slow `DELETE` + `VACUUM`.
5. **Expected benefit:** Sub-50ms segment previews at tens of millions of events; instant cache hits.
6. **Potential disadvantages:** Adds Redis cluster dependency, cache staleness/invalidation complexity, and requires partitioning key (`event_timestamp`) in PK/unique constraints (`(id, event_timestamp)` / partitioning limits global `UNIQUE(event_key)` in PG unless global lookup store used).
7. **Complexity:** High | **Priority:** P2 | **Architecture change:** Yes (Large Scale).
8. **Verification:** `EXPLAIN ANALYZE` showing `Partitions selected: 2 of 24`; cache hit/miss ratio test.

---

### C. Architecture & Reliability Improvements

#### C1. Implement Consent-Revocation Cascade & Global DB Exception Handler (`src/services/customer_service.py`, `src/main.py`)
1. **Existing limitation:** Updating `consent_email = False` does not suppress existing `campaign_audience` memberships (contradicting `docs/architecture.md:111`); DB outages outside `/health` throw raw 500s.
2. **Proposed change:** When `consent_email` flips from `True` to `False`, atomically execute `UPDATE campaign_audience SET status='suppressed' WHERE customer_id=:id AND status='qualified'`. Register `@app.exception_handler(SQLAlchemyError)` returning `503`.
3. **Technical mechanism:** Runs inside the same `CustomerService.update_customer` transaction before `commit()`.
4. **Why it helps:** Enforces GDPR consent revocation across queued campaigns, not only future ones.
5. **Expected benefit:** Eliminates compliance gap and provides uniform JSON error contracts.
6. **Potential disadvantages:** Adds an `UPDATE` statement on `campaign_audience` whenever consent changes (`ix_campaign_audience_customer` already indexes `customer_id`!).
7. **Complexity:** Low | **Priority:** P0 | **Architecture change:** Minor/None.
8. **Verification:** Integration test enrolling customer in campaign, `PATCH consent_email=false`, and asserting `status == "suppressed"` in `GET /campaigns/{id}/audience`.

#### C2. Asynchronous Campaign Materialization Worker + Keyset Pagination *(Large Scale Only)*
1. **Existing limitation:** `POST /campaigns` blocks HTTP thread synchronously; `OFFSET` pagination degrades at deep offsets.
2. **Proposed change:** Return `202 Accepted` (`status="queued"`) while pushing campaign job to Celery/SQS/Redis worker that materializes via keyset batching (`WHERE id > :last_id ORDER BY id LIMIT 5000`); expose cursor pagination (`?after_id=...`) on `/campaigns/{id}/audience`.
3. **Technical mechanism:** Uses B-Tree index seek `WHERE customer_id > :cursor` ($O(1)$ per page instead of $O(\text{offset})$).
4. **Why it helps:** Prevents HTTP 504 timeouts on huge segments and eliminates offset scan overhead.
5. **Expected benefit:** High API availability under massive campaign launches.
6. **Potential disadvantages:** Introduces eventual consistency (client must poll `GET /campaigns/{id}`), worker retry/DLQ management, and queue infrastructure cost.
7. **Complexity:** High | **Priority:** P2 | **Architecture change:** Yes (Large Scale).
8. **Verification:** Integration test polling job state from `queued -> active` and measuring constant page latency at offset 0 vs 500,000.

---

### D. Security Improvements

#### D1. Add API Key / JWT Authentication & Fix CORS Configuration (`src/main.py`)
1. **Existing limitation:** Zero authentication/authorization on any endpoint (`POST /customers`, `GET /customers/analytics/rfm` expose PII/revenue openly); `CORSMiddleware` mixes `allow_origins=["*"]` with `allow_credentials=True`.
2. **Proposed change:** Restrict `allow_origins` via `settings.CORS_ORIGINS` (`List[str]`) and add FastAPI `Security` dependency validating HMAC API key or JWT Bearer scopes (`ingest:events`, `admin:campaigns`, `read:pii`).
3. **Technical mechanism:** FastAPI `Depends(verify_api_key)` using `hmac.compare_digest` against hashed keys or `PyJWT` signature verification.
4. **Why it helps:** Protects customer PII (`email`, spend) and prevents unauthorized campaign triggers or fake event injection.
5. **Expected benefit:** Baseline production security posture.
6. **Potential disadvantages:** Tests and dashboard JS must include auth headers.
7. **Complexity:** Medium | **Priority:** P0 | **Architecture change:** Minor (middleware/dependency).
8. **Verification:** Pytest cases verifying unauthenticated requests return `401 Unauthorized` and insufficient scope returns `403 Forbidden`.

#### D2. Token-Bucket Rate Limiting (`slowapi` / Reverse Proxy)
1. **Existing limitation:** Unbounded calls to expensive `POST /segments/preview` or `POST /campaigns` can DoS the database pool.
2. **Proposed change:** Apply per-client/IP rate limiting (`slowapi` with Redis backend or Nginx/API Gateway limits).
3. **Why it helps:** Protects PostgreSQL connection pool (`max 30` conns) from noisy neighbors or scrapers.
4. **Potential disadvantages:** Adds latency/state store check per request.
5. **Complexity:** Medium | **Priority:** P1 | **Architecture change:** Yes (if distributed Redis limiter).
6. **Verification:** Burst test exceeding threshold returns `429 Too Many Requests` with `Retry-After`.

---

### E. Testing & Monitoring Improvements

#### E1. Run Dual-Engine CI (PostgreSQL + SQLite) & Cover Missing Edge Branches
1. **Existing limitation:** Tests run only on SQLite (`tests/conftest.py`); PostgreSQL `JSONB ->>`, `BigIntID`, Alembic upgrades, and true multi-writer MVCC locks remain unverified against live PostgreSQL. Also 5% of lines (dashboard route, future timestamp >60s, concurrent conflicting `event_key`) lack tests.
2. **Proposed change:** Add GitHub Actions CI matrix running `pytest` + `alembic upgrade head` against a PostgreSQL 16 service container alongside SQLite, plus unit tests covering lines `42-45` (`main.py`), `63-64` (`schemas/event.py`), and `87-93` (`event_service.py`).
3. **Why it helps:** Catches real PostgreSQL dialect/locking differences before production deploy.
4. **Potential disadvantages:** CI runtime increases (~15–30s for PG container spin-up).
5. **Complexity:** Low–Medium | **Priority:** P0 | **Architecture change:** No.
6. **Verification:** GitHub Actions green build running against `postgresql+psycopg2://...` with 98%+ coverage.

#### E2. Prometheus Instrumentation & Request Correlation IDs
1. **Existing limitation:** Plain stdout text logs without `request_id` correlation; no latency histograms or pool exhaustion metrics.
2. **Proposed change:** Add HTTP middleware generating `X-Request-ID`, structured JSON logs, and `prometheus-fastapi-instrumentator` exposing `/metrics` (HTTP latency p95, DB pool checkout time, event ingestion counters).
3. **Why it helps:** Enables alerting when DB query latency or `409`/`503` rates spike.
4. **Complexity:** Medium | **Priority:** P1 | **Architecture change:** Minor middleware.
5. **Verification:** Probe `/metrics` and assert `http_request_duration_seconds_bucket` and custom event counters increment.

---

### F. Product-Level Improvements

#### F1. Live Customer List Endpoint, Frequency Capping & Audience Overlap
1. **Existing limitation:** `src/static/index.html`'s `Refresh Table` button calls a stub (`loadCustomers()`) because `GET /api/v1/customers` does not exist; `viewer.html` uses hardcoded JS data; campaigns can over-message users targeted in multiple active campaigns.
2. **Proposed change:**
   - Implement `GET /api/v1/customers?limit=20&offset=0` and wire `src/static/index.html` + `viewer.html` to live API endpoints (`/customers`, `/segments/preview`, `/customers/analytics/rfm`, `/campaigns`).
   - Add `POST /api/v1/segments/overlap` and frequency capping (`exclude_messaged_within_days`) querying `campaign_audience.matched_at`.
3. **Why it helps:** Turns the static UI into a true live CDP workbench and prevents customer notification fatigue—a core MarTech requirement.
4. **Potential disadvantages:** Querying `campaign_audience` joins adds extra read load during segmentation unless indexed on `(customer_id, matched_at)`.
5. **Complexity:** Medium | **Priority:** P1 | **Architecture change:** No.
6. **Verification:** End-to-end API + UI test verifying newly created customers appear in dashboard and users targeted yesterday are excluded when `exclude_messaged_within_days=7`.

---

## 11. Interview Questions & Detailed Answers

### Level 1: Basic Project Questions

**Q1. What does this project do and what problem does it solve?**
- **Direct Answer:** It is a Customer Data & Audience Segmentation Engine backend built with FastAPI and SQLAlchemy that stores customer profiles, ingests behavioral events idempotently, filters marketing audiences directly in SQL while enforcing consent, materializes campaigns transactionally, and computes RFM analytics.
- **Underlying Concept:** Customer Data Platforms (CDPs) unify user identity + event streams so marketers target only relevant, opted-in customers instead of blasting everyone.
- **Project Application & Evidence:** Four core tables in `src/models/` (`Customer`, `Event`, `Campaign`, `CampaignAudience`) exposed via `/api/v1/*` routes in `src/api/v1/`.
- **Trade-offs & Alternatives:** Built as a modular monolith rather than event-driven microservices to guarantee simple ACID correctness first.
- **Likely Follow-up:** *Who are the direct consumers of these APIs?* (Storefront event trackers, internal marketing campaign UIs, downstream email/SMS dispatch workers.)

**Q2. Walk me through the main features actually implemented today.**
- **Direct Answer:** Five implemented subsystems: (1) Customer CRUD + consent flags (`customers.py`), (2) Idempotent behavioral event ingestion (`events.py`), (3) Database-side audience preview with `EXISTS`/`NOT EXISTS` (`segments.py`), (4) Atomic transactional campaign materialization (`campaigns.py`), and (5) SQL-aggregated RFM persona analytics (`GET /customers/analytics/rfm`), plus a static dashboard at `GET /`.
- **Evidence:** All 5 routers registered in `src/main.py:48-72` and tested by 37 Pytest cases.

---

### Level 2: Architecture Questions

**Q3. Why did you choose a Modular Monolith over Microservices?**
- **Direct Answer:** A modular monolith enforces strict domain boundaries (`api -> services -> repositories -> models`) inside one deployable unit, giving us zero network latency and single-DB ACID transactions without distributed Saga complexity.
- **Underlying Concept:** Premature microservices split tightly coupled data (campaigns querying customer events) across network boundaries, trading local function calls for distributed failure modes and eventual consistency.
- **Project Application & Evidence:** `CampaignService.create_campaign_with_audience()` (`src/services/campaign_service.py:24-88`) calls both `CampaignRepository` and `SegmentRepository` sharing the same SQLAlchemy `Session` (`self.db`), allowing atomic rollback.
- **Trade-offs:** Cannot independently autoscale event ingestion workers away from analytics queries without later extracting a service.
- **Likely Follow-up:** *Where would you draw the first microservice boundary if traffic grew 100x?* (Split high-volume `POST /events` ingestion behind Kafka/SQS from campaign/analytics reads.)

**Q4. How do you manage database sessions across concurrent HTTP requests without leaks?**
- **Direct Answer:** Using the request-scoped dependency-injection generator `get_db()` in `src/core/database.py:35-45`. Every HTTP request receives its own `SessionLocal()`, rolls back on unhandled exceptions, and closes in `finally`.
- **Underlying Concept:** Sharing one SQLAlchemy `Session` across threads corrupts its identity map and transaction state because `Session` is not thread-safe.
- **Evidence:** `get_db()` uses `try: yield db / except: db.rollback(); raise / finally: db.close()`. In `tests/conftest.py:62-67`, `override_get_db()` mirrors this per-request session pattern with `NullPool` so multi-threaded tests don't collide on one SQLite connection.
- **Trade-offs:** Checking out/returning a session per request relies on connection pooling (`pool_size=10, max_overflow=20` for non-SQLite) rather than zero-overhead single connection.
- **Likely Follow-up:** *What happens if a route crashes mid-execution before committing?* (`get_db()` catches the exception, executes `db.rollback()`, re-raises for FastAPI error handling, and `finally` closes the session back to the pool.)

**Q5. Why separate API, Service, and Repository layers instead of writing SQLAlchemy queries inside FastAPI routes?**
- **Direct Answer:** Separating layers isolates HTTP concerns (routing/status codes), business orchestration (idempotency/transactions), and SQL optimization (`EXISTS`, `GROUP BY`).
- **Evidence:** `src/api/v1/campaigns.py` is only 51 lines; transaction boundaries live in `CampaignService`; raw SQLAlchemy `exists()` predicates live in `SegmentRepository`.
- **Trade-offs:** Adds boilerplate DTOs and files for simple CRUD endpoints (`get_customer_by_id`), which pays off in testability and query maintainability on complex endpoints.

---

### Level 3: Implementation Questions

**Q6. Explain how idempotent event ingestion handles concurrent duplicate requests.**
- **Direct Answer:** `EventService.ingest_event` uses a two-layer defense: an optimistic pre-check by `event_key` plus database `UNIQUE` constraint enforcement with rollback-and-requery recovery.
- **Underlying Concept:** Relying solely on `SELECT` then `INSERT` has a Time-of-Check to Time-of-Use (TOCTOU) race condition when two threads execute `SELECT` simultaneously before either commits.
- **Project Application & Evidence (`src/services/event_service.py:28-95`):**
  1. Checks `get_by_key(clean_key)`. If found: returns `200 OK` if `(customer_id, event_type, monetary_value, event_payload)` match, else `409 Conflict`.
  2. If missing: verifies customer exists (`404` if not) and inserts.
  3. If a concurrent thread won the insert race, `db.commit()` raises an error; the `except` block runs `db.rollback()`, re-queries `get_by_key(clean_key)`, checks payload equivalence, and returns `(concurrent_event, False)` (`200 OK`) instead of a 500 error.
- **Evidence:** `tests/test_concurrency.py:11-64` fires 10 simultaneous threads via `ThreadPoolExecutor` and asserts all 10 succeed with `201`/`200` and `COUNT == 1`.
- **Trade-offs:** Currently `event_timestamp` is not part of the equivalence comparison, and the concurrent-conflict `409` path (`lines 87-93`) is not yet exercised by a concurrency test.
- **Likely Follow-up:** *Why didn't you call `db.refresh(event)` inside the `except` block?* (Because the failed `event` was never inserted—its `id` is `None` and the session was rolled back—so refreshing it crashes SQLAlchemy with an identity-key error; re-querying by `event_key` fetches the winning worker's row.)

**Q7. Why did you implement audience segmentation with correlated `EXISTS` and `NOT EXISTS` instead of joins?**
- **Direct Answer:** `EXISTS` eliminates customer row duplication and short-circuits on the first matching event, while `NOT EXISTS` aborts immediately upon finding a single disqualifying recent purchase.
- **Underlying Concept:** An `INNER JOIN` between 1 customer and 100 matching events produces 100 duplicate customer rows requiring an expensive `DISTINCT` sort/hash. A `LEFT JOIN ... WHERE pe.id IS NULL` forces materializing join rows before null-filtering.
- **Evidence (`src/repositories/segment_repository.py:41-63, 104-126`):** Combines `Customer.consent_email.is_(True)`, `func.lower(Customer.city) == ...`, `exists(...)` for `VIEW_PRODUCT`/`ADD_TO_CART`, and `~exists(...)` for `PURCHASE`.
- **Trade-offs:** Correlated subqueries depend critically on a composite index leading with `customer_id`; without it (`SCAN e`), performance degrades quadratically ($O(C \cdot E)$).
- **Likely Follow-up:** *What happens if you pass `exclude_purchase_days=None`?* (Line 115 skips appending the `~exists` clause entirely, so recent buyers are not suppressed—verified by `test_segment_recent_purchasers_suppressed`.)

**Q8. Walk through how campaign creation guarantees zero orphan campaigns on mid-flight failure.**
- **Direct Answer:** `CampaignService.create_campaign_with_audience` (`src/services/campaign_service.py:35-88`) wraps `campaign` insertion, segmentation query, and `campaign_audience` bulk insertion inside one explicit transaction boundary using `flush()` before the final `commit()`.
- **Underlying Concept:** `session.flush()` sends SQL `INSERT` statements to the database inside the uncommitted transaction to obtain the DB-generated `campaign.id`, without making the row durable or visible to other transactions.
- **Evidence:** `tests/test_campaigns.py:190-241` monkeypatches `bulk_insert_audience` and `get_matching_customer_ids` to throw errors mid-flight and asserts that querying `Campaign` afterward returns `None`.
- **Likely Follow-up:** *Why use a composite primary key `(campaign_id, customer_id)` on `campaign_audience` instead of an `id` column?* (It natively forbids duplicate `(campaign_id, customer_id)` enrollments in the storage engine, saves 8 bytes + 1 extra B-Tree index per row, and clusters audience members by `campaign_id` for fast paginated reads.)

**Q9. How does the RFM analytics endpoint work, and what edge cases exist in it?**
- **Direct Answer:** `CustomerRepository.get_rfm_aggregation_data` runs a single SQL `LEFT OUTER JOIN` from `customers` to `events` with `GROUP BY Customer.id`, `COUNT(Event.id)`, `SUM(CASE WHEN event_type='PURCHASE' THEN monetary_value ELSE 0 END)`, and `MAX(event_timestamp)`, then `AnalyticsService` computes recency days and classifies 6 personas (`Champion`, `Recent Buyer`, `At Risk`, `Engaged Prospect`, `New Lead`, `Dormant`).
- **Honest Edge Case Callout:** Currently `limit` is applied in SQL *before* Python `min_spend`/`segment_filter` filtering (`analytics_service.py:25, 81-84`), and `cohort_breakdown`/`total_revenue` aggregate across all SQL-returned rows rather than filtered rows. Knowing this upfront proves real code ownership!

---

### Level 4: Technology Questions

**Q10. Why use synchronous SQLAlchemy 2.1 instead of async SQLAlchemy (`asyncpg` / `aiosqlite`)?**
- **Direct Answer:** Sync SQLAlchemy provides simpler, deterministic transaction boundaries, avoids async lazy-loading errors (`MissingGreenlet`), and integrates seamlessly with both `psycopg2` and local `sqlite3` while FastAPI automatically runs sync endpoints in AnyIO's worker threadpool.
- **Trade-offs:** Under extreme high-concurrency slow-query workloads, sync threads consume more OS thread memory (~MBs per thread vs KBs per coroutine) and tie up threadpool slots (`40` default AnyIO threads). Migrating to async later is clean because all SQL sits inside `repositories/`.

**Q11. Why did you choose SQLite for tests and benchmarks if `.env.example` targets PostgreSQL?**
- **Direct Answer:** SQLite 3.45.3 is embedded in Python 3.12 with zero external server setup, letting anyone clone the repo and run all 37 tests and the 55,000-row benchmark immediately. Meanwhile, our models use SQLAlchemy dialect variants (`BigIntID`, `JSON().with_variant(JSONB, "postgresql")`) and parameterized Core queries for PostgreSQL portability.
- **Honest Limitation:** SQLite lacks PostgreSQL's `JSONB` GIN indexes, MVCC concurrent row-level writes, and table partitioning, so production latency/concurrency must still be benchmarked against live PostgreSQL before launch.

---

### Level 5: Metrics and Performance Questions

**Q12. How was the ~20x–21x query speedup measured, and how reliable is it?**
- **Direct Answer:** Using `scripts/benchmark_segmentation.py` over 5,000 synthetic customers and 50,000 synthetic events (`random.seed(42)`), timing 30 repetitions after 1 warmup query via `time.perf_counter()`, first without indexes and then after creating `ix_events_customer_type_time` and `ix_customers_consent_city`.
- **Exact Numbers:** In the live Dec 8 verification run: baseline median **248.37 ms** (p95 **306.37 ms**) dropped to **12.13 ms** (p95 **12.62 ms**)—a **20.48x** speedup (**95.12%** reduction). In an earlier documented run: **194.91 ms** (p95 **221.96 ms**) dropped to **9.21 ms** (p95 **12.84 ms**)—a **21.16x** speedup (**95.27%** reduction).
- **Reliability & Caveats (Crucial to State Honestly):**
  1. Ran on **SQLite 3.45.3**, not PostgreSQL.
  2. Benchmarks a single `LIMIT 20` query, whereas `SegmentRepository.preview_segment()` runs a full `COUNT(*)` plus `LIMIT 20`.
  3. Notice that `benchmark_segmentation.py` created `ix_customers_consent_city (consent_email, city)`, whereas the ORM model in `src/models/customer.py` currently has `ix_customers_consent_country`—a real gap I caught during audit and would fix via Alembic before production.

**Q13. Why measure median ($p_{50}$) AND $p_{95}$ instead of mean (average) latency?**
- **Direct Answer:** Mean is distorted by garbage-collection or OS disk-flush spikes, whereas median shows typical latency and $p_{95}$ captures tail behavior for 95% of requests. Post-indexing, our Min–Max spread tightened from `190.6–330.0 ms` down to `11.86–13.27 ms`, proving consistent predictability.

---

### Level 6: Critical Interviewer Questions

**Q14. What would break first if usage increased by 100x (e.g., 5M events, 5,000 req/s)?**
- **Direct Answer:** Four bottlenecks would hit in order:
  1. **SQLite write lock:** Single-writer file locking immediately throws `database is locked`; must switch `.env` to PostgreSQL.
  2. **Campaign creation HTTP timeout / OOM:** `bulk_insert_audience` materializes all ORM objects in Python RAM inside a synchronous request; must switch to async worker queues (`202 Accepted`) + `INSERT INTO ... SELECT`.
  3. **Synchronous DB connection pool exhaustion:** FastAPI threadpool + `pool_size=10, max_overflow=20` caps concurrent queries at 30; high event bursts need a Kafka/SQS ingestion buffer.
  4. **Unpartitioned `events` B-Tree bloat & `COUNT(*)` scans:** Needs PostgreSQL monthly range partitioning on `event_timestamp` and Redis caching or approximate counts.

**Q15. What is the biggest flaw or gap in the current repository?**
- **Direct Answer:** Three concrete gaps I've identified: (1) **Zero authentication/rate-limiting** and wildcard CORS in `src/main.py`; (2) **Index & doc drift**—`Customer` model indexes `(consent_email, country)` rather than `(consent_email, LOWER(city))`, `customer_service` doesn't cascade consent opt-outs to `campaign_audience` as docs claimed, and `viewer.html`/`index.html` rely heavily on hardcoded sample tables; (3) **PostgreSQL parity** hasn't been executed against a live PG container yet.

**Q16. Why should I consider this a strong early-career engineering project?**
- **Direct Answer:** Most student CRUD apps only implement happy-path `INSERT`/`SELECT`. This project tackles real backend correctness problems: TOCTOU race conditions tested with 10 threads, ACID rollback semantics verified under simulated mid-transaction crashes, SQL query-plan optimization proven with `EXPLAIN QUERY PLAN` and percentile latency benchmarks, and full transparency about trade-offs and limitations.

---

### Level 7: Deep Follow-Up Question Chains

#### Chain 1: Database Indexing (`ix_events_customer_type_time`)
- *Q: What data structure does the index use internally?* $\rightarrow$ Balanced **B-Tree** (specifically B+Tree variant in SQLite/PostgreSQL where leaf pages hold sorted `(customer_id, event_type, event_timestamp)` tuples + rowid/TID pointers).
- *Q: Why does column order `(customer_id, event_type, event_timestamp)` matter?* $\rightarrow$ **Leftmost Prefix Rule.** Equality predicates on `customer_id = c.id` and `event_type IN (...)` narrow the search to a single customer's specific action slice, where `event_timestamp >= cutoff` is stored contiguously in sorted order for a range scan. Putting `event_timestamp` first would scatter a single customer's rows across the entire index!
- *Q: What is the write cost of adding indexes?* $\rightarrow$ Every `POST /events` insert must update the table heap plus 4 B-Tree structures (`PK`, `ix_events_event_key`, `ix_events_customer_type_time`, `ix_events_timestamp`), trading slightly slower $O(\log E)$ writes and extra disk space for >20x faster segmentation reads.
- *Q: Why didn't `ix_customers_consent_city` use the `city` column in `EXPLAIN QUERY PLAN`?* $\rightarrow$ Because the query wrapped `city` in `LOWER(c.city) = 'bengaluru'`, which hides raw column values from a standard B-Tree. `SEARCH c USING INDEX ix_customers_consent_city (consent_email=?)` only used the first column; fixing that requires an expression index on `(consent_email, LOWER(city))`.

#### Chain 2: Transactions & Isolation
- *Q: What happens inside SQLAlchemy between `flush()` and `commit()`?* $\rightarrow$ `flush()` emits SQL `INSERT` to the DB within an open `BEGIN` transaction, acquiring row locks (PG) or write lock (SQLite) and populating `campaign.id`, while keeping changes invisible to other transactions (`READ COMMITTED`) and reversible via `rollback()`. `commit()` writes the WAL/journal permanently and releases locks.
- *Q: What if `POST /events` receives 2 concurrent requests with DIFFERENT payloads for the same `event_key`?* $\rightarrow$ Request A wins the unique index insert and commits; Request B hits `IntegrityError`, rolls back, re-queries Request A's committed row, detects payload mismatch, and raises `409 Conflict` (`src/services/event_service.py:87-93`). *(Honest note: lines 87-93 currently lack a dedicated concurrency test, unlike the identical-payload race!)*

#### Chain 3: Validation & Security
- *Q: How do you prevent SQL injection when `city` and `product_category` come from arbitrary user JSON?* $\rightarrow$ Every repository query uses SQLAlchemy Core column expressions (`func.lower(Customer.city) == city.strip().lower()`, `Event.event_payload["category"].as_string() == ...`), which compile to parameterized bind placeholders (`?` in sqlite3, `%(param)s` in psycopg2) rather than string concatenation.

---

## 12. Personal Contribution & Ownership Framework

### 12.1 Git History & Authorship Evidence

Inspection of `git log --stat` establishes:
- **Single Repository Contributor:** `AnsFahad <149589424+AnsFahad@users.noreply.github.com>` across all 4 commits (`968115e`, `df14668`, `6efbb31`, `ed3cebe` on `2026-11-18`).
- Because commit `968115e` was a single initial commit containing all 66 project files (`6,421` insertions), Git history alone does not separate which lines were AI-assisted vs. hand-authored or the exact chronological debug iterations.

### 12.2 Component Ownership & Skills Matrix

| Component | Key Files | Skills Required to Own & Defend | Verification Action Needed by Candidate |
|---|---|---|---|
| **Core Infrastructure & Migrations** | `src/core/*`, `src/models/*`, `alembic/*` | Python 3.12, Pydantic Settings, SQLAlchemy 2.0 `Mapped`, DDL constraints, Alembic batch mode | Practice writing/explaining the raw SQL equivalents of `models/` & `b7d66650bce9` |
| **Customer & Idempotent Events** | `customers.py`, `events.py`, `customer_service.py`, `event_service.py` | REST semantics (`201`/`200`/`409`/`422`), TOCTOU race handling, `IntegrityError` rollback | Walk through `event_service.py:21-95` line-by-line until able to code it on a whiteboard |
| **Segmentation & Benchmarks** | `segment_repository.py`, `benchmark_segmentation.py` | Correlated `EXISTS`/`NOT EXISTS`, B-Tree leftmost prefix, `EXPLAIN QUERY PLAN`, percentiles | Re-run `python -m scripts.benchmark_segmentation` yourself and inspect plan lines |
| **Transactional Campaigns** | `campaign_service.py`, `campaign_repository.py` | ACID guarantees, `flush()` vs `commit()` vs `rollback()`, composite primary keys | Explain why `test_database_failure_during_audience_insertion_triggers_rollback` uses `patch` |
| **RFM Analytics** | `analytics_service.py`, `customer_repository.py:35-84` | `LEFT OUTER JOIN`, `GROUP BY`, `SUM(CASE ...)`, `COALESCE`, persona thresholds | Confirm you can explain the SQL-limit-before-Python-filter bug & how to fix it |
| **Test Suite & Concurrency** | `tests/conftest.py`, `tests/test_*.py` | Pytest fixtures, `NullPool`, `ThreadPoolExecutor`, `MagicMock`/`patch`, coverage | Run `pytest --cov=src --cov-report=term-missing -v` locally |
| **Visual Dashboard** | `src/static/index.html`, `viewer.html` | HTML/JS `fetch()`, Tailwind CSS, understanding which parts are live vs hardcoded | Clearly state in interviews which panels hit live FastAPI vs static demo data |

### 12.3 STAR / Ownership Explanation Template (Confirm Details Before Interview)

Use this 4-step template to describe any feature cleanly *(confirm exact personal debugging steps where AI assistance was used)*:
1. **What I built & Why:** *"I designed and implemented [component] in `[file]` to solve [specific engineering problem, e.g., duplicate event retries]."*
2. **Design Decision:** *"Instead of [alternative], I chose [chosen pattern] because [latency/ACID/memory reason]."*
3. **Challenge & Debugging *(verify personally)*:** *"When testing concurrent writes under SQLite, I hit locking and stale ORM session state on failed `commit()`. I diagnosed it by inspecting the session state and switched `conftest.py` to file-backed `NullPool` while fixing `EventService` to rollback and re-query rather than calling `db.refresh()`."*
4. **Validation:** *"I proved it worked using `[test name / benchmark script]`, achieving `[exact verified metric]`."*

---

## 13. Challenges, Trade-offs & Lessons Learned

Every technical challenge below is directly evidenced by patterns and comments in the repository source code:

1. **SQLite 64-Bit Primary Key Autoincrement Portability (`src/models/base.py:4-7`)**
   - *Problem:* Standard `BigInteger` in SQLAlchemy compiles to `BIGINT` DDL in SQLite, which does **not** trigger SQLite's `rowid` auto-increment, causing `NOT NULL constraint failed: id` on inserts.
   - *Solution:* Defined `BigIntID = BigInteger().with_variant(Integer, "sqlite")`.
   - *Trade-off & Lesson:* Retains 64-bit `BIGINT` capacity for PostgreSQL while running seamlessly on SQLite, teaching how ORM dialect abstractions bridge subtle DDL differences.

2. **Multi-Threaded Concurrency & Session Isolation in SQLite (`tests/conftest.py:13-21`, `src/services/event_service.py:74-95`)**
   - *Problem:* Testing 10 simultaneous HTTP threads with `sqlite:///:memory:` shares a single connection (`StaticPool`) and breaks across threads, while calling `db.refresh(failed_event)` after a duplicate `IntegrityError` crashes because the failed object has no persisted identity.
   - *Solution:* Configured `TEST_DB_FILE = "./test_runner.db"` with `poolclass=NullPool` and `timeout=30`, and updated `EventService` to call `self.db.rollback()` then `self.event_repo.get_by_key(clean_key)`.
   - *Lesson:* Never rely solely on optimistic pre-insert `SELECT` checks for uniqueness; always pair application checks with DB `UNIQUE` constraints and explicit rollback-then-requery recovery.

3. **Benchmark Honesty & Dialect Drift (`docs/interview-notes.md:53-64`, `scripts/benchmark_segmentation.py`)**
   - *Problem:* Initial documentation used PostgreSQL syntax examples (`EXPLAIN ANALYZE`, `ix_customers_consent_city`) alongside SQLite-measured latencies, creating risk of misleading technical claims.
   - *Solution:* Audited `.env` and `benchmark_segmentation.py`, documented honestly that benchmarks/tests ran on SQLite 3.45.3 (`EXPLAIN QUERY PLAN`), and uncovered that `Customer` ORM currently indexes `(consent_email, country)` rather than `(consent_email, city)`.
   - *Lesson:* Measure where you actually run, keep benchmark schemas synced with ORM/Alembic definitions, and never cite unverified database engines.

4. **Windows Sandbox Loopback Restriction on `TestClient` (`requirements.txt:2`)**
   - *Problem:* `starlette>=1.0.0` changed `TestClient` / `httpx` compatibility (`requirements.txt` pins `starlette>=0.40.0,<1.0.0`), and AnyIO's Windows Proactor event loop uses `socket.socketpair()`, which requires unrestricted loopback sockets (`BypassSandbox: true` in sandboxed runners).
   - *Lesson:* Pin upper bounds on fast-moving ASGI dependencies (`<1.0.0`) to prevent surprise CI breakages.

5. **SQL-Side vs. Python-Side Filtering Order (`src/services/analytics_service.py:25, 77-85`)**
   - *Problem:* Applying SQL `LIMIT` before Python `min_spend`/`segment_filter` filtering creates skewed results past 50 customers.
   - *Lesson:* Filtering and summary aggregations belong inside the same SQL `WHERE`/`HAVING` clause as `LIMIT`, not split across SQL and Python.

---

## 14. How to Defend This Project in an Interview

### 14.1 Winning Defense Strategies

1. **Defending Technology Choices Confidently:** Frame every choice around *constraints and reversibility*—*"I chose a Modular Monolith + sync SQLAlchemy + SQLite test runner because an early-stage CDP needs strict ACID correctness, fast local reproducibility, and zero operational sprawl. Meanwhile, Repository boundaries and SQLAlchemy `.with_variant()` keep the door open to flip `.env` to PostgreSQL and swap in `asyncpg` or Kafka when scale justifies it."*
2. **Explaining Metrics Without Overclaiming:** Quote **both** the exact workload and the engine: *"Over 5,000 customers and 50,000 events on SQLite 3.45.3, adding a composite B-Tree index reduced median query latency from 248.37 ms to 12.13 ms (20.48x speedup; 194.91 ms to 9.21 ms / 21.16x in an earlier run), verified with `EXPLAIN QUERY PLAN` showing full table `SCAN` turning into `SEARCH USING INDEX`."*
3. **Turning Limitations Into Architectural Maturity:** Don't hide that auth, consent-revocation cascades, or `ix_customers_consent_city` in ORM are missing. Volunteer them cleanly when asked what you'd improve next—interviewers reward engineers who spot their own code's gaps!
4. **Responding When an Interviewer Suggests an Alternative (e.g., *"Why not Redis/Elasticsearch/Kafka?"*):**
   - *Example Response:* *"Elasticsearch is great for full-text search or arbitrary facet counts across dozens of unindexed attributes, and Kafka is essential once write ingestion spikes past single-DB IOPS limits. For this system's current scope—deterministic relational rules, foreign-key integrity, and transactional `campaign_audience` snapshots—PostgreSQL/SQLite with composite B-Tree indexes avoids synchronizing a second distributed datastore (dual-write consistency bugs). Once event volume exceeds ~5k events/sec or dynamic boolean trees outgrow relational B-Trees, fronting `POST /events` with Kafka and offloading analytics to ClickHouse or Elasticsearch is the clean next step."*
5. **Responding When You Don't Know Something:** *"I haven't benchmarked that specific PostgreSQL planner edge case yet—in this repo my measurements ran on SQLite 3.45.3—but based on how `SegmentRepository` structures the query, here is my hypothesis and how I would test it with `EXPLAIN (ANALYZE, BUFFERS)`..."*

### 14.2 Red Flags and Claims to Avoid (CRITICAL)

| ❌ Red Flag Claim to AVOID | ✅ Honest, Verified Truth to State Instead |
|---|---|
| *"I ran `EXPLAIN ANALYZE` and 37 tests on PostgreSQL 16."* | *"Tests and the 55k-row benchmark ran on **SQLite 3.45.3**; the schema uses SQLAlchemy `BigIntID` and `JSONB` variants for PostgreSQL compatibility, verified by `EXPLAIN QUERY PLAN`."* |
| *"This engine handles 10,000 requests per second."* | *"No load testing (`locust`/`k6`) has been run; single-query latency was measured sequentially over 30 repetitions."* |
| *"When a user opts out (`PATCH consent_email=false`), they are automatically suppressed from all active campaigns."* | *"Future segment previews/campaigns exclude them, and `docs/architecture.md` describes cascading suppression, **but** cascading to existing `campaign_audience` rows is not yet implemented in `CustomerService.update_customer`."* |
| *"`Customer` table in production ORM already has `ix_customers_consent_city`."* | *"`Customer` ORM currently indexes `(consent_email, country)`. Only `benchmark_segmentation.py` created `(consent_email, city)`, and because the query uses `LOWER(city)`, an expression index `(consent_email, LOWER(city))` is needed next."* |
| *"`viewer.html` and the `Refresh Table` button on `index.html` query live database records."* | *"`src/static/index.html` calls live `POST /api/v1/segments/preview`, while its customer table and `viewer.html` use hardcoded sample data for UI demonstration."* |
| *"Segmentation runs in constant $O(1)$ time."* | *"B-Tree seeks are $O(\log E + k)$ where $k$ depends on matched events before hitting the category, plus `preview_segment` runs a `COUNT(*)` query over all matching customers."* |

---

## 15. Repository Verification and Evidence Index

| Claim or Topic | Exact File / Code / Command Evidence | Verification Status |
|---|---|---|
| **Modular Monolith 4-Layer Structure** | `src/api/v1/`, `src/services/`, `src/repositories/`, `src/models/` | **Verified** |
| **App Factory, CORS, Lifespan, `GET /` Route** | `src/main.py` (`create_application`, `serve_dashboard`, `CORSMiddleware`) | **Verified** (`GET /` untested in Pytest) |
| **Typed Env Config & Request-Scoped DB Session** | `src/core/config.py` (`Settings`), `src/core/database.py` (`SessionLocal`, `get_db`) | **Verified** (`get_db` bypassed by `conftest.py` override in tests) |
| **4-Table Relational Schema & Alembic DDL** | `src/models/{customer,event,campaign,campaign_audience}.py`, `alembic/versions/b7d66650bce9_*.py` | **Verified** |
| **Customer CRUD & Conflict Guard (`409`/`404`)** | `src/api/v1/customers.py`, `src/services/customer_service.py`, `tests/test_customers.py` | **Verified** |
| **Consent Revocation Cascade to `campaign_audience`** | Mentioned in `docs/architecture.md:111-112`; absent in `src/services/customer_service.py:67-95` | **Unimplemented (Docs Overclaim)** |
| **Idempotent Event Ingestion & Concurrent Race Recovery** | `src/services/event_service.py:21-95`, `tests/test_events.py`, `tests/test_concurrency.py` | **Verified** (except lines `87-93` concurrent-conflict & `event_timestamp` ignored in comparison) |
| **Event Type `'email_open'` Support** | Allowed in `src/models/event.py:50` & `schemas/event.py:7`; rejected by `EventCreate` validator (`schemas/event.py:49`) | **Partially Verified / Inconsistent** |
| **Database-Side `EXISTS` / `NOT EXISTS` Segmentation** | `src/repositories/segment_repository.py`, `tests/test_segments.py`, `tests/test_segment_edge_cases.py` | **Verified** (JSON `category` match is case-sensitive, unlike `city`) |
| **ACID Campaign Creation & Atomic Rollback** | `src/services/campaign_service.py:24-88`, `src/repositories/campaign_repository.py`, `tests/test_campaigns.py` | **Verified** (crash rollback verified via `unittest.mock.patch`) |
| **RFM Customer Analytics (`GROUP BY` + `SUM(CASE)`)** | `src/repositories/customer_repository.py:35-84`, `src/services/analytics_service.py`, `tests/test_analytics.py` | **Verified** (has `limit`-before-filter caveat at >50 users) |
| **55k-Row Segmentation Benchmark (SQLite 3.45.3)** | `scripts/benchmark_segmentation.py` executed live: **248.37 ms $\rightarrow$ 12.13 ms (20.48x)**, p95 **306.37 ms $\rightarrow$ 12.62 ms**; prior doc run: **194.91 ms $\rightarrow$ 9.21 ms (21.16x)** | **Verified on SQLite** (not PG; uses `LIMIT 20` only & `ix_customers_consent_city`) |
| **PostgreSQL Runtime Execution & PG `EXPLAIN ANALYZE`** | `.env` uses `sqlite:///./customer_engine.db`; `psql`/PG not installed locally | **Unverified on Live PostgreSQL** |
| **Automated Test Suite & Coverage** | `.\.venv\Scripts\pytest --cov=src --cov-report=term-missing -v`: **37/37 passed in 3.75s, 95% coverage** (`748` stmts, `35` missed) | **Verified** (`BypassSandbox: true` needed for AnyIO loopback in Windows sandbox) |
| **Visual Web Dashboards** | `src/static/index.html` (live `POST /segments/preview` + hardcoded KPI/table), `viewer.html` (static mock JS) | **Verified as Hybrid/Static UI** |
| **Legacy Draft Endpoints (`/{id}/evaluate`, `min_total_spend`)** | `docs/api-documentation.md:292-370` | **Unimplemented (Stale Docs)** |
| **Load / Throughput / Auth / Rate Limiting** | Absent from `src/` and `tests/` | **Not Implemented / Unverified** |
