"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowRight, Check, Code2, Menu, X } from "lucide-react";
import { api } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import type {
  HealthResponse,
  RealtimeFunnelResponse,
  RFMAnalyticsResponse,
  SegmentPreviewResult,
  WarehouseStatusResponse,
} from "@/lib/types";
import { BrandMark } from "@/components/console-shell";
import { HeroConsoleShowcase, type ShowcaseView } from "@/components/hero-console-showcase";
import { HeroTopologyStage } from "@/components/hero-topology-stage";
import { LiveBarTrack, TypewriterText } from "@/components/live-telemetry";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";

const BENCHMARKS = [
  { metric: "1.54 ms", label: "Redis Cache HIT", note: "vs 250.9 ms uncached Postgres" },
  { metric: "19.0 ms", label: "Pinot Theta Sketch", note: "20-thread concurrent OLAP p50" },
  { metric: "14.74×", label: "ZSTD Compression", note: "16.1 B/row vs 354.2 B/row" },
  { metric: "< 15 ms", label: "Partition Drop", note: "Zero autovacuum tuple bloat" },
];

export default function ArchitectureShowcasePage() {
  const reduceMotion = useReducedMotion();
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthLoaded, setHealthLoaded] = useState<boolean>(false);
  const [warehouse, setWarehouse] = useState<WarehouseStatusResponse | null>(null);
  const [funnel, setFunnel] = useState<RealtimeFunnelResponse | null>(null);
  const [rfmSummary, setRfmSummary] = useState<RFMAnalyticsResponse | null>(null);
  const [probeSeries, setProbeSeries] = useState<{ label: string; value: number; meta?: string }[]>([]);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);

  const [demoCity, setDemoCity] = useState<string>("bengaluru");
  const [showcaseView, setShowcaseView] = useState<ShowcaseView>("audience");
  const [livePreview, setLivePreview] = useState<SegmentPreviewResult | null>(null);
  const [previewBusy, setPreviewBusy] = useState<boolean>(false);

  const [monthlyEventsM, setMonthlyEventsM] = useState<number>(100);
  const [profilesK, setProfilesK] = useState<number>(250);

  useEffect(() => {
    let active = true;
    const formatTimeLabel = () =>
      new Date().toLocaleTimeString("en-US", {
        hour12: false,
        minute: "2-digit",
        second: "2-digit",
      });

    const probeHealth = async () => {
      const t0 = performance.now();
      const h = await api.getHealth().catch(() => null);
      if (!active) return null;
      setHealthLoaded(true);
      const rttMs = Math.max(1, Math.round(performance.now() - t0));
      if (h) {
        setHealth(h);
        setProbeSeries((prev) => [
          ...prev.slice(-11),
          {
            label: formatTimeLabel(),
            value: rttMs,
            meta: h.subsystems?.redis?.status === "connected" ? "PG + Redis" : "PG",
          },
        ]);
      }
      return h;
    };

    const bootstrap = async () => {
      try {
        const h = await probeHealth();
        if (!active) return;

        const pinotActive = h?.subsystems?.pinot?.status === "connected";
        const [w, f, seg, rfm] = await Promise.allSettled([
          api.getWarehouseStatus(),
          pinotActive ? api.getRealtimeFunnel("electronics", 1440) : Promise.resolve(null),
          api.previewSegment(
            {
              city: "bengaluru",
              product_category: "electronics",
              activity_days: 30,
              exclude_purchase_days: 14,
              require_marketing_consent: true,
            },
            false
          ),
          api.getRfmAnalytics({ limit: 5 }),
        ]);
        if (!active) return;
        if (w.status === "fulfilled") setWarehouse(w.value);
        if (f.status === "fulfilled" && f.value) setFunnel(f.value);
        if (seg.status === "fulfilled") setLivePreview(seg.value);
        if (rfm.status === "fulfilled") setRfmSummary(rfm.value);
      } catch {
        // landing page stays resilient offline
      }
    };
    void bootstrap();
    const timer = window.setInterval(() => {
      void probeHealth();
    }, 6000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const triggerInteractivePreview = async (cityChoice: string) => {
    setDemoCity(cityChoice);
    setPreviewBusy(true);
    try {
      const res = await api.previewSegment(
        {
          city: cityChoice,
          product_category: "electronics",
          activity_days: 30,
          exclude_purchase_days: 14,
          require_marketing_consent: true,
        },
        false
      );
      setLivePreview(res);
      const qMs = Number.parseFloat(String(res.queryTimeMs ?? "0")) || 1;
      const ts = new Date().toLocaleTimeString("en-US", {
        hour12: false,
        minute: "2-digit",
        second: "2-digit",
      });
      setProbeSeries((prev) => [
        ...prev.slice(-11),
        {
          label: ts,
          value: Math.round(qMs),
          meta: `${cityChoice} · ${res.cacheStatus ?? "LIVE"}`,
        },
      ]);
    } catch {
      // ignore if offline
    } finally {
      setPreviewBusy(false);
    }
  };

  // Modeled from measured repository bytes/row (354.21 B PG vs 16.05 B Parquet)
  const annualEvents = monthlyEventsM * 1_000_000 * 12;
  const monolithGb = Math.round((annualEvents * 354.21) / 1024 ** 3);
  const hybridParquetGb = Math.max(1, Math.round((annualEvents * 16.05) / 1024 ** 3));
  const storageSavedGb = Math.max(0, monolithGb - hybridParquetGb);
  const storageReductionPct = Math.round((storageSavedGb / Math.max(1, monolithGb)) * 100);

  const dbOnline = health?.subsystems?.database?.status === "connected";

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Translucent Hairline Header */}
      <header className="sticky top-0 z-40 border-b border-zinc-200 dark:border-white/[0.07] bg-white/85 dark:bg-[#08090a]/85 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 md:px-6">
          <Link
            href="/"
            className="flex items-center gap-2.5 rounded-md shrink-0 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-400/50"
          >
            <BrandMark />
            <span className="whitespace-nowrap text-sm font-semibold tracking-tight text-zinc-950 dark:text-[#f7f8f8]">
              PulseStack
            </span>
          </Link>

          <nav className="hidden items-center gap-8 text-[13px] font-medium text-zinc-600 dark:text-[#8a8f98] md:flex">
            <a href="#showcase" className="hover:text-zinc-950 dark:hover:text-[#f7f8f8] transition-colors">
              Interactive Console
            </a>
            <a href="#benchmarks" className="hover:text-zinc-950 dark:hover:text-[#f7f8f8] transition-colors">
              Benchmarks
            </a>
            <a href="#estimator" className="hover:text-zinc-950 dark:hover:text-[#f7f8f8] transition-colors">
              Scale &amp; Architecture
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <ThemeToggle />
            <Button
              nativeButton={false}
              variant="ghost"
              size="sm"
              render={
                <a
                  href="https://github.com/AnsFahad/customer-audience-engine"
                  target="_blank"
                  rel="noreferrer"
                />
              }
              className="hidden sm:inline-flex h-8 gap-1.5 text-xs text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950 dark:text-[#d0d6e0] dark:hover:bg-white/[0.06] dark:hover:text-[#f7f8f8]"
            >
              <Code2 className="size-3.5" />
              <span>GitHub</span>
            </Button>
            <Button
              nativeButton={false}
              render={<Link href="/console" />}
              size="sm"
              className="h-8 gap-1.5 rounded-lg bg-zinc-950 text-xs font-medium text-white hover:bg-zinc-800 dark:bg-[#f7f8f8] dark:text-[#08090a] dark:hover:bg-white px-3"
            >
              <span>Open Console</span>
              <ArrowRight className="size-3.5" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              aria-label="Toggle mobile menu"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="md:hidden border-zinc-200 bg-white text-zinc-800 dark:border-white/[0.1] dark:bg-[#141516] dark:text-zinc-200"
            >
              {mobileMenuOpen ? <X className="size-4" /> : <Menu className="size-4" />}
            </Button>
          </div>
        </div>

        <AnimatePresence>
          {mobileMenuOpen && (
            <motion.div
              initial={reduceMotion ? false : { opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduceMotion ? undefined : { opacity: 0, y: -6 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className="border-t border-zinc-200 dark:border-white/[0.07] bg-white/95 dark:bg-[#08090a]/95 px-4 py-4 backdrop-blur-md md:hidden"
            >
              <div className="flex flex-col gap-3 text-sm font-medium text-zinc-700 dark:text-[#d0d6e0]">
                <a href="#showcase" onClick={() => setMobileMenuOpen(false)}>
                  Interactive Console
                </a>
                <a href="#benchmarks" onClick={() => setMobileMenuOpen(false)}>
                  Benchmarks
                </a>
                <a href="#estimator" onClick={() => setMobileMenuOpen(false)}>
                  Scale &amp; Architecture
                </a>
                <div className="flex gap-2 pt-2 border-t border-zinc-200 dark:border-white/[0.07]">
                  <Button
                    nativeButton={false}
                    size="sm"
                    variant="outline"
                    render={
                      <a
                        href="https://github.com/AnsFahad/customer-audience-engine"
                        target="_blank"
                        rel="noreferrer"
                      />
                    }
                    className="gap-1.5"
                  >
                    <Code2 className="size-3.5" />
                    <span>GitHub</span>
                  </Button>
                  <Button nativeButton={false} size="sm" render={<Link href="/console" />}>
                    Open Console
                  </Button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </header>

      <main>
        {/* 1. Cinematic Linear-Style Hero Split (Dynamic Heading + Live 3D Topology) + Interactive Console */}
        <section className="relative overflow-hidden pt-10 pb-20 md:pt-14 md:pb-24">
          <div className="mx-auto max-w-6xl px-4 md:px-6 space-y-12 md:space-y-14">
            <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12 lg:gap-10">
              <div className="space-y-5 lg:col-span-6">
                <div className="inline-flex items-center gap-2 rounded-full border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04] px-3 py-1 text-xs font-medium text-zinc-600 dark:text-[#d0d6e0] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)]">
                  <span>PostgreSQL 16</span>
                  <span className="text-zinc-400 dark:text-zinc-600">·</span>
                  <span>Apache Pinot</span>
                  <span className="text-zinc-400 dark:text-zinc-600">·</span>
                  <span>DuckDB &amp; Snowflake</span>
                </div>

                <h1 className="text-3xl font-semibold tracking-[-0.035em] leading-[1.08] text-zinc-950 dark:text-[#f7f8f8] sm:text-5xl lg:text-[3.1rem] min-h-[3.3em] sm:min-h-[2.3em]">
                  Real-time customer audiences,{" "}
                  <span className="block text-zinc-500 dark:text-[#9ca3af]">
                    <TypewriterText
                      phrases={[
                        "built for billion-row scale.",
                        "evaluated in sub-5ms.",
                        "streamed via Apache Pinot.",
                        "archived 14.74× in Parquet.",
                      ]}
                    />
                  </span>
                </h1>

                <p className="max-w-xl text-base text-zinc-600 dark:text-[#8a8f98] leading-relaxed">
                  Evaluate sub-5ms hot segments in Redis and PostgreSQL, stream live Theta Sketch
                  funnels in Apache Pinot, and compress historical behavior 14.74× in ZSTD Parquet.
                </p>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <Button
                    nativeButton={false}
                    size="lg"
                    render={<Link href="/console" />}
                    className="gap-2 rounded-lg bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-[#f7f8f8] dark:text-[#08090a] dark:hover:bg-white font-medium shadow-sm"
                  >
                    <span>Open Live Console</span>
                    <ArrowRight className="size-4" />
                  </Button>
                  <Button
                    nativeButton={false}
                    size="lg"
                    variant="outline"
                    render={
                      <a
                        href="https://github.com/AnsFahad/customer-audience-engine"
                        target="_blank"
                        rel="noreferrer"
                      />
                    }
                    className="gap-2 rounded-lg border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-100 dark:border-white/[0.1] dark:bg-white/[0.03] dark:text-[#d0d6e0] dark:hover:bg-white/[0.07]"
                  >
                    <Code2 className="size-4" />
                    <span>View Source on GitHub</span>
                  </Button>
                </div>
              </div>

              <div className="lg:col-span-6">
                <HeroTopologyStage
                  dbOnline={dbOnline}
                  compressionMultiplier={warehouse?.compression_multiplier ?? 14.74}
                  onTierJump={(tier) =>
                    setShowcaseView(
                      tier === "stream"
                        ? "funnel"
                        : tier === "warehouse"
                          ? "warehouse"
                          : "audience"
                    )
                  }
                />
              </div>
            </div>

            <div id="showcase">
              <HeroConsoleShowcase
                dbOnline={dbOnline}
                healthLoaded={healthLoaded}
                demoCity={demoCity}
                previewBusy={previewBusy}
                livePreview={livePreview}
                warehouse={warehouse}
                funnel={funnel}
                rfmSummary={rfmSummary}
                probeSeries={probeSeries}
                onSelectCity={(c) => void triggerInteractivePreview(c)}
                activeView={showcaseView}
                onChangeView={setShowcaseView}
              />
            </div>
          </div>
        </section>

        {/* 2. Quiet Typographic Benchmark Band (Open, Unboxed) */}
        <section id="benchmarks" className="border-y border-zinc-200 dark:border-white/[0.07] bg-zinc-50/50 dark:bg-[#0b0c0e]">
          <div className="mx-auto grid max-w-6xl grid-cols-2 divide-x divide-y divide-zinc-200 dark:divide-white/[0.07] lg:grid-cols-4 lg:divide-y-0">
            {BENCHMARKS.map((item) => (
              <div key={item.label} className="px-5 py-8 md:px-7">
                <div className="text-xs font-medium text-zinc-500 dark:text-[#8a8f98]">
                  {item.label}
                </div>
                <div className="mt-2 font-mono text-3xl font-semibold tracking-tight tabular-nums text-zinc-950 dark:text-[#f7f8f8]">
                  {item.metric}
                </div>
                <div className="mt-1 text-xs text-zinc-500 dark:text-[#62666d]">{item.note}</div>
              </div>
            ))}
          </div>
        </section>

        {/* 3. Interactive Scale Estimator & 3-Tier Architecture Comparison */}
        <section id="estimator" className="py-20 md:py-28">
          <div className="mx-auto max-w-6xl px-4 md:px-6 space-y-12">
            <div className="max-w-2xl space-y-3">
              <h2 className="text-3xl font-semibold tracking-[-0.03em] text-zinc-950 dark:text-[#f7f8f8] sm:text-4xl">
                Designed to keep OLTP PostgreSQL slim.
              </h2>
              <p className="text-sm sm:text-base text-zinc-600 dark:text-[#8a8f98]">
                Slide event volume below to model annual PostgreSQL row-store size (<code className="font-mono">354.2 B/row</code>) against Hive-partitioned ZSTD Parquet (<code className="font-mono">16.1 B/row</code>).
              </p>
            </div>

            <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-start">
              {/* Left: Open Interactive Storage Simulator */}
              <div className="space-y-6 rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#0f1011] p-6 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)] lg:col-span-6">
                <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                  <div className="space-y-2">
                    <div className="flex justify-between text-xs">
                      <label htmlFor="est-events" className="font-medium text-zinc-600 dark:text-[#d0d6e0]">
                        Monthly Events
                      </label>
                      <span className="font-mono font-semibold tabular-nums">
                        {monthlyEventsM}M / mo
                      </span>
                    </div>
                    <input
                      id="est-events"
                      type="range"
                      min={10}
                      max={500}
                      step={10}
                      value={monthlyEventsM}
                      onChange={(e) => setMonthlyEventsM(Number(e.target.value))}
                      className="w-full accent-zinc-900 dark:accent-zinc-200 cursor-pointer"
                    />
                  </div>

                  <div className="space-y-2">
                    <div className="flex justify-between text-xs">
                      <label htmlFor="est-profiles" className="font-medium text-zinc-600 dark:text-[#d0d6e0]">
                        Customer Profiles
                      </label>
                      <span className="font-mono font-semibold tabular-nums">
                        {formatNumber(profilesK * 1000)}
                      </span>
                    </div>
                    <input
                      id="est-profiles"
                      type="range"
                      min={50}
                      max={2000}
                      step={50}
                      value={profilesK}
                      onChange={(e) => setProfilesK(Number(e.target.value))}
                      className="w-full accent-zinc-900 dark:accent-zinc-200 cursor-pointer"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-4 border-y border-zinc-200 dark:border-white/[0.07] py-4 font-mono tabular-nums">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                      OLTP Saved
                    </div>
                    <div className="mt-1 text-xl font-semibold text-zinc-950 dark:text-[#f7f8f8]">
                      {formatNumber(storageSavedGb)} GiB
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                      ZSTD Archive
                    </div>
                    <div className="mt-1 text-xl font-semibold text-zinc-950 dark:text-[#f7f8f8]">
                      {formatNumber(hybridParquetGb)} GiB
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                      Reduction
                    </div>
                    <div className="mt-1 text-xl font-semibold text-emerald-700 dark:text-emerald-400">
                      {storageReductionPct}%
                    </div>
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="space-y-1.5 text-xs">
                    <div className="flex justify-between font-mono tabular-nums text-zinc-500 dark:text-[#8a8f98]">
                      <span>Postgres Row Store ({((monthlyEventsM * 12) / 1000).toFixed(2)}B events/yr)</span>
                      <span>{formatNumber(monolithGb)} GiB</span>
                    </div>
                    <LiveBarTrack
                      ratio={1}
                      barClassName="bg-zinc-400 dark:bg-zinc-600"
                      heightClass="h-2"
                    />
                  </div>
                  <div className="space-y-1.5 text-xs">
                    <div className="flex justify-between font-mono tabular-nums text-zinc-900 dark:text-[#f7f8f8]">
                      <span>3-Tier ZSTD Parquet / Snowflake</span>
                      <span>{formatNumber(hybridParquetGb)} GiB</span>
                    </div>
                    <LiveBarTrack
                      ratio={hybridParquetGb / Math.max(1, monolithGb)}
                      barClassName="bg-zinc-950 dark:bg-[#f7f8f8]"
                      heightClass="h-2"
                    />
                  </div>
                </div>
              </div>

              {/* Right: Clean Unboxed Architectural Matrix */}
              <div className="lg:col-span-6">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-zinc-200 dark:border-white/[0.08] text-xs uppercase tracking-wider text-zinc-500 dark:text-[#8a8f98]">
                        <th className="py-3 pr-4 font-medium">Dimension</th>
                        <th className="py-3 px-4 font-medium">Postgres Only</th>
                        <th className="py-3 pl-4 font-medium text-zinc-950 dark:text-[#f7f8f8]">
                          PulseStack 3-Tier
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-200 dark:divide-white/[0.07]">
                      {[
                        ["Retention", "DELETE + autovacuum bloat", "Instant DROP TABLE partition"],
                        ["Live Funnel Reach", "Slow DISTINCT table locks", "Pinot Theta Sketch SET_DIFF"],
                        ["GDPR Opt-Out", "Manual async cleanup", "Single ACID transaction + Outbox"],
                        ["4B Event Store", "1.29+ TiB heap & indexes", "~59.8 GiB ZSTD Parquet"],
                        ["ML Scoring", "Starves OLTP connections", "DuckDB / Snowflake Reverse-ETL"],
                      ].map(([dim, mono, ps]) => (
                        <tr key={dim}>
                          <td className="py-4 pr-4 font-medium text-zinc-950 dark:text-[#f7f8f8]">
                            {dim}
                          </td>
                          <td className="py-4 px-4 text-zinc-500 dark:text-[#8a8f98]">{mono}</td>
                          <td className="py-4 pl-4 text-zinc-900 dark:text-[#d0d6e0]">
                            <span className="inline-flex items-center gap-1.5">
                              <Check className="size-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                              {ps}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="mt-6 flex flex-wrap items-center gap-4 pt-2 text-xs text-zinc-500 dark:text-[#8a8f98]">
                  <Link
                    href="/console/customers"
                    className="font-medium text-zinc-900 hover:underline dark:text-[#f7f8f8]"
                  >
                    Cursor-Paginated Directory -&gt;
                  </Link>
                  <Link
                    href="/console/warehouse"
                    className="font-medium text-zinc-900 hover:underline dark:text-[#f7f8f8]"
                  >
                    Warehouse Reverse-ETL -&gt;
                  </Link>
                  <Link
                    href="/console/realtime"
                    className="font-medium text-zinc-900 hover:underline dark:text-[#f7f8f8]"
                  >
                    Live Pinot Funnels -&gt;
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-zinc-200 dark:border-white/[0.07] py-8 text-xs text-zinc-500 dark:text-[#62666d]">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-4 sm:flex-row md:px-6">
          <div className="flex items-center gap-2">
            <BrandMark className="size-5" />
            <span>PulseStack CDP · Customer Audience Engine</span>
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <Link href="/console" className="hover:text-zinc-950 dark:hover:text-[#d0d6e0]">
              Audience Builder
            </Link>
            <Link href="/console/realtime" className="hover:text-zinc-950 dark:hover:text-[#d0d6e0]">
              Live Funnels
            </Link>
            <Link href="/console/warehouse" className="hover:text-zinc-950 dark:hover:text-[#d0d6e0]">
              Propensity &amp; RFM
            </Link>
            <Link href="/console/customers" className="hover:text-zinc-950 dark:hover:text-[#d0d6e0]">
              Customer Directory
            </Link>
            <a
              href="https://github.com/AnsFahad/customer-audience-engine"
              target="_blank"
              rel="noreferrer"
              className="hover:text-zinc-950 dark:hover:text-[#d0d6e0]"
            >
              GitHub
            </a>
            <Link href="/privacy" className="hover:text-zinc-950 dark:hover:text-[#d0d6e0]">
              Privacy
            </Link>
            <Link href="/terms" className="hover:text-zinc-950 dark:hover:text-[#d0d6e0]">
              Terms
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
