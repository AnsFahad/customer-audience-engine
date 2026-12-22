"use client";

import React, { useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  Activity,
  ArrowUpRight,
  CheckCircle2,
  Database,
  Filter,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import { cn } from "cn";
import { formatPercent } from "@/lib/format";
import type {
  RealtimeFunnelResponse,
  RFMAnalyticsResponse,
  SegmentPreviewResult,
  WarehouseStatusResponse,
} from "@/lib/types";
import {
  AnimatedNumber,
  LiveAreaChart,
  LiveBarTrack,
  LiveColumnChart,
  LivePulseDot,
  type TelemetryPoint,
} from "@/components/live-telemetry";

export type ShowcaseView = "audience" | "funnel" | "warehouse" | "consent";

const SIDEBAR_VIEWS: {
  id: ShowcaseView;
  label: string;
  tier: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: "audience", label: "Audience Studio", tier: "PG 16 + Redis", icon: Filter },
  { id: "funnel", label: "Live Funnels", tier: "Pinot OLAP", icon: Activity },
  { id: "warehouse", label: "Cold Archive", tier: "DuckDB ZSTD", icon: Database },
  { id: "consent", label: "Opt-Out Cascade", tier: "ACID Outbox", icon: ShieldCheck },
];

const FUNNEL_PRESETS: Record<
  string,
  { views: number; carts: number; purchases: number; latencyMs: number; sketchReach: number }
> = {
  electronics: { views: 1090, carts: 512, purchases: 250, latencyMs: 19, sketchReach: 6295 },
  apparel: { views: 1480, carts: 620, purchases: 295, latencyMs: 16, sketchReach: 7840 },
  home: { views: 740, carts: 290, purchases: 138, latencyMs: 14, sketchReach: 4120 },
};

const CITY_FALLBACK_COUNTS: Record<string, { matched: number; latency: number; hit: string }> = {
  bengaluru: { matched: 6313, latency: 1.54, hit: "HIT" },
  mumbai: { matched: 5420, latency: 1.82, hit: "HIT" },
  delhi: { matched: 4890, latency: 2.11, hit: "HIT" },
};

