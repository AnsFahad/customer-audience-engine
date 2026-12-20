"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  Activity,
  ArrowRight,
  Calculator,
  Check,
  ChevronDown,
  Database,
  Filter,
  Lock,
  Play,
  ShieldCheck,
  Sparkles,
  Users,
  X,
  Zap,
} from "lucide-react";
import { cn } from "cn";
import { api } from "@/lib/api";
import { formatBytes, formatNumber, formatPercent } from "@/lib/format";
import type {
  HealthResponse,
  RealtimeFunnelResponse,
  SegmentPreviewResult,
  WarehouseStatusResponse,
} from "@/lib/types";
import { BrandMark } from "@/components/console-shell";
import { BookDemoDialog } from "@/components/book-demo-dialog";
import {
  AnimatedNumber,
  LiveAreaChart,
  LiveBarTrack,
  LivePulseDot,
  type TelemetryPoint,
} from "@/components/live-telemetry";
import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

type TourTab = "audience" | "streaming" | "warehouse" | "governance";

const FAQ_ITEMS = [
  {
    q: "How is PulseStack different from legacy CDPs?",
    a: "You pay per event instead of punitive MTU tiers, keeping hot OLTP in Postgres, streaming in Pinot, and cold history in Parquet or Snowflake.",
  },
  {
    q: "Does this replace our existing PostgreSQL or Snowflake database?",
    a: "No. Postgres stores active profiles and consent while Parquet/Snowflake compresses history ~14.7x and syncs scores back.",
  },
  {
    q: "How fast does opt-out suppression take effect?",
    a: "Immediately in the same ACID transaction across active campaign audiences, Kafka, and Pinot.",
  },
  {
    q: "Can we test the platform before speaking with sales?",
    a: "Yes. Open the live console to query segments, run streaming bursts, and inspect RFM cohorts immediately.",
  },
];

const INTEGRATIONS = [
  { name: "PostgreSQL 16", role: "Hot OLTP" },
  { name: "PgBouncer", role: "Conn Pool" },
  { name: "Redis 7", role: "Segment Cache" },
  { name: "Redpanda / Kafka", role: "Event Bus" },
  { name: "Apache Pinot", role: "Live OLAP" },
  { name: "DuckDB + Parquet", role: "ZSTD Archive" },
  { name: "Snowflake", role: "Cloud Compute" },
  { name: "REST & CSV Export", role: "Activation" },
];

