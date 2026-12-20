---
name: ui-design
description: Project UI engineering rulebook for Customer Audience Engine covering typography, dark obsidian surface hierarchy, 8pt spacing grid, hairline borders, tabular numerals, and restrained Framer Motion interactions.
---

# UI Design Rulebook — Customer Audience Engine

## 1. Typography & Numerals
- **Font Pairing:** Sans (`Geist` / `Inter`) for UI prose & labels; monospace (`Geist Mono` / `JetBrains Mono`) for event keys, partition IDs, latencies, and raw SQL/JSON identifiers.
- **Tight Tracking:** Apply `tracking-tight` on `h1`–`h3` headings and large KPI numerals.
- **Tabular Numerals:** Enforce `tabular-nums` on every metric, millisecond counter (`ms`), reach count, conversion percentage, `buy_score`, `churn_risk`, currency (`$`), cursor ID, and table cell so real-time updates never cause horizontal layout jitter.
- **Single-Line Truncation:** Use `truncate` and `min-w-0` on table cells and badges containing emails or campaign titles.

## 2. Layout Hierarchy & 8pt Grid
- **8pt Rhythm:** Align all outer container padding, card internals, and flex/grid gaps to multiples of `4px`/`8px` (`p-4`, `p-6`, `gap-2`, `gap-4`, `gap-6`).
- **Linear / Vercel Structural Clarity:**
  - Persistent top header (`56px` height) displaying brand mark, active environment, and live 4-subsystem status pills (PostgreSQL+PgBouncer, Redis, Apache Pinot + `ingestion_lag_ms`, Warehouse Mode).
  - Crisp 240px desktop collapsible left rail (or clean top sub-navigation) separating **Overview / Segmentation**, **Real-Time Pinot OLAP**, **Warehouse & Reverse-ETL**, **Campaigns**, and **Customers & Consent**.
- **Hairline Borders over Heavy Shadows:** Separate planes using `border border-white/10` (dark) or `border border-zinc-200` (light), avoiding drop-shadow clutter (`shadow-none`).

## 3. Contrast & Semantic Surface Hierarchy
- **Canvas:** `#09090b` (`bg-zinc-950`) base background.
- **Elevated Surface:** `bg-zinc-900/60` for primary cards and panels, `bg-zinc-900` for sticky table headers and popovers.
- **Foreground Contrast:** Primary values in `text-zinc-50`; secondary axis labels, helper text, and table metadata in `text-zinc-400` (`>= 4.5:1` contrast ratio).
- **Semantic Accents:**
  - `emerald-400` / `emerald-500/15`: Healthy subsystems, `X-Cache: HIT`, active consent (`true`), materialized `active` campaigns.
  - `amber-400` / `amber-500/15`: `X-Cache: MISS`, `queued` async jobs, non-zero ingestion lag warning.
  - `cyan-400` / `violet-400`: Apache Pinot Theta Sketch / Star-Tree analytics and DuckDB/Snowflake ML scoring.
  - `rose-400`: Revoked consent (`suppressed`), `failed` status, or unreachable dependency.

## 4. Micro-Interactions & Motion Performance
- Use Framer Motion (`framer-motion`) exclusively on GPU-composited properties (`opacity`, `transform`) with `duration: 0.16–0.24` and `ease: [0.16, 1, 0.3, 1]` (`easeOut`).
- Avoid animating layout properties (`height`, `width`, `margin`, `padding`) or blur filters on large containers.
- Respect `prefers-reduced-motion` (`useReducedMotion()`).
- Use `shadcn/ui` `<Skeleton />` matching final table/card dimensions so initial async hydration has zero CLS (Cumulative Layout Shift).
