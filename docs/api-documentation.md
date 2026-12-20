# REST API Specification & Data Contracts

All endpoints are prefixed with `/api/v1` and accept/return JSON (`Content-Type: application/json`) with timezone-aware ISO 8601 timestamps.

---

## 1. Health & Subsystems

### `GET /api/v1/health`
Verifies database connectivity (`200 OK` or `503 Service Unavailable`) and reports enabled subsystem health in `subsystems` (`database`, `warehouse.mode`, optional `redis.status`, optional `pinot.status` + `ingestion_lag_ms`).

---

## 2. Customer Profiles, Consent Compliance & RFM Analytics

### `POST /api/v1/customers`
Creates a customer profile (`201 Created`, or `409 Conflict` on duplicate email) and emits a `cdp.customers.updates` snapshot into `outbox_events` inside the same ACID transaction.

### `GET /api/v1/customers?limit=50&offset=0&after_id=`
Lists customer profiles supporting keyset cursor pagination (`after_id` returning `next_cursor`) as well as `offset` pagination. Each `CustomerResponse` includes Reverse-ETL ML score fields: `buy_score`, `churn_risk`, and `scores_updated_at`.

### `GET /api/v1/customers/{customer_id}`
Retrieves a single customer profile (`200 OK` or `404 Not Found`).

### `PATCH /api/v1/customers/{customer_id}`
Updates mutable profile fields (`first_name`, `last_name`, `city`, `consent_email`, `consent_sms`) and writes a `cdp.customers.updates` outbox event. When `consent_email` flips `true -> false`, atomically updates all `qualified` rows in `campaign_audience` for that customer to `suppressed` before `commit()`.

### `GET /api/v1/customers/analytics/rfm?min_spend=&segment=&limit=50`
Computes Recency, Frequency, and Monetary metrics via SQL CTEs (`rfm_base` -> `rfm_labeled`) so `min_spend` and `segment` filtering happen prior to `LIMIT` while `total_customers`, `cohort_breakdown`, and `total_revenue` remain accurate across the full filtered cohort.

---

## 3. Behavioral Event Ingestion (Sync Outbox & Kafka-First Async)

### `POST /api/v1/events`
Ingests `VIEW_PRODUCT`, `ADD_TO_CART`, `PURCHASE`, and `EMAIL_OPEN` (accepting `email_open` -> `EMAIL_OPEN`, rejecting future timestamps `> 60s` with `422`):
- Checks Redis fast-path idempotency (`event:idem:<event_key>`, TTL 24h) when `REDIS_ENABLED=True`.
- Enforces global uniqueness across PostgreSQL partitions via `event_dedup_keys` (`201 Created` on new event, `200 OK` on identical retry including normalized UTC timestamp, `409 Conflict` on payload/timestamp mismatch).
- Atomically writes a Pinot-ready JSON envelope to `outbox_events` (`cdp.events.raw`) inside the same DB transaction.

### `POST /api/v1/events/async`
Kafka-first high-throughput ingestion (`202 Accepted` with `{"status": "queued", "event_key": "...", "topic": "cdp.events.raw"}`) without hitting PostgreSQL synchronously. Checks Redis fast-path idempotency before producing keyed by `str(customer_id)`. Returns `503 Service Unavailable` when `KAFKA_ENABLED=False`.

### `GET /api/v1/customers/{customer_id}/events?limit=100&offset=0`
Returns customer activity history in reverse chronological order.

---

## 4. Operational Audience Segmentation (PostgreSQL + Redis Cache-Aside)

### `POST /api/v1/segments/preview?bypass_cache=false`
Evaluates relational `EXISTS` (activity) + `NOT EXISTS` (recent purchase suppression) predicates with case-insensitive city and category (`LOWER(event_payload->>'category')`) matching.
- Sets HTTP response headers `X-Cache: HIT|MISS|BYPASS` and `X-Query-Time-Ms`.
- Returns `matching_count`, `sample_customers` (including `buy_score`, `churn_risk`, `scores_updated_at`), and `applied_filters`.

---

## 5. Campaign Materialization (Sync & Background Async)

### `POST /api/v1/campaigns`
Creates an `active` campaign and materializes all matching customer IDs server-side via `INSERT INTO campaign_audience SELECT ...` (`201 Created`) inside a single ACID transaction.

### `POST /api/v1/campaigns/async`
Queues a campaign immediately (`202 Accepted`, `status: "queued"`) and runs server-side materialization in a FastAPI `BackgroundTask` using its own isolated session (`queued -> active` or `failed`).

### `GET /api/v1/campaigns/{campaign_id}`
Polls campaign status (`queued`, `active`, `failed`, etc.) and materialized `audience_count`.

### `GET /api/v1/campaigns/{campaign_id}/audience?limit=50&offset=0&after_id=`
Retrieves paginated materialized audience members supporting keyset cursor (`after_id` + `next_cursor`) and `offset` pagination.

---

## 6. Real-Time OLAP (Pinot) & Historical Warehouse Endpoints

### `POST /api/v1/analytics/realtime/audience-count`
Queries Apache Pinot `events_realtime` via `DISTINCTCOUNTTHETASKETCH(customer_id, '', ..., 'SET_DIFF($1, $2)')` and Star-Tree aggregation. Returns `estimated_audience`, `matching_events`, `engine`, `algorithm`, `pinot_time_used_ms`, `num_docs_scanned`, and `num_entries_scanned_in_filter`.

### `GET /api/v1/analytics/realtime/funnel?category=&window_minutes=60`
Queries live `VIEW_PRODUCT -> ADD_TO_CART -> PURCHASE` counts, conversion rates, and `ingestion_lag_ms` from Apache Pinot.

### `POST /api/v1/analytics/warehouse/run-batch-scoring?emit_outbox=false`
Runs the 3-stage Warehouse ETL (`Postgres -> ZSTD Parquet/Snowflake -> DuckDB/Snowflake ML scoring -> bulk_update_mappings Reverse-ETL`).

### `GET /api/v1/analytics/warehouse/status`
Returns `warehouse_mode`, `partition_count`, `total_archived_rows`, `raw_bytes`, `parquet_bytes`, `compression_multiplier`, `last_scored_at`, and `last_customers_scored`.