export default function CommercialLandingPage() {
  const reduceMotion = useReducedMotion();
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [warehouse, setWarehouse] = useState<WarehouseStatusResponse | null>(null);
  const [funnel, setFunnel] = useState<RealtimeFunnelResponse | null>(null);
  const [probeSeries, setProbeSeries] = useState<TelemetryPoint[]>([]);

  // Interactive Homepage Product Preview
  const [tourTab, setTourTab] = useState<TourTab>("audience");
  const [demoCity, setDemoCity] = useState<string>("bengaluru");
  const [livePreview, setLivePreview] = useState<SegmentPreviewResult | null>(null);
  const [previewBusy, setPreviewBusy] = useState<boolean>(false);

  // ROI Calculator State
  const [monthlyEventsM, setMonthlyEventsM] = useState<number>(100); // Millions/month
  const [profilesK, setProfilesK] = useState<number>(250); // Thousands

  // Pricing Billing Cycle
  const [annualBilling, setAnnualBilling] = useState<boolean>(true);

  // Lead Capture Modal State
  const [demoOpen, setDemoOpen] = useState<boolean>(false);
  const [demoPlan, setDemoPlan] = useState<string | undefined>(undefined);

  // FAQ Accordion
  const [openFaq, setOpenFaq] = useState<number | null>(0);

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
        const [w, f, seg] = await Promise.allSettled([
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
        ]);
        if (!active) return;
        if (w.status === "fulfilled") setWarehouse(w.value);
        if (f.status === "fulfilled" && f.value) setFunnel(f.value);
        if (seg.status === "fulfilled") setLivePreview(seg.value);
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
    } catch {
      // ignore if offline
    } finally {
      setPreviewBusy(false);
    }
  };

  const openDemoModal = (plan?: string) => {
    setDemoPlan(plan);
    setDemoOpen(true);
  };

  // Modeled ROI Math grounded in measured repository bytes/row (354.21 B PG vs 16.05 B Parquet)
  const annualEvents = monthlyEventsM * 1_000_000 * 12;
  const monolithGb = Math.round((annualEvents * 354.21) / 1024 ** 3);
  const hybridParquetGb = Math.max(1, Math.round((annualEvents * 16.05) / 1024 ** 3));
  const legacyMtuMonthly = Math.round(650 + profilesK * 8.5 + monthlyEventsM * 14);
  const pulsestackMonthly = Math.round(390 + monthlyEventsM * 3.8);
  const monthlySavings = Math.max(0, legacyMtuMonthly - pulsestackMonthly);

  const dbOnline = health?.subsystems?.database?.status === "connected";

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-950 dark:bg-zinc-950 dark:text-zinc-50 transition-colors">
      {/* Sticky Commercial Header */}
      <header className="sticky top-0 z-40 border-b border-zinc-200 dark:border-white/10 bg-white/85 dark:bg-zinc-950/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 md:px-6">
          <Link
            href="/"
            className="flex items-center gap-2.5 rounded-md focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-400/50"
          >
            <BrandMark />
            <span className="text-base font-semibold tracking-tight">PulseStack CDP</span>
          </Link>

          <nav className="hidden items-center gap-7 text-sm font-medium text-zinc-600 dark:text-zinc-400 lg:flex">
            <a href="#interactive-tour" className="hover:text-zinc-950 dark:hover:text-zinc-50 transition-colors">
              Product Tour
            </a>
            <a href="#roi" className="hover:text-zinc-950 dark:hover:text-zinc-50 transition-colors">
              ROI Calculator
            </a>
            <a href="#comparison" className="hover:text-zinc-950 dark:hover:text-zinc-50 transition-colors">
              Why PulseStack
            </a>
            <a href="#pricing" className="hover:text-zinc-950 dark:hover:text-zinc-50 transition-colors">
              Pricing
            </a>
            <a href="#faq" className="hover:text-zinc-950 dark:hover:text-zinc-50 transition-colors">
              FAQ
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            <ThemeToggle />
            <Button
              nativeButton={false}
              variant="ghost"
              render={<Link href="/login" />}
              className="hidden sm:inline-flex text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              Sign In
            </Button>
            <Button
              variant="outline"
              onClick={() => openDemoModal()}
              className="hidden md:inline-flex border-zinc-200 bg-white text-zinc-900 hover:bg-zinc-100 dark:border-white/15 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
            >
              Book a Demo
            </Button>
            <Button
              nativeButton={false}
              render={<Link href="/signup" />}
              variant="outline"
              className="hidden sm:inline-flex border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-100 dark:border-white/15 dark:bg-white/[0.04] dark:text-zinc-200 dark:hover:bg-white/[0.08]"
            >
              Start Free
            </Button>
            <Button
              nativeButton={false}
              render={<Link href="/console" />}
              className="gap-1.5 bg-zinc-950 text-zinc-50 hover:bg-zinc-800 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
            >
              <span>Open Console</span>
              <ArrowRight className="size-4" />
            </Button>
          </div>
        </div>
      </header>

      <main>
        {/* 1. Conversion Hero */}
        <section className="border-b border-zinc-200 dark:border-white/10">
          <div className="mx-auto max-w-7xl px-4 py-16 md:px-6 md:py-24">
            <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-12">
              <div className="space-y-6 lg:col-span-7">
                <div className="inline-flex items-center gap-2 rounded-full border border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-900/70 px-3 py-1 text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  <LivePulseDot state={dbOnline ? "healthy" : "degraded"} />
                  <span>Composable CDP · Event-Based Pricing</span>
                </div>

                <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl lg:text-6xl leading-[1.06]">
                  Turn live behavior into{" "}
                  <span className="text-teal-700 dark:text-teal-200/80">converting audiences</span>.
                </h1>

                <p className="max-w-xl text-base text-zinc-600 dark:text-zinc-400 sm:text-lg leading-relaxed">
                  Sub-5ms segments, real-time Pinot funnels, and DuckDB or Snowflake propensity
                  scoring—without MTU taxes.
                </p>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <Button
                    size="lg"
                    onClick={() => openDemoModal("Enterprise Architecture Demo")}
                    className="gap-2 bg-zinc-950 text-zinc-50 hover:bg-zinc-800 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
                  >
                    <span>Book a Live Demo</span>
                    <ArrowRight className="size-4" />
                  </Button>
                  <Button
                    nativeButton={false}
                    size="lg"
                    variant="outline"
                    render={<Link href="/console" />}
                    className="gap-2 border-zinc-300 bg-white text-zinc-900 hover:bg-zinc-100 dark:border-white/15 dark:bg-zinc-900/60 dark:text-zinc-100 dark:hover:bg-zinc-800"
                  >
                    <Play className="size-4 text-teal-700 dark:text-zinc-300" />
                    <span>Open Sandbox</span>
                  </Button>
                </div>

                <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-2 text-xs text-zinc-600 dark:text-zinc-400">
                  <span className="flex items-center gap-1.5">
                    <Check className="size-3.5 text-emerald-600 dark:text-emerald-400/80" /> Instant sandbox
                  </span>
                  <span className="flex items-center gap-1.5">
                    <Check className="size-3.5 text-emerald-600 dark:text-emerald-400/80" /> Atomic GDPR opt-out
                  </span>
                  <span className="flex items-center gap-1.5">
                    <Check className="size-3.5 text-emerald-600 dark:text-emerald-400/80" /> Snowflake or Docker
                  </span>
                </div>
              </div>

              {/* Right Hero Architecture Card */}
              <div className="lg:col-span-5">
                <Card className="border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-900/60 shadow-sm dark:shadow-none">
                  <CardHeader className="border-b border-zinc-200 dark:border-white/10 pb-3">
                    <div className="flex items-center justify-between">
                      <CardTitle className="text-sm font-semibold tracking-tight">
                        Cluster Telemetry
                      </CardTitle>
                      <Badge
                        variant="outline"
                        className="gap-1.5 border-emerald-500/25 bg-emerald-500/[0.08] text-[11px] font-mono text-emerald-700 dark:border-emerald-500/20 dark:text-emerald-300/80"
                      >
                        <LivePulseDot state={dbOnline ? "healthy" : "degraded"} />
                        <span>{dbOnline ? "ONLINE" : "READY"}</span>
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4 pt-5">
                    <div className="grid grid-cols-2 gap-3.5">
                      <div className="rounded-lg border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-950/70 p-3.5">
                        <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                          Archived Events
                        </div>
                        <div className="mt-1 font-mono text-2xl font-semibold tabular-nums">
                          <AnimatedNumber value={warehouse?.total_archived_rows ?? 11000000} />
                        </div>
                        <div className="mt-0.5 text-[11px] text-zinc-500">ZSTD Parquet</div>
                      </div>

                      <div className="rounded-lg border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-950/70 p-3.5">
                        <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                          Scored Profiles
                        </div>
                        <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                          <AnimatedNumber value={warehouse?.last_customers_scored ?? 100000} />
                        </div>
                        <div className="mt-0.5 text-[11px] text-zinc-500">Buy &amp; churn ML</div>
                      </div>

                      <div className="rounded-lg border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-950/70 p-3.5">
                        <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                          Storage Efficiency
                        </div>
                        <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-300/80">
                          <AnimatedNumber
                            value={warehouse?.compression_multiplier ?? 14.74}
                            decimals={2}
                            suffix="x"
                          />
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-zinc-500 tabular-nums">
                          {warehouse ? formatBytes(warehouse.parquet_bytes) : "168.39 MiB"}
                        </div>
                      </div>

                      <div className="rounded-lg border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-950/70 p-3.5">
                        <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                          Indexed Speedup
                        </div>
                        <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                          <AnimatedNumber value={41.81} decimals={2} suffix="x" />
                        </div>
                        <div className="mt-0.5 text-[11px] text-zinc-500">3.67 ms p50 SQL</div>
                      </div>
                    </div>

                    <div className="rounded-lg border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-950/70 p-3.5">
                      <div className="mb-1 flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                        <span>Live API Health Probe</span>
                        <span className="font-mono text-[10px] text-zinc-400">6s pulse</span>
                      </div>
                      <LiveAreaChart
                        data={probeSeries}
                        height={80}
                        unit="ms"
                        accent="teal"
                        emptyText="Measuring live cluster RTT..."
                      />
                    </div>
                  </CardContent>
                </Card>
              </div>
            </div>
          </div>
        </section>

        {/* 2. Enterprise Ecosystem Strip */}
        <section className="border-b border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-900/30 py-8">
          <div className="mx-auto max-w-7xl px-4 md:px-6">
            <div className="text-center text-xs font-medium uppercase tracking-wider text-zinc-500 mb-5">
              Compatible Stack
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
              {INTEGRATIONS.map((item) => (
                <div
                  key={item.name}
                  className="rounded-lg border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-950/60 px-3 py-2.5 text-center"
                >
                  <div className="text-xs font-semibold tracking-tight">{item.name}</div>
                  <div className="mt-0.5 text-[10px] text-zinc-500 truncate">{item.role}</div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 3. Interactive Live Product Tour */}
        <section id="interactive-tour" className="border-b border-zinc-200 dark:border-white/10 py-20">
          <div className="mx-auto max-w-7xl px-4 md:px-6 space-y-10">
            <div className="max-w-xl">
              <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">
                Test the engine live.
              </h2>
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* Tour Selector Buttons */}
              <div className="space-y-2 lg:col-span-4">
                {[
                  {
                    id: "audience" as TourTab,
                    title: "1. Audience Studio",
                    desc: "Sub-5ms intent segments",
                    icon: Filter,
                  },
                  {
                    id: "streaming" as TourTab,
                    title: "2. Real-Time Funnels",
                    desc: "Live Pinot Theta Sketches",
                    icon: Activity,
                  },
                  {
                    id: "warehouse" as TourTab,
                    title: "3. ML Scoring",
                    desc: "DuckDB / Snowflake sync",
                    icon: Database,
                  },
                  {
                    id: "governance" as TourTab,
                    title: "4. Opt-Out Suppression",
                    desc: "Instant campaign cascade",
                    icon: ShieldCheck,
                  },
                ].map((tab) => {
                  const Icon = tab.icon;
                  const active = tourTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setTourTab(tab.id)}
                      className={cn(
                        "w-full rounded-xl border p-4 text-left transition-colors",
                        active
                          ? "border-zinc-400 bg-white shadow-xs dark:border-white/25 dark:bg-zinc-900 dark:shadow-none"
                          : "border-zinc-200 dark:border-white/10 bg-zinc-100/60 dark:bg-zinc-950/50 hover:bg-white dark:hover:bg-zinc-900/50"
                      )}
                    >
                      <div className="flex items-center gap-2.5">
                        <Icon
                          className={cn(
                            "size-4",
                            active ? "text-zinc-900 dark:text-zinc-100" : "text-zinc-500"
                          )}
                        />
                        <span className="text-sm font-semibold">{tab.title}</span>
                      </div>
                      <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">{tab.desc}</p>
                    </button>
                  );
                })}
              </div>

              {/* Live Preview Stage */}
              <Card className="border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-900/60 shadow-sm dark:shadow-none lg:col-span-8">
                <CardContent className="p-6">
                  <AnimatePresence mode="wait">
                  {tourTab === "audience" && (
                    <motion.div
                      key="audience"
                      initial={reduceMotion ? false : { opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={reduceMotion ? undefined : { opacity: 0, y: -4 }}
                      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                      className="space-y-6"
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div>
                          <h3 className="text-lg font-semibold tracking-tight">
                            Electronics Non-Purchasers
                          </h3>
                          <p className="text-xs text-zinc-600 dark:text-zinc-400">
                            Select city to query live:
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {["bengaluru", "mumbai", "delhi"].map((c) => (
                            <Button
                              key={c}
                              size="xs"
                              variant={demoCity === c ? "default" : "outline"}
                              disabled={previewBusy}
                              onClick={() => void triggerInteractivePreview(c)}
                              className="capitalize"
                            >
                              {c}
                            </Button>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                        <div className="rounded-lg border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-950 p-4">
                          <div className="text-xs text-zinc-500">Matched Profiles</div>
                          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                            <AnimatedNumber value={livePreview ? livePreview.data.matching_count : 6295} />
                          </div>
                        </div>
                        <div className="rounded-lg border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-950 p-4">
                          <div className="text-xs text-zinc-500">Server Latency</div>
                          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums">
                            {livePreview?.queryTimeMs ?? "2.54"} ms
                          </div>
                        </div>
                        <div className="rounded-lg border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-950 p-4">
                          <div className="text-xs text-zinc-500">Cache Header</div>
                          <div className="mt-1 font-mono text-2xl font-semibold text-emerald-700 dark:text-emerald-300/80">
                            {livePreview?.cacheStatus ?? "HIT"}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-2">
                        <span className="text-xs text-zinc-500">
                          Rule: <code className="font-mono">VIEW/CART 30d · NOT PURCHASE 14d · Opt-in</code>
                        </span>
                        <Button
                          nativeButton={false}
                          size="sm"
                          render={<Link href="/console" />}
                          className="gap-1.5"
                        >
                          <span>Customize Rules in Studio</span>
                          <ArrowRight className="size-3.5" />
                        </Button>
                      </div>
                    </motion.div>
                  )}

                  {tourTab === "streaming" && (
                    <motion.div
                      key="streaming"
                      initial={reduceMotion ? false : { opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={reduceMotion ? undefined : { opacity: 0, y: -4 }}
                      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                      className="space-y-6"
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <h3 className="text-lg font-semibold tracking-tight">
                            Live Pinot Conversion Funnel
                          </h3>
                          <p className="text-xs text-zinc-600 dark:text-zinc-400">
                            Electronics · Last 24h stream
                          </p>
                        </div>
                        <Badge variant="outline" className="font-mono text-xs">
                          {funnel?.pinot_time_used_ms ?? 29} ms Pinot query
                        </Badge>
                      </div>

                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                        <div className="rounded-lg border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-950 p-4 space-y-2">
                          <div className="text-xs text-zinc-500">Product Views</div>
                          <div className="font-mono text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                            <AnimatedNumber value={funnel?.counts?.VIEW_PRODUCT ?? 1090} />
                          </div>
                          <LiveBarTrack ratio={1} barClassName="bg-slate-600 dark:bg-slate-400/70" heightClass="h-1.5" />
                        </div>
                        <div className="rounded-lg border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-950 p-4 space-y-2">
                          <div className="text-xs text-zinc-500">Cart Additions</div>
                          <div className="font-mono text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                            <AnimatedNumber value={funnel?.counts?.ADD_TO_CART ?? 512} />
                          </div>
                          <LiveBarTrack
                            ratio={(funnel?.counts?.ADD_TO_CART ?? 512) / Math.max(1, funnel?.counts?.VIEW_PRODUCT ?? 1090)}
                            barClassName="bg-teal-600 dark:bg-teal-400/65"
                            heightClass="h-1.5"
                            delay={0.05}
                          />
                          <div className="text-[11px] text-zinc-500">
                            {formatPercent(funnel?.conversion_rates?.view_to_cart ?? 0.47)} rate
                          </div>
                        </div>
                        <div className="rounded-lg border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-950 p-4 space-y-2">
                          <div className="text-xs text-zinc-500">Purchases</div>
                          <div className="font-mono text-2xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-300/80">
                            <AnimatedNumber value={funnel?.counts?.PURCHASE ?? 250} />
                          </div>
                          <LiveBarTrack
                            ratio={(funnel?.counts?.PURCHASE ?? 250) / Math.max(1, funnel?.counts?.VIEW_PRODUCT ?? 1090)}
                            barClassName="bg-emerald-600 dark:bg-emerald-400/65"
                            heightClass="h-1.5"
                            delay={0.1}
                          />
                          <div className="text-[11px] text-zinc-500">
                            {formatPercent(funnel?.conversion_rates?.view_to_purchase ?? 0.229)} overall
                          </div>
                        </div>
                      </div>

                      <div className="flex justify-end">
                        <Button
                          nativeButton={false}
                          size="sm"
                          render={<Link href="/console/realtime" />}
                          className="gap-1.5"
                        >
                          <span>Simulate 100-Event Stream Burst</span>
                          <ArrowRight className="size-3.5" />
                        </Button>
                      </div>
                    </motion.div>
                  )}

                  {tourTab === "warehouse" && (
                    <motion.div
                      key="warehouse"
                      initial={reduceMotion ? false : { opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={reduceMotion ? undefined : { opacity: 0, y: -4 }}
                      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                      className="space-y-5"
                    >
                      <div>
                        <h3 className="text-lg font-semibold tracking-tight">
                          ZSTD Parquet &amp; Snowflake Reverse-ETL
                        </h3>
                        <p className="text-xs text-zinc-600 dark:text-zinc-400">
                          Columnar cold storage with churn &amp; buy-propensity sync.
                        </p>
                      </div>
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                        <div className="rounded-lg border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-950 p-4">
                          <div className="text-xs text-zinc-500">Warehouse Volume</div>
                          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums">
                            <AnimatedNumber value={warehouse?.total_archived_rows ?? 11000000} />
                          </div>
                        </div>
                        <div className="rounded-lg border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-950 p-4">
                          <div className="text-xs text-zinc-500">ZSTD Compression</div>
                          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-300/80">
                            <AnimatedNumber value={warehouse?.compression_multiplier ?? 14.74} decimals={2} suffix="x" />
                          </div>
                        </div>
                        <div className="rounded-lg border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-950 p-4">
                          <div className="text-xs text-zinc-500">Daily Partitions</div>
                          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums">
                            <AnimatedNumber value={warehouse?.partition_count ?? 487} />
                          </div>
                        </div>
                      </div>
                      <div className="flex justify-end">
                        <Button
                          nativeButton={false}
                          size="sm"
                          render={<Link href="/console/warehouse" />}
                          className="gap-1.5"
                        >
                          <span>Inspect Cohort Chart &amp; RFM</span>
                          <ArrowRight className="size-3.5" />
                        </Button>
                      </div>
                    </motion.div>
                  )}

                  {tourTab === "governance" && (
                    <motion.div
                      key="governance"
                      initial={reduceMotion ? false : { opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={reduceMotion ? undefined : { opacity: 0, y: -4 }}
                      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                      className="space-y-5"
                    >
                      <div>
                        <h3 className="text-lg font-semibold tracking-tight">
                          Atomic Opt-Out &amp; Transactional Outbox
                        </h3>
                        <p className="text-xs text-zinc-600 dark:text-zinc-400">
                          Single-transaction campaign suppression with stream sync.
                        </p>
                      </div>
                      <div className="rounded-lg border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-950 p-4 font-mono text-xs space-y-1.5 text-zinc-700 dark:text-zinc-300">
                        <div>1. PATCH /api/v1/customers/:id -&gt; consent_email = false</div>
                        <div>2. UPDATE campaign_audience SET status = &apos;suppressed&apos; WHERE qualified</div>
                        <div>3. INSERT INTO outbox_events (topic = &apos;cdp.customers.updates&apos;)</div>
                        <div className="text-emerald-700 dark:text-emerald-300/80">
                          4. COMMIT -&gt; Zero dual-write drift across Postgres &amp; Pinot
                        </div>
                      </div>
                      <div className="flex justify-end">
                        <Button
                          nativeButton={false}
                          size="sm"
                          render={<Link href="/console/customers" />}
                          className="gap-1.5"
                        >
                          <span>Test Consent Directory Live</span>
                          <ArrowRight className="size-3.5" />
                        </Button>
                      </div>
                    </motion.div>
                  )}
                  </AnimatePresence>
                </CardContent>
              </Card>
            </div>
          </div>
        </section>

        {/* 4. Interactive Cost & Storage ROI Calculator */}
        <section id="roi" className="border-b border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-900/20 py-20">
          <div className="mx-auto max-w-7xl px-4 md:px-6 space-y-10">
            <div className="max-w-2xl">
              <div className="inline-flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-2">
                <Calculator className="size-3.5" />
                <span>TCO Estimator</span>
              </div>
              <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">
                Estimate your savings.
              </h2>
              <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
                Modeled from <code className="font-mono">354 B/row</code> Postgres vs <code className="font-mono">16.1 B/row</code> Parquet.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <Card className="border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-950 shadow-none lg:col-span-5">
                <CardContent className="space-y-6 p-6">
                  <div className="space-y-2.5">
                    <div className="flex justify-between text-sm">
                      <label htmlFor="roi-events" className="font-medium">
                        Monthly Events
                      </label>
                      <span className="font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                        {monthlyEventsM}M / mo
                      </span>
                    </div>
                    <input
                      id="roi-events"
                      type="range"
                      min={10}
                      max={500}
                      step={10}
                      value={monthlyEventsM}
                      onChange={(e) => setMonthlyEventsM(Number(e.target.value))}
                      className="w-full accent-zinc-900 dark:accent-zinc-300 cursor-pointer"
                    />
                  </div>

                  <div className="space-y-2.5">
                    <div className="flex justify-between text-sm">
                      <label htmlFor="roi-profiles" className="font-medium">
                        Tracked Customer Profiles
                      </label>
                      <span className="font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                        {formatNumber(profilesK * 1000)}
                      </span>
                    </div>
                    <input
                      id="roi-profiles"
                      type="range"
                      min={50}
                      max={2000}
                      step={50}
                      value={profilesK}
                      onChange={(e) => setProfilesK(Number(e.target.value))}
                      className="w-full accent-zinc-900 dark:accent-zinc-300 cursor-pointer"
                    />
                  </div>

                  <Button
                    onClick={() =>
                      openDemoModal(`Custom ROI (${monthlyEventsM}M events / mo)`)
                    }
                    className="w-full gap-2 bg-zinc-950 text-zinc-50 hover:bg-zinc-800 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
                  >
                    <span>Request Custom Proposal</span>
                    <ArrowRight className="size-4" />
                  </Button>
                </CardContent>
              </Card>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 lg:col-span-7">
                <Card className="border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-900/60 shadow-none">
                  <CardHeader className="pb-2">
                    <CardDescription className="text-xs uppercase tracking-wider">
                      Est. Monthly Savings
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="font-mono text-3xl font-semibold tracking-tight tabular-nums text-emerald-700 dark:text-emerald-300/80">
                      ${formatNumber(monthlySavings)}
                    </div>
                    <p className="mt-1 text-xs text-zinc-500">
                      vs ~${formatNumber(legacyMtuMonthly)}/mo MTU CDP
                    </p>
                  </CardContent>
                </Card>

                <Card className="border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-900/60 shadow-none">
                  <CardHeader className="pb-2">
                    <CardDescription className="text-xs uppercase tracking-wider">
                      Annual Archive Size
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="font-mono text-3xl font-semibold tracking-tight tabular-nums text-zinc-900 dark:text-zinc-100">
                      {formatNumber(hybridParquetGb)} GiB
                    </div>
                    <p className="mt-1 text-xs text-zinc-500">
                      vs ~{formatNumber(monolithGb)} GiB Postgres
                    </p>
                  </CardContent>
                </Card>

                <Card className="border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-900/60 shadow-none">
                  <CardHeader className="pb-2">
                    <CardDescription className="text-xs uppercase tracking-wider">
                      Annual Savings
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="font-mono text-3xl font-semibold tracking-tight tabular-nums">
                      ${formatNumber(monthlySavings * 12)}
                    </div>
                    <p className="mt-1 text-xs text-zinc-500">
                      Zero warehouse lock-in
                    </p>
                  </CardContent>
                </Card>
              </div>
            </div>
          </div>
        </section>

        {/* 5. Comparison Matrix & Persona Value */}
        <section id="comparison" className="border-b border-zinc-200 dark:border-white/10 py-20">
          <div className="mx-auto max-w-7xl px-4 md:px-6 space-y-12">
            <div className="max-w-xl">
              <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">
                Why PulseStack
              </h2>
            </div>

            <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-900/40">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-zinc-200 dark:border-white/10 text-xs uppercase tracking-wider text-zinc-500">
                    <th className="p-4">Capability</th>
                    <th className="p-4">Legacy CDP</th>
                    <th className="p-4">Postgres Only</th>
                    <th className="p-4 text-zinc-950 dark:text-zinc-100">PulseStack</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200 dark:divide-white/10">
                  {[
                    ["Pricing", "MTU tiers", "Oversized RDS", "Event-based"],
                    ["Live Reach", "Batch rollups", "Slow DISTINCT locks", "Pinot Theta Sketch"],
                    ["Opt-Out", "Async webhooks", "Manual scripts", "Atomic suppression"],
                    ["4B Event Store", "Vendor lock-in", "1.29+ TiB", "~59.8 GiB Parquet"],
                  ].map(([cap, leg, mono, ps]) => (
                    <tr key={cap}>
                      <td className="p-4 font-medium">{cap}</td>
                      <td className="p-4 text-zinc-600 dark:text-zinc-400">
                        <span className="inline-flex items-center gap-1.5">
                          <X className="size-3.5 text-rose-500 shrink-0" /> {leg}
                        </span>
                      </td>
                      <td className="p-4 text-zinc-600 dark:text-zinc-400">
                        <span className="inline-flex items-center gap-1.5">
                          <X className="size-3.5 text-amber-500 shrink-0" /> {mono}
                        </span>
                      </td>
                      <td className="p-4 font-medium text-zinc-950 dark:text-zinc-50">
                        <span className="inline-flex items-center gap-1.5">
                          <Check className="size-3.5 text-emerald-500 shrink-0" /> {ps}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Persona Cards */}
            <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
              {[
                {
                  icon: Users,
                  title: "Growth Teams",
                  points: [
                    "No-code segmentation",
                    "Live conversion funnels",
                    "ML propensity & CSV export",
                  ],
                },
                {
                  icon: Zap,
                  title: "Data Engineers",
                  points: [
                    "Outbox Relay + DLQ",
                    "Snowflake or Parquet",
                    "Cursor-paginated APIs",
                  ],
                },
                {
                  icon: Lock,
                  title: "Compliance",
                  points: [
                    "Atomic opt-out cascade",
                    "Idempotent event keys",
                    "Self-hostable VPC deploy",
                  ],
                },
              ].map((persona) => {
                const Icon = persona.icon;
                return (
                  <Card
                    key={persona.title}
                    className="border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-900/50 shadow-none"
                  >
                    <CardHeader>
                      <Icon className="size-5 text-zinc-700 dark:text-zinc-300 mb-1" />
                      <CardTitle className="text-base tracking-tight">{persona.title}</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-2 text-xs text-zinc-600 dark:text-zinc-400">
                      {persona.points.map((pt) => (
                        <div key={pt} className="flex items-start gap-2">
                          <Check className="size-3.5 text-emerald-500 mt-0.5 shrink-0" />
                          <span>{pt}</span>
                        </div>
                      ))}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </div>
        </section>

        {/* 6. Transparent Pricing */}
        <section id="pricing" className="border-b border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-900/20 py-20">
          <div className="mx-auto max-w-7xl px-4 md:px-6 space-y-10">
            <div className="flex flex-col items-center text-center space-y-4">
              <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">
                Event-Based Pricing
              </h2>
              <p className="max-w-md text-sm text-zinc-600 dark:text-zinc-400">
                Self-host free or deploy managed cloud.
              </p>

              <div className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 dark:border-white/10 bg-zinc-100 dark:bg-zinc-900 p-1 text-xs">
                <button
                  type="button"
                  onClick={() => setAnnualBilling(false)}
                  className={cn(
                    "rounded-md px-3 py-1.5 font-medium transition-colors",
                    !annualBilling
                      ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs"
                      : "text-zinc-600 dark:text-zinc-400"
                  )}
                >
                  Monthly
                </button>
                <button
                  type="button"
                  onClick={() => setAnnualBilling(true)}
                  className={cn(
                    "rounded-md px-3 py-1.5 font-medium transition-colors",
                    annualBilling
                      ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs"
                      : "text-zinc-600 dark:text-zinc-400"
                  )}
                >
                  Annual <span className="text-emerald-600 dark:text-emerald-400">(-20%)</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
              <Card className="border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-950 shadow-none">
                <CardHeader>
                  <CardTitle className="text-lg">Developer Sandbox</CardTitle>
                  <CardDescription>Open self-hosted stack &amp; DuckDB Parquet</CardDescription>
                  <div className="pt-3 font-mono text-3xl font-semibold tabular-nums">
                    $0 <span className="text-sm font-normal text-zinc-500">/ forever</span>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <ul className="space-y-2 text-sm text-zinc-600 dark:text-zinc-300">
                    <li className="flex gap-2">
                      <Check className="size-4 text-emerald-500 shrink-0" /> Up to 10M+ Parquet events
                    </li>
                    <li className="flex gap-2">
                      <Check className="size-4 text-emerald-500 shrink-0" /> Full Redpanda + Pinot OLAP
                    </li>
                    <li className="flex gap-2">
                      <Check className="size-4 text-emerald-500 shrink-0" /> Cursor APIs &amp; CSV exports
                    </li>
                  </ul>
                  <Button
                    nativeButton={false}
                    render={<Link href="/signup" />}
                    variant="outline"
                    className="w-full border-zinc-200 dark:border-white/10"
                  >
                    Create Free Workspace
                  </Button>
                </CardContent>
              </Card>

              <Card className="border-zinc-300 bg-white shadow-md dark:border-white/25 dark:bg-zinc-900/80 dark:shadow-none">
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-lg">Growth Cloud</CardTitle>
                    <Badge className="border border-zinc-300 bg-zinc-100 text-zinc-800 dark:border-white/15 dark:bg-white/[0.06] dark:text-zinc-200">
                      Most Popular
                    </Badge>
                  </div>
                  <CardDescription>Managed PgBouncer, Redis 7 &amp; Pinot nodes</CardDescription>
                  <div className="pt-3 font-mono text-3xl font-semibold tabular-nums">
                    ${annualBilling ? "390" : "490"}{" "}
                    <span className="text-sm font-normal text-zinc-500">/ month</span>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <ul className="space-y-2 text-sm text-zinc-700 dark:text-zinc-200">
                    <li className="flex gap-2">
                      <Check className="size-4 text-emerald-600 dark:text-emerald-400/80 shrink-0" /> 100M monthly events included
                    </li>
                    <li className="flex gap-2">
                      <Check className="size-4 text-emerald-600 dark:text-emerald-400/80 shrink-0" /> Hourly Reverse-ETL ML scoring
                    </li>
                    <li className="flex gap-2">
                      <Check className="size-4 text-emerald-600 dark:text-emerald-400/80 shrink-0" /> GDPR opt-out cascade &amp; DLQ alerts
                    </li>
                  </ul>
                  <Button
                    onClick={() => openDemoModal("Growth Cloud")}
                    className="w-full bg-zinc-950 text-zinc-50 hover:bg-zinc-800 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
                  >
                    Start 14-Day Growth Trial
                  </Button>
                </CardContent>
              </Card>

              <Card className="border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-950 shadow-none">
                <CardHeader>
                  <CardTitle className="text-lg">Enterprise BYOC</CardTitle>
                  <CardDescription>Dedicated Snowflake + Multi-Region Kafka</CardDescription>
                  <div className="pt-3 font-mono text-3xl font-semibold tabular-nums">
                    Custom <span className="text-sm font-normal text-zinc-500">/ annual</span>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <ul className="space-y-2 text-sm text-zinc-600 dark:text-zinc-300">
                    <li className="flex gap-2">
                      <Check className="size-4 text-zinc-500 dark:text-zinc-400 shrink-0" /> 4B+ event horizon on S3 / Snowflake
                    </li>
                    <li className="flex gap-2">
                      <Check className="size-4 text-zinc-500 dark:text-zinc-400 shrink-0" /> VPC peering, SAML SSO &amp; RBAC
                    </li>
                    <li className="flex gap-2">
                      <Check className="size-4 text-zinc-500 dark:text-zinc-400 shrink-0" /> 99.99% ingestion &amp; outbox SLA
                    </li>
                  </ul>
                  <Button
                    variant="outline"
                    onClick={() => openDemoModal("Enterprise BYOC")}
                    className="w-full border-zinc-200 dark:border-white/10"
                  >
                    Talk to Solutions Architect
                  </Button>
                </CardContent>
              </Card>
            </div>
          </div>
        </section>

        {/* 7. FAQ + Final Conversion Banner */}
        <section id="faq" className="py-20">
          <div className="mx-auto max-w-4xl px-4 md:px-6 space-y-12">
            <div className="text-center">
              <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
                Frequently Asked Questions
              </h2>
            </div>

            <div className="space-y-3">
              {FAQ_ITEMS.map((item, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <div
                    key={item.q}
                    className="rounded-xl border border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-900/40"
                  >
                    <button
                      type="button"
                      onClick={() => setOpenFaq(isOpen ? null : idx)}
                      className="flex w-full items-center justify-between gap-4 p-4 text-left text-sm font-medium"
                    >
                      <span>{item.q}</span>
                      <ChevronDown
                        className={cn(
                          "size-4 text-zinc-500 transition-transform",
                          isOpen && "rotate-180"
                        )}
                      />
                    </button>
                    {isOpen && (
                      <div className="border-t border-zinc-200 dark:border-white/10 px-4 py-3 text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                        {item.a}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Final CTA Banner */}
            <div className="rounded-2xl border border-zinc-200 dark:border-white/10 bg-zinc-950 text-zinc-50 dark:bg-zinc-900 p-8 md:p-10 text-center space-y-5">
              <Sparkles className="size-6 text-zinc-300 mx-auto" />
              <h3 className="text-2xl font-semibold tracking-tight sm:text-3xl">
                Ready to ship faster audiences?
              </h3>
              <p className="max-w-md mx-auto text-sm text-zinc-400">
                Book a walkthrough or test the live sandbox now.
              </p>
              <div className="flex flex-wrap justify-center gap-3">
                <Button
                  size="lg"
                  onClick={() => openDemoModal("Bottom CTA Demo")}
                  className="bg-zinc-50 text-zinc-950 hover:bg-zinc-200"
                >
                  Book Live Demo
                </Button>
                <Button
                  nativeButton={false}
                  size="lg"
                  variant="outline"
                  render={<Link href="/console" />}
                  className="border-white/20 bg-transparent text-zinc-50 hover:bg-white/10"
                >
                  Open Live Sandbox
                </Button>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-zinc-200 dark:border-white/10 py-8 text-xs text-zinc-500">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 px-4 sm:flex-row md:px-6">
          <div className="flex items-center gap-2">
            <BrandMark className="size-5" />
            <span>PulseStack CDP · Composable Real-Time Audience Engine</span>
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <Link href="/console" className="hover:text-zinc-950 dark:hover:text-zinc-200">
              Audience Builder
            </Link>
            <Link href="/console/integrations" className="hover:text-zinc-950 dark:hover:text-zinc-200">
              Integrations &amp; SDK
            </Link>
            <Link href="/login" className="hover:text-zinc-950 dark:hover:text-zinc-200">
              Sign In
            </Link>
            <Link href="/signup" className="hover:text-zinc-950 dark:hover:text-zinc-200">
              Start Free
            </Link>
            <Link href="/privacy" className="hover:text-zinc-950 dark:hover:text-zinc-200">
              Privacy Policy
            </Link>
            <Link href="/terms" className="hover:text-zinc-950 dark:hover:text-zinc-200">
              Terms
            </Link>
            <button
              type="button"
              onClick={() => openDemoModal()}
              className="hover:text-zinc-950 dark:hover:text-zinc-200"
            >
              Contact Sales
            </button>
          </div>
        </div>
      </footer>

      <BookDemoDialog open={demoOpen} onOpenChange={setDemoOpen} defaultPlan={demoPlan} />
    </div>
  );
}
