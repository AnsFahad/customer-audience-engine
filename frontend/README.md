# PulseStack CDP — Next.js 16 Frontend (`frontend/`)

Commercial SaaS landing page, TCO estimator, and multi-tenant CDP console built with **Next.js 16.5 (App Router)**, **TypeScript (`strict: true`)**, **Tailwind CSS v4**, **`shadcn/ui` (`@base-ui/react`)**, **`lucide-react`**, and **`framer-motion`**.

## Key Routes

| Route | Purpose |
|---|---|
| `/` | Commercial landing page, live cluster telemetry, interactive product tour, 4B-row TCO calculator, and lead capture (`POST /api/leads`) |
| `/console` | Audience Builder (`POST /api/v1/segments/preview`, Redis `X-Cache` telemetry, async campaign launch) |
| `/console/campaigns` | Campaign jobs manager, pause/resume controls, CSV export, and outbound webhook sync (`POST /api/v1/campaigns/{id}/sync`) |
| `/console/realtime` | Apache Pinot live conversion funnels (`VIEW_PRODUCT -> ADD_TO_CART -> PURCHASE`) + 100-event Redpanda burst trigger |
| `/console/warehouse` | DuckDB / Snowflake archive stats, cohort charts, and async Reverse-ETL ML propensity scoring |
| `/console/customers` | `after_id` cursor-paginated 100k Customer Directory, profile timeline, and atomic GDPR opt-out toggle |
| `/console/integrations` | Workspace plan metering, `pk_live_` / `sk_live_` API keys, 3-line JS SDK snippet, checkout webhook simulator, and destination CRUD |
| `/login` · `/signup` | Multi-tenant workspace registration & HS256 JWT authentication |

## Local Development

```powershell
cd frontend
npm install
npm run dev
```

Open `http://127.0.0.1:3000`. All `/api/v1/:path*` calls proxy automatically to `BACKEND_URL` (default `http://127.0.0.1:8000`) via [next.config.ts](next.config.ts).

## Vercel Deployment & Build Checks

- Set **Root Directory** to `frontend` and configure `BACKEND_URL=https://<your-fastapi-host>` in Vercel Environment Variables.
- Production checks:
  ```powershell
  npm run lint
  npx tsc --noEmit
  npm run build
  ```