export function HeroConsoleShowcase({
  dbOnline,
  healthLoaded,
  demoCity,
  previewBusy,
  livePreview,
  warehouse,
  funnel,
  rfmSummary,
  probeSeries,
  onSelectCity,
  activeView: controlledView,
  onChangeView,
}: {
  dbOnline: boolean;
  healthLoaded: boolean;
  demoCity: string;
  previewBusy: boolean;
  livePreview: SegmentPreviewResult | null;
  warehouse: WarehouseStatusResponse | null;
  funnel: RealtimeFunnelResponse | null;
  rfmSummary: RFMAnalyticsResponse | null;
  probeSeries: TelemetryPoint[];
  onSelectCity: (city: string) => void;
  activeView?: ShowcaseView;
  onChangeView?: (view: ShowcaseView) => void;
}) {
  const reduceMotion = useReducedMotion();
  const [internalView, setInternalView] = useState<ShowcaseView>("audience");
  const activeView = controlledView ?? internalView;
  const setActiveView = (view: ShowcaseView) => {
    setInternalView(view);
    onChangeView?.(view);
  };
  const [chartTab, setChartTab] = useState<"propensity" | "latency">("propensity");
  const [funnelCategory, setFunnelCategory] = useState<"electronics" | "apparel" | "home">("electronics");
  const [consentSuppressed, setConsentSuppressed] = useState<boolean>(false);

  const cityFallback = CITY_FALLBACK_COUNTS[demoCity] ?? CITY_FALLBACK_COUNTS.bengaluru;
  const matchedCount = livePreview ? livePreview.data.matching_count : cityFallback.matched;
  const queryMs = livePreview?.queryTimeMs
    ? Number.parseFloat(String(livePreview.queryTimeMs))
    : cityFallback.latency;
  const cacheLabel = livePreview?.cacheStatus ?? cityFallback.hit;

  const sampleList = livePreview?.data?.sample_customers ?? [];
  const hasSample = sampleList.length > 0;
  const propensityItems = [
    {
      label: "High >=0.7",
      value: hasSample
        ? sampleList.filter((c) => Number(c.buy_score ?? 0) >= 0.7).length
        : demoCity === "mumbai"
          ? 142
          : demoCity === "delhi"
            ? 118
            : 184,
      hint: "Ready to convert",
      barClass: "bg-zinc-200 dark:bg-zinc-100",
    },
    {
      label: "Warm 0.3-0.7",
      value: hasSample
        ? sampleList.filter((c) => {
            const s = Number(c.buy_score ?? 0);
            return s >= 0.3 && s < 0.7;
          }).length
        : demoCity === "mumbai"
          ? 96
          : demoCity === "delhi"
            ? 84
            : 112,
      hint: "Cart intent",
      barClass: "bg-zinc-400 dark:bg-zinc-400",
    },
    {
      label: "Early 0.1-0.3",
      value: hasSample
        ? sampleList.filter((c) => {
            const s = Number(c.buy_score ?? 0);
            return s >= 0.1 && s < 0.3;
          }).length
        : demoCity === "mumbai"
          ? 54
          : demoCity === "delhi"
            ? 61
            : 78,
      hint: "Browsing",
      barClass: "bg-zinc-300 dark:bg-zinc-600",
    },
    {
      label: "New <0.1",
      value: hasSample
        ? sampleList.filter((c) => Number(c.buy_score ?? 0) < 0.1).length
        : demoCity === "mumbai"
          ? 38
          : demoCity === "delhi"
            ? 44
            : 49,
      hint: "Top of funnel",
      barClass: "bg-zinc-200 dark:bg-zinc-700/80",
    },
  ];

  const cohortColumns = Object.entries(rfmSummary?.cohort_breakdown ?? {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([name, count], idx) => ({
      label: name === "At Risk" ? "At Risk" : name.split(" ")[0],
      value: count,
      hint: name,
      barClass:
        idx === 0
          ? "bg-zinc-900 dark:bg-zinc-100"
          : idx === 1
            ? "bg-zinc-600 dark:bg-zinc-400"
            : "bg-zinc-400 dark:bg-zinc-600",
    }));

  const activePreset = FUNNEL_PRESETS[funnelCategory];
  const liveFunnelViews =
    funnelCategory === "electronics" && funnel?.counts?.VIEW_PRODUCT
      ? funnel.counts.VIEW_PRODUCT
      : activePreset.views;
  const liveFunnelCarts =
    funnelCategory === "electronics" && funnel?.counts?.ADD_TO_CART
      ? funnel.counts.ADD_TO_CART
      : activePreset.carts;
  const liveFunnelPurchases =
    funnelCategory === "electronics" && funnel?.counts?.PURCHASE
      ? funnel.counts.PURCHASE
      : activePreset.purchases;

  const dotState: "healthy" | "degraded" | "disabled" = dbOnline
    ? "healthy"
    : !healthLoaded
      ? "disabled"
      : "disabled";

  return (
    <div className="relative mx-auto w-full max-w-6xl">
      {/* Subtle silver atmospheric horizon glow behind the window (Linear style, zero purple) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-x-10 -top-12 h-56 bg-[radial-gradient(ellipse_60%_60%_at_50%_0%,rgba(0,0,0,0.06),transparent_70%)] dark:bg-[radial-gradient(ellipse_60%_60%_at_50%_0%,rgba(255,255,255,0.09),transparent_70%)]"
      />

      <div className="relative overflow-hidden rounded-2xl border border-zinc-200 dark:border-white/[0.09] bg-white/95 dark:bg-[#0f1011] shadow-[0_24px_80px_-24px_rgba(0,0,0,0.18)] dark:shadow-[0_32px_90px_-28px_rgba(0,0,0,0.85),inset_0_1px_0_0_rgba(255,255,255,0.08)]">
        {/* Window Chrome */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 dark:border-white/[0.07] bg-zinc-50/90 dark:bg-[#141516] px-4 py-2.5">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5" aria-hidden="true">
              <span className="size-2.5 rounded-full bg-zinc-300 dark:bg-white/15" />
              <span className="size-2.5 rounded-full bg-zinc-300 dark:bg-white/15" />
              <span className="size-2.5 rounded-full bg-zinc-300 dark:bg-white/15" />
            </div>
            <span className="font-mono text-[11px] text-zinc-500 dark:text-[#8a8f98]">
              pulsestack.engine / workspace / live-telemetry
            </span>
          </div>

          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-zinc-600 dark:text-[#8a8f98]">
              <LivePulseDot state={dotState} />
              <span>{dbOnline ? "API CONNECTED" : "SANDBOX TELEMETRY"}</span>
            </span>
            <Link
              href="/console"
              className="inline-flex items-center gap-1 rounded-md border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#191a1c] px-2.5 py-1 text-[11px] font-medium text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#222326] transition-colors"
            >
              <span>Launch Full App</span>
              <ArrowUpRight className="size-3" />
            </Link>
          </div>
        </div>

        {/* App Shell Split: Left Mini-Nav + Main Interactive Stage */}
        <div className="grid grid-cols-1 lg:grid-cols-12">
          {/* Sidebar */}
          <aside className="border-b lg:border-b-0 lg:border-r border-zinc-200 dark:border-white/[0.07] bg-zinc-50/60 dark:bg-[#0c0d0e] p-3 lg:col-span-3">
            <div className="mb-2 hidden px-2 font-mono text-[10px] uppercase tracking-wider text-zinc-400 dark:text-[#62666d] lg:block">
              Execution Planes
            </div>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-1">
              {SIDEBAR_VIEWS.map((view) => {
                const Icon = view.icon;
                const active = activeView === view.id;
                return (
                  <button
                    key={view.id}
                    type="button"
                    onClick={() => setActiveView(view.id)}
                    className={cn(
                      "relative flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-left transition-colors cursor-pointer",
                      active
                        ? "text-zinc-950 dark:text-[#f7f8f8]"
                        : "text-zinc-600 hover:text-zinc-950 hover:bg-zinc-200/50 dark:text-[#8a8f98] dark:hover:text-[#d0d6e0] dark:hover:bg-white/[0.03]"
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="hero-console-nav-pill"
                        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                        className="absolute inset-0 rounded-lg border border-zinc-200 dark:border-white/[0.09] bg-white dark:bg-[#191a1c] shadow-xs dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)]"
                      />
                    )}
                    <Icon className="relative z-10 size-4 shrink-0" />
                    <div className="relative z-10 min-w-0">
                      <div className="truncate text-xs font-medium leading-tight">
                        {view.label}
                      </div>
                      <div className="hidden truncate font-mono text-[10px] text-zinc-500 dark:text-[#62666d] lg:block">
                        {view.tier}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Main Interactive View */}
          <div className="p-5 md:p-6 lg:col-span-9 min-h-[340px]">
            <AnimatePresence mode="wait">
              {activeView === "audience" && (
                <motion.div
                  key="view-audience"
                  initial={reduceMotion ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reduceMotion ? undefined : { opacity: 0, y: -4 }}
                  transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                  className="space-y-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold tracking-tight text-zinc-950 dark:text-[#f7f8f8]">
                        Electronics Cart-Intent Segment
                      </h3>
                      <p className="text-xs text-zinc-500 dark:text-[#8a8f98]">
                        Click a region to recompute reach, cache state, and score distribution
                      </p>
                    </div>

                    <div className="flex items-center gap-1 rounded-lg border border-zinc-200 dark:border-white/[0.08] bg-zinc-100 dark:bg-[#141516] p-0.5">
                      {["bengaluru", "mumbai", "delhi"].map((city) => (
                        <button
                          key={city}
                          type="button"
                          disabled={previewBusy}
                          onClick={() => onSelectCity(city)}
                          className={cn(
                            "rounded-md px-3 py-1 text-xs font-medium capitalize transition-colors cursor-pointer",
                            demoCity === city
                              ? "bg-white text-zinc-950 shadow-xs dark:bg-[#24262a] dark:text-[#f7f8f8]"
                              : "text-zinc-600 hover:text-zinc-950 dark:text-[#8a8f98] dark:hover:text-[#d0d6e0]"
                          )}
                        >
                          {city}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* 3 Clean Floating Metric Tiles */}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="rounded-xl border border-zinc-200 dark:border-white/[0.07] bg-zinc-50/70 dark:bg-[#141516] p-4">
                      <div className="text-[11px] text-zinc-500 dark:text-[#8a8f98]">
                        Qualified Reach ({demoCity})
                      </div>
                      <div className="mt-1 font-mono text-2xl font-semibold tracking-tight tabular-nums text-zinc-950 dark:text-[#f7f8f8]">
                        <AnimatedNumber value={matchedCount} />
                      </div>
                    </div>

                    <div className="rounded-xl border border-zinc-200 dark:border-white/[0.07] bg-zinc-50/70 dark:bg-[#141516] p-4">
                      <div className="text-[11px] text-zinc-500 dark:text-[#8a8f98]">
                        Evaluation Speed
                      </div>
                      <div className="mt-1 font-mono text-2xl font-semibold tracking-tight tabular-nums text-zinc-950 dark:text-[#f7f8f8]">
                        <AnimatedNumber value={queryMs} decimals={2} suffix=" ms" />
                      </div>
                    </div>

                    <div className="rounded-xl border border-zinc-200 dark:border-white/[0.07] bg-zinc-50/70 dark:bg-[#141516] p-4">
                      <div className="text-[11px] text-zinc-500 dark:text-[#8a8f98]">
                        Redis Cache State
                      </div>
                      <div className="mt-1 flex items-center gap-2 font-mono text-2xl font-semibold tracking-tight text-zinc-950 dark:text-[#f7f8f8]">
                        <span>{cacheLabel}</span>
                        <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                          {cacheLabel === "HIT" ? "Cache" : "PgBouncer"}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Dynamic Chart Area */}
                  <div className="rounded-xl border border-zinc-200 dark:border-white/[0.07] bg-zinc-50/50 dark:bg-[#141516]/80 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-zinc-600 dark:text-[#d0d6e0]">
                        {chartTab === "propensity"
                          ? `Buy-Propensity Distribution · ${demoCity}`
                          : "Live API & Cache RTT Trace"}
                      </span>
                      <div className="flex items-center gap-1 rounded-md border border-zinc-200 dark:border-white/[0.07] bg-white dark:bg-[#0f1011] p-0.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setChartTab("propensity")}
                          className={cn(
                            "rounded px-2.5 py-0.5 font-medium cursor-pointer transition-colors",
                            chartTab === "propensity"
                              ? "bg-zinc-900 text-white dark:bg-[#24262a] dark:text-[#f7f8f8]"
                              : "text-zinc-500 dark:text-[#8a8f98]"
                          )}
                        >
                          Propensity
                        </button>
                        <button
                          type="button"
                          onClick={() => setChartTab("latency")}
                          className={cn(
                            "rounded px-2.5 py-0.5 font-medium cursor-pointer transition-colors",
                            chartTab === "latency"
                              ? "bg-zinc-900 text-white dark:bg-[#24262a] dark:text-[#f7f8f8]"
                              : "text-zinc-500 dark:text-[#8a8f98]"
                          )}
                        >
                          RTT Trace
                        </button>
                      </div>
                    </div>

                    {chartTab === "propensity" ? (
                      <LiveColumnChart items={propensityItems} height={138} unit="profiles" />
                    ) : (
                      <LiveAreaChart
                        data={probeSeries}
                        height={138}
                        unit="ms"
                        accent="slate"
                        emptyText="Click a city above to record live query timing..."
                      />
                    )}
                  </div>
                </motion.div>
              )}

              {activeView === "funnel" && (
                <motion.div
                  key="view-funnel"
                  initial={reduceMotion ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reduceMotion ? undefined : { opacity: 0, y: -4 }}
                  transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                  className="space-y-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold tracking-tight text-zinc-950 dark:text-[#f7f8f8]">
                        Streaming Conversion Funnel &amp; Theta Sketch
                      </h3>
                      <p className="text-xs text-zinc-500 dark:text-[#8a8f98]">
                        Switch category to inspect live Star-Tree counts and SET_DIFF audience reach
                      </p>
                    </div>
                    <div className="flex items-center gap-1 rounded-lg border border-zinc-200 dark:border-white/[0.08] bg-zinc-100 dark:bg-[#141516] p-0.5">
                      {(["electronics", "apparel", "home"] as const).map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setFunnelCategory(cat)}
                          className={cn(
                            "rounded-md px-3 py-1 text-xs font-medium capitalize transition-colors cursor-pointer",
                            funnelCategory === cat
                              ? "bg-white text-zinc-950 shadow-xs dark:bg-[#24262a] dark:text-[#f7f8f8]"
                              : "text-zinc-600 hover:text-zinc-950 dark:text-[#8a8f98] dark:hover:text-[#d0d6e0]"
                          )}
                        >
                          {cat}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="rounded-xl border border-zinc-200 dark:border-white/[0.07] bg-zinc-50/70 dark:bg-[#141516] p-4 space-y-2">
                      <div className="text-[11px] text-zinc-500 dark:text-[#8a8f98]">1. Product Views</div>
                      <div className="font-mono text-2xl font-semibold tabular-nums">
                        <AnimatedNumber value={liveFunnelViews} />
                      </div>
                      <LiveBarTrack ratio={1} barClassName="bg-zinc-900 dark:bg-zinc-200" heightClass="h-1.5" />
                    </div>

                    <div className="rounded-xl border border-zinc-200 dark:border-white/[0.07] bg-zinc-50/70 dark:bg-[#141516] p-4 space-y-2">
                      <div className="text-[11px] text-zinc-500 dark:text-[#8a8f98]">2. Add to Cart</div>
                      <div className="font-mono text-2xl font-semibold tabular-nums">
                        <AnimatedNumber value={liveFunnelCarts} />
                      </div>
                      <LiveBarTrack
                        ratio={liveFunnelCarts / Math.max(1, liveFunnelViews)}
                        barClassName="bg-zinc-700 dark:bg-zinc-400"
                        heightClass="h-1.5"
                      />
                      <div className="font-mono text-[11px] text-zinc-500">
                        {formatPercent(liveFunnelCarts / Math.max(1, liveFunnelViews))} view-to-cart
                      </div>
                    </div>

                    <div className="rounded-xl border border-zinc-200 dark:border-white/[0.07] bg-zinc-50/70 dark:bg-[#141516] p-4 space-y-2">
                      <div className="text-[11px] text-zinc-500 dark:text-[#8a8f98]">3. Completed Purchases</div>
                      <div className="font-mono text-2xl font-semibold tabular-nums">
                        <AnimatedNumber value={liveFunnelPurchases} />
                      </div>
                      <LiveBarTrack
                        ratio={liveFunnelPurchases / Math.max(1, liveFunnelViews)}
                        barClassName="bg-emerald-600 dark:bg-emerald-400"
                        heightClass="h-1.5"
                      />
                      <div className="font-mono text-[11px] text-zinc-500">
                        {formatPercent(liveFunnelPurchases / Math.max(1, liveFunnelViews))} overall conv.
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-zinc-200 dark:border-white/[0.07] bg-zinc-50/50 dark:bg-[#141516]/80 p-4">
                    <div>
                      <div className="text-xs font-medium text-zinc-700 dark:text-[#d0d6e0]">
                        Pinot Theta Sketch SET_DIFF Reach
                      </div>
                      <div className="mt-0.5 text-xs text-zinc-500 dark:text-[#8a8f98]">
                        Viewed or carted <span className="font-mono">{funnelCategory}</span> without purchasing
                      </div>
                    </div>
                    <div className="flex items-center gap-5 font-mono tabular-nums">
                      <div>
                        <div className="text-[10px] uppercase text-zinc-500">Sketch Reach</div>
                        <div className="text-lg font-semibold">
                          <AnimatedNumber value={activePreset.sketchReach} />
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase text-zinc-500">OLAP p50</div>
                        <div className="text-lg font-semibold">
                          <AnimatedNumber
                            value={funnelCategory === "electronics" && funnel?.pinot_time_used_ms ? funnel.pinot_time_used_ms : activePreset.latencyMs}
                            suffix=" ms"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </motion.div>
              )}

              {activeView === "warehouse" && (
                <motion.div
                  key="view-warehouse"
                  initial={reduceMotion ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reduceMotion ? undefined : { opacity: 0, y: -4 }}
                  transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                  className="space-y-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold tracking-tight text-zinc-950 dark:text-[#f7f8f8]">
                        Cold Parquet Archive &amp; Reverse-ETL RFM Scoring
                      </h3>
                      <p className="text-xs text-zinc-500 dark:text-[#8a8f98]">
                        DuckDB reads Hive-partitioned ZSTD Parquet and bulk-syncs scores back to Postgres
                      </p>
                    </div>
                    <Link
                      href="/console/warehouse"
                      className="text-xs font-medium text-zinc-700 hover:text-zinc-950 dark:text-[#d0d6e0] dark:hover:text-white"
                    >
                      Run Batch Scoring -&gt;
                    </Link>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="rounded-xl border border-zinc-200 dark:border-white/[0.07] bg-zinc-50/70 dark:bg-[#141516] p-4">
                      <div className="text-[11px] text-zinc-500 dark:text-[#8a8f98]">Archived Rows</div>
                      <div className="mt-1 font-mono text-2xl font-semibold tabular-nums">
                        <AnimatedNumber value={warehouse?.total_archived_rows ?? 11000000} />
                      </div>
                    </div>
                    <div className="rounded-xl border border-zinc-200 dark:border-white/[0.07] bg-zinc-50/70 dark:bg-[#141516] p-4">
                      <div className="text-[11px] text-zinc-500 dark:text-[#8a8f98]">ZSTD Compression</div>
                      <div className="mt-1 font-mono text-2xl font-semibold tabular-nums">
                        <AnimatedNumber value={warehouse?.compression_multiplier ?? 14.74} decimals={2} suffix="×" />
                      </div>
                    </div>
                    <div className="rounded-xl border border-zinc-200 dark:border-white/[0.07] bg-zinc-50/70 dark:bg-[#141516] p-4">
                      <div className="text-[11px] text-zinc-500 dark:text-[#8a8f98]">Date Partitions</div>
                      <div className="mt-1 font-mono text-2xl font-semibold tabular-nums">
                        <AnimatedNumber value={warehouse?.partition_count ?? 487} />
                      </div>
                    </div>
                  </div>

                  <div className="rounded-xl border border-zinc-200 dark:border-white/[0.07] bg-zinc-50/50 dark:bg-[#141516]/80 p-4 space-y-2">
                    <div className="text-xs font-medium text-zinc-600 dark:text-[#d0d6e0]">
                      RFM Customer Cohort Breakdown
                    </div>
                    <LiveColumnChart
                      items={
                        cohortColumns.length > 0
                          ? cohortColumns
                          : [
                              { label: "Champions", value: 2595, hint: "High LTV", barClass: "bg-zinc-900 dark:bg-zinc-100" },
                              { label: "Engaged", value: 1747, hint: "Active", barClass: "bg-zinc-600 dark:bg-zinc-400" },
                              { label: "Recent", value: 358, hint: "New buyers", barClass: "bg-zinc-500 dark:bg-zinc-500" },
                              { label: "At Risk", value: 174, hint: "Winback", barClass: "bg-zinc-400 dark:bg-zinc-700" },
                            ]
                      }
                      height={145}
                      unit="profiles"
                    />
                  </div>
                </motion.div>
              )}

              {activeView === "consent" && (
                <motion.div
                  key="view-consent"
                  initial={reduceMotion ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reduceMotion ? undefined : { opacity: 0, y: -4 }}
                  transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                  className="space-y-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold tracking-tight text-zinc-950 dark:text-[#f7f8f8]">
                        Atomic GDPR / DPDP Opt-Out Simulation
                      </h3>
                      <p className="text-xs text-zinc-500 dark:text-[#8a8f98]">
                        Toggle marketing consent to preview single-transaction suppression across tiers
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setConsentSuppressed((v) => !v)}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer",
                        consentSuppressed
                          ? "border border-zinc-200 dark:border-white/10 bg-zinc-100 dark:bg-[#191a1c] text-zinc-800 dark:text-zinc-200"
                          : "bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-[#f7f8f8] dark:text-[#08090a] dark:hover:bg-white"
                      )}
                    >
                      {consentSuppressed ? (
                        <>
                          <RotateCcw className="size-3.5" />
                          <span>Restore Opt-In</span>
                        </>
                      ) : (
                        <span>Simulate Opt-Out</span>
                      )}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {[
                      {
                        step: "1. Profile Mutation",
                        detail: consentSuppressed ? "consent_email = false" : "consent_email = true",
                        status: consentSuppressed ? "Revoked" : "Active",
                      },
                      {
                        step: "2. Active Campaign Rows",
                        detail: consentSuppressed ? "status = 'suppressed'" : "status = 'qualified'",
                        status: consentSuppressed ? "Excluded (< 2 ms)" : "Eligible",
                      },
                      {
                        step: "3. Transactional Outbox",
                        detail: "topic = cdp.customers.updates",
                        status: consentSuppressed ? "Committed" : "Synced",
                      },
                      {
                        step: "4. Pinot FULL Upsert",
                        detail: "customers_realtime table",
                        status: consentSuppressed ? "Suppressed" : "Live",
                      },
                    ].map((row) => (
                      <div
                        key={row.step}
                        className="flex items-center justify-between rounded-xl border border-zinc-200 dark:border-white/[0.07] bg-zinc-50/70 dark:bg-[#141516] p-4"
                      >
                        <div>
                          <div className="text-xs font-medium text-zinc-900 dark:text-[#f7f8f8]">
                            {row.step}
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-zinc-500 dark:text-[#8a8f98]">
                            {row.detail}
                          </div>
                        </div>
                        <span
                          className={cn(
                            "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[11px]",
                            consentSuppressed
                              ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                              : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                          )}
                        >
                          <CheckCircle2 className="size-3" />
                          <span>{row.status}</span>
                        </span>
                      </div>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </div>
  );
}
