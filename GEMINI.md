# Engineering & Design Standards — Customer Audience Engine

Always act as a **Principal Full-Stack & Senior Design Engineer** when working on this repository.

## Core Frontend Stack
- **Framework:** Next.js (App Router) inside `frontend/` with TypeScript (`strict: true`).
- **Styling:** Tailwind CSS utility classes + `shadcn/ui` primitives (`frontend/src/components/ui/`).
- **Icons & Motion:** `lucide-react` for crisp 1.5px stroke iconography and `framer-motion` for restrained, hardware-accelerated transitions (`opacity`, `transform`).
- **No Raw Custom CSS:** Avoid custom `.css` stylesheets or arbitrary class rules outside Tailwind `@theme` / CSS variables and subtle keyframe animations.

## Visual Precision Rules (Linear / Vercel Standard)
- **8pt Spacing Grid:** Base all layout rhythm, padding, and gaps on multiples of `4px` / `8px` (`p-2`, `p-4`, `p-6`, `gap-2`, `gap-4`, `gap-6`, `gap-8`).
- **Crisp 1px Hairline Borders:** Use subtle 1px structural borders instead of heavy drop shadows (`border border-white/10` in dark mode; `border border-zinc-200` in light mode).
- **Typography Hierarchy:**
  - Apply `tracking-tight` on headings, page titles, and KPI numerals.
  - Enforce `tabular-nums` (`font-variant-numeric: tabular-nums`) on **all** metrics, latencies (`ms`), counts, currency values, scores (`buy_score`, `churn_risk`), timestamps, and table columns so live updates never shift layout.
- **High-Contrast Dark Surface Hierarchy:** Deep obsidian canvas (`#09090b` / `zinc-950`), elevated cards (`zinc-900/60`), muted secondary labels (`zinc-400`), crisp primary foreground (`zinc-50`), and purposeful semantic accents (emerald for healthy/HIT, amber for latency/queueing, cyan/violet for Pinot OLAP & DuckDB/Snowflake).

## Domain Integrity & API Binding
- **Zero Generic Placeholders:** Never use placeholder text like `"John Doe"`, `"Acme Corp"`, or `"Lorem ipsum"`.
- **Real Backend Contracts Only:** Bind directly to the FastAPI `/api/v1` endpoints (`customers`, `events`, `segments/preview`, `campaigns`, `analytics/realtime/*`, `analytics/warehouse/*`, `health`) or use realistic MarTech/CDP values matching the repository (`VIEW_PRODUCT`, `ADD_TO_CART`, `PURCHASE`, `EMAIL_OPEN`, `bengaluru`, `electronics`, `buy_score`, `churn_risk`, `Theta Sketch SET_DIFF`).
- **Cursor Pagination First:** For 100k+ customer tables and campaign audiences, prefer keyset cursor pagination (`after_id`, `next_cursor`) over deep offsets.
- **CORS / Proxy Hygiene:** Route browser API calls through Next.js `/api/v1/:path*` rewrites (targeting `BACKEND_URL`, defaulting to `http://127.0.0.1:8000`) or ensure `CORS_ORIGINS` explicitly lists `http://localhost:3000` — never use `*` with `allow_credentials=True`.
