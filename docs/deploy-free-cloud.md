# Free Cloud Deployment Guide ($0/month)

Deploy **Customer Audience Engine (PulseStack)** on a zero-cost production-style stack:

| Layer | Free Provider | Role |
|---|---|---|
| **Frontend UI** | **Vercel** (Hobby) | Next.js 16 App Router landing page & CDP console (`frontend/`) |
| **Backend API** | **Render** (Free Web Service) | FastAPI + DuckDB Parquet batch scoring (`render.yaml`) |
| **Hot OLTP Database** | **Neon** (Free Postgres 16, 0.5 GB) | Partitioned `events`, `customers`, `campaigns`, and `outbox_events` |
| **Cache & Dedup** | **Upstash** (Free Redis) | Cache-aside `POST /segments/preview` and 24h event idempotency |

> [!NOTE]
> Free tiers do not run Redpanda/Apache Pinot (`KAFKA_ENABLED=False`, `PINOT_ENABLED=False` in `render.yaml`), keeping everything inside 512 MB RAM at `$0/month`. On the UI, Postgres segmentation, async campaigns, GDPR consent revocation, 100k-style cursor directory, storefront tracking SDK, and DuckDB ZSTD Parquet Reverse-ETL work out of the box.

---

## Step 1 — Create Free PostgreSQL on Neon

1. Sign in to [Neon](https://neon.tech) and create a project (PostgreSQL 16).
2. In **Connection Details**, copy **two** connection strings:
   - **Pooled connection** (contains `-pooler` in the hostname) -> save as `DATABASE_URL`
   - **Direct connection** (no `-pooler`) -> save as `DIRECT_DATABASE_URL`
3. You can paste `postgresql://...` as-is; [`src/core/config.py`](../src/core/config.py) automatically normalizes `postgres://` and `postgresql://` into `postgresql+psycopg2://`.

---

## Step 2 — Create Free Redis on Upstash

1. Sign in to [Upstash](https://upstash.com) and create a Redis database in the same region as Render/Neon.
2. Copy the **TLS Redis URL** (`rediss://default:<token>@<endpoint>.upstash.io:6379`) -> save as `REDIS_URL`.

---

## Step 3 — Deploy Backend on Render via Blueprint (`render.yaml`)

1. Push your repository to GitHub (make sure `render.yaml` and `scripts/seed_cloud_demo.py` are committed).
2. In the [Render Dashboard](https://dashboard.render.com), click **New + -> Blueprint** and select this GitHub repository.
3. Render reads [`render.yaml`](../render.yaml), configures `DUCKDB_MEMORY_LIMIT=256MB`, and runs:
   ```bash
   alembic upgrade head && python -m scripts.seed_cloud_demo && uvicorn src.main:app --host 0.0.0.0 --port $PORT
   ```
4. Fill in the prompted environment variables:
   - `DATABASE_URL` = Neon pooled URL
   - `DIRECT_DATABASE_URL` = Neon direct URL
   - `REDIS_URL` = Upstash `rediss://...` URL
   - `CORS_ORIGINS` = `http://localhost:3000` (we will add your Vercel URL in Step 4)
5. Wait for `/api/v1/health` to report healthy and note your backend URL (e.g., `https://pulsestack-cdp-api.onrender.com`).

### What `seed_cloud_demo.py` does automatically
- Runs **idempotently** on every boot: if `customers` is empty (`0` rows), it seeds **5,000 customers**, **40,000 events** (~25–35 MB total in Neon, safely under Neon's 500 MB limit), 2 starter campaigns, and 1 sandbox webhook.
- Because Render Free containers have an **ephemeral local disk**, any restart wipes `./data/warehouse`. On startup, `seed_cloud_demo.py` detects `total_archived_rows == 0` and automatically rebuilds the local DuckDB ZSTD Parquet warehouse + customer ML scores (`buy_score`, `churn_risk`) from Neon Postgres without duplicating DB rows.

---

## Step 4 — Deploy Frontend on Vercel

1. In [Vercel](https://vercel.com), click **Add New -> Project** and import the same GitHub repository.
2. Set **Root Directory** to `frontend`.
3. Under **Environment Variables**, add:
   - `BACKEND_URL` = `https://pulsestack-cdp-api.onrender.com` *(your Render URL from Step 3, with no trailing slash)*
   - *(Optional)* `RESEND_API_KEY` and `RESEND_FROM_EMAIL` if you want Waitlist / Contact forms to send live transactional emails via Resend.
4. Click **Deploy**.
5. Copy your live Vercel URL (e.g., `https://customer-audience-engine.vercel.app`).
6. Go back to **Render -> Environment**, update `CORS_ORIGINS` to:
   ```text
   https://customer-audience-engine.vercel.app,http://localhost:3000
   ```
   and click **Save & Deploy**.

---

## Free-Tier Caveats to Expect

- **Render cold start:** Render Free spins down after 15 minutes of inactivity; the first request after idle takes ~30–50 seconds to boot Uvicorn and rebuild ephemeral Parquet files (~1–2 seconds for 40k rows).
- **Real-time Pinot tab:** With `PINOT_ENABLED=False` and `KAFKA_ENABLED=False` on the `$0` tier, the core PostgreSQL, Redis, DuckDB Parquet, Campaign, Consent, and Customer Directory workflows run live; Redpanda + Apache Pinot remain toggleable when deploying on Docker / cloud VMs.
