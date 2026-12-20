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
  Menu,
  Play,
  ShieldCheck,
  Sparkles,
  Users,
  X,
  Zap,
} from "lucide-react";
import { cn } from "cn";
import { api } from "@/lib/api";
import { formatNumber, formatPercent } from "@/lib/format";
import type {
  HealthResponse,
  RealtimeFunnelResponse,
  RFMAnalyticsResponse,
  SegmentPreviewResult,
  WarehouseStatusResponse,
} from "@/lib/types";
import { BrandMark } from "@/components/console-shell";
import { BookDemoDialog } from "@/components/book-demo-dialog";
import { HeroTopologyStage } from "@/components/hero-topology-stage";
import {
  AnimatedNumber,
  LiveAreaChart,
  LiveBarTrack,
  LiveColumnChart,
  LivePulseDot,
  TypewriterText,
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

const INTEGRATIONS: { name: string; role: string; tab: TourTab }[] = [
  { name: "PostgreSQL 16", role: "Hot OLTP", tab: "audience" },
  { name: "PgBouncer", role: "Conn Pool", tab: "audience" },
  { name: "Redis 7", role: "Segment Cache", tab: "audience" },
  { name: "Redpanda / Kafka", role: "Event Bus", tab: "streaming" },
  { name: "Apache Pinot", role: "Live OLAP", tab: "streaming" },
  { name: "DuckDB + Parquet", role: "ZSTD Archive", tab: "warehouse" },
  { name: "Snowflake", role: "Cloud Compute", tab: "warehouse" },
  { name: "REST & CSV Export", role: "Activation", tab: "governance" },
];

export default function CommercialLandingPage() {
  const reduceMotion = useReducedMotion();
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [warehouse, setWarehouse] = useState<WarehouseStatusResponse | null>(null);
  const [funnel, setFunnel] = useState<RealtimeFunnelResponse | null>(null);
  const [rfmSummary, setRfmSummary] = useState<RFMAnalyticsResponse | null>(null);
  const [probeSeries, setProbeSeries] = useState<TelemetryPoint[]>([]);
  const [heroChartMode, setHeroChartMode] = useState<"propensity" | "cohorts" | "latency">("propensity");
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);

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

  const sampleList = livePreview?.data?.sample_customers ?? [];
  const propensityBuckets = [
    {
      label: "High ≥0.7",
      value: sampleList.filter((c) => Number(c.buy_score ?? 0) >= 0.7).length,
      hint: "Ready to buy",
      barClass: "bg-emerald-500/80 dark:bg-emerald-400/80",
    },
    {
      label: "Warm 0.3–0.7",
      value: sampleList.filter((c) => {
        const s = Number(c.buy_score ?? 0);
        return s >= 0.3 && s < 0.7;
      }).length,
      hint: "Cart intent",
      barClass: "bg-sky-500/80 dark:bg-sky-400/80",
    },
    {
      label: "Early 0.1–0.3",
      value: sampleList.filter((c) => {
        const s = Number(c.buy_score ?? 0);
        return s >= 0.1 && s < 0.3;
      }).length,
      hint: "Browsing",
      barClass: "bg-indigo-500/80 dark:bg-indigo-400/80",
    },
    {
      label: "New <0.1",
      value: sampleList.filter((c) => Number(c.buy_score ?? 0) < 0.1).length,
      hint: "Top of funnel",
      barClass: "bg-slate-400/80 dark:bg-slate-500/75",
    },
  ];

  const cohortColumns = Object.entries(rfmSummary?.cohort_breakdown ?? {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, count], idx) => ({
      label: name === "At Risk" ? "At Risk" : name.split(" ")[0],
      value: count,
      hint: name,
      barClass:
        idx === 0
          ? "bg-emerald-500/80 dark:bg-emerald-400/80"
          : idx === 1
            ? "bg-indigo-500/80 dark:bg-indigo-400/80"
            : idx === 2
              ? "bg-sky-500/80 dark:bg-sky-400/80"
              : "bg-slate-400/80 dark:bg-slate-500/75",
    }));

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Sticky Commercial Header */}
      <header className="sticky top-0 z-40 border-b border-zinc-200 dark:border-white/[0.08] bg-white/85 dark:bg-[#090b10]/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-2 px-4 md:px-6">
          <Link
            href="/"
            className="flex items-center gap-2 rounded-md shrink-0 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-400/50"
          >
            <BrandMark />
            <span className="whitespace-nowrap text-sm sm:text-base font-semibold tracking-tight">
              PulseStack CDP
            </span>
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

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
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
              className="hidden sm:inline-flex border-indigo-500/35 bg-indigo-500/[0.08] text-indigo-700 hover:bg-indigo-500/[0.15] dark:border-indigo-400/25 dark:bg-indigo-400/[0.08] dark:text-indigo-200 dark:hover:bg-indigo-400/[0.15]"
            >
              Start Free
            </Button>
            <Button
              nativeButton={false}
              render={<Link href="/console" />}
              size="sm"
              className="gap-1.5 bg-zinc-950 text-zinc-50 hover:bg-zinc-800 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200 px-2.5 sm:px-3"
            >
              <span className="sm:hidden">Console</span>
              <span className="hidden sm:inline">Open Console</span>
              <ArrowRight className="size-3.5 sm:size-4" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              aria-label="Toggle mobile menu"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="lg:hidden border-zinc-200 bg-white text-zinc-800 dark:border-white/15 dark:bg-[#11151d] dark:text-slate-200"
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
              className="border-t border-zinc-200 dark:border-white/[0.08] bg-white/95 dark:bg-[#090b10]/95 px-4 py-4 backdrop-blur-md lg:hidden"
            >
              <div className="flex flex-col gap-3 text-sm font-medium text-zinc-700 dark:text-slate-200">
                <a href="#interactive-tour" onClick={() => setMobileMenuOpen(false)}>
                  Product Tour
                </a>
                <a href="#roi" onClick={() => setMobileMenuOpen(false)}>
                  ROI Calculator
                </a>
                <a href="#comparison" onClick={() => setMobileMenuOpen(false)}>
                  Why PulseStack
                </a>
                <a href="#pricing" onClick={() => setMobileMenuOpen(false)}>
                  Pricing
                </a>
                <a href="#faq" onClick={() => setMobileMenuOpen(false)}>
                  FAQ
                </a>
                <div className="flex flex-wrap gap-2 pt-2 border-t border-zinc-200 dark:border-white/[0.08]">
                  <Button nativeButton={false} size="sm" variant="outline" render={<Link href="/login" />}>
                    Sign In
                  </Button>
                  <Button nativeButton={false} size="sm" variant="outline" render={<Link href="/signup" />}>
                    Start Free
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      openDemoModal();
                    }}
                    className="bg-indigo-600 text-white hover:bg-indigo-500"
                  >
                    Book a Demo
                  </Button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </header>

      <main>
        {/* 1. Compact Above-the-Fold Hero Split with 3D Audience Topology */}
        <section className="relative overflow-hidden border-b border-zinc-200 dark:border-white/[0.08] bg-[radial-gradient(ellipse_at_top_left,rgba(99,102,241,0.08),transparent_55%),radial-gradient(ellipse_at_top_right,rgba(56,189,248,0.06),transparent_55%)] dark:bg-[radial-gradient(ellipse_at_top_left,rgba(129,140,248,0.13),transparent_55%),radial-gradient(ellipse_at_top_right,rgba(45,212,191,0.07),transparent_55%)]">
          <div className="mx-auto max-w-7xl px-4 py-10 md:px-6 md:py-14 lg:py-16">
            <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12 lg:gap-10">
              <div className="space-y-5 lg:col-span-6">
                <div className="inline-flex items-center gap-2 rounded-full border border-indigo-500/20 bg-white/80 dark:border-indigo-400/20 dark:bg-[#11151d]/90 px-3 py-1 text-xs font-medium text-zinc-700 dark:text-slate-200 backdrop-blur-md">
                  <LivePulseDot state={dbOnline ? "healthy" : "degraded"} />
                  <span>Composable CDP · Event-Based Pricing</span>
                </div>

                <h1 className="text-3xl font-semibold tracking-tight sm:text-5xl lg:text-[3.25rem] leading-[1.08] min-h-[2.3em] sm:min-h-[2.2em]">
                  Turn live behavior into{" "}
                  <span className="block bg-gradient-to-r from-indigo-600 via-sky-600 to-teal-600 dark:from-indigo-300 dark:via-sky-200 dark:to-emerald-300 bg-clip-text text-transparent">
                    <TypewriterText
                      phrases={[
                        "converting audiences.",
                        "sub-5ms segments.",
                        "real-time funnels.",
                        "GDPR-safe campaigns.",
                      ]}
                    />
                  </span>
                </h1>

                <p className="max-w-xl text-base text-zinc-600 dark:text-slate-400 sm:text-lg leading-relaxed">
                  Sub-5ms segments, real-time Pinot funnels, and DuckDB or Snowflake propensity
                  scoring—without MTU taxes.
                </p>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <Button
                    size="lg"
                    onClick={() => openDemoModal("Enterprise Architecture Demo")}
                    className="gap-2 bg-indigo-600 text-white hover:bg-indigo-500 dark:bg-indigo-500 dark:text-white dark:hover:bg-indigo-400"
                  >
                    <span>Book a Live Demo</span>
                    <ArrowRight className="size-4" />
                  </Button>
                  <Button
                    nativeButton={false}
                    size="lg"
                    variant="outline"
                    render={<Link href="/console" />}
                    className="gap-2 border-zinc-300 bg-white text-zinc-900 hover:bg-zinc-100 dark:border-white/15 dark:bg-[#11151d]/80 dark:text-slate-100 dark:hover:bg-[#171c26] backdrop-blur-md"
                  >
                    <Play className="size-4 text-indigo-600 dark:text-indigo-300" />
                    <span>Open Sandbox</span>
                  </Button>
                </div>

                <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-1 text-xs text-zinc-600 dark:text-slate-400">
                  <span className="flex items-center gap-1.5">
                    <Check className="size-3.5 text-emerald-600 dark:text-emerald-400" /> Instant sandbox
                  </span>
                  <span className="flex items-center gap-1.5">
                    <Check className="size-3.5 text-emerald-600 dark:text-emerald-400" /> Atomic GDPR opt-out
                  </span>
                  <span className="flex items-center gap-1.5">
                    <Check className="size-3.5 text-emerald-600 dark:text-emerald-400" /> Snowflake or Docker
                  </span>
                </div>
              </div>

              {/* Right Interactive 3D Centerpiece (with hydration-safe 2D fallback) */}
              <div className="lg:col-span-6">
                <HeroTopologyStage
                  dbOnline={dbOnline}
                  compressionMultiplier={warehouse?.compression_multiplier ?? 14.74}
                  onTierJump={(tier) =>
                    setTourTab(
                      tier === "stream"
                        ? "streaming"
                        : tier === "warehouse"
                          ? "warehouse"
                          : "audience"
                    )
                  }
                />
              </div>
            </div>
          </div>
        </section>

        {/* 1B. Live Audience Workbench Bento (Immediately Below Hero) */}
        <section className="border-b border-zinc-200 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-[#0b0e15] py-10 md:py-12">
          <div className="mx-auto max-w-7xl px-4 md:px-6">
            <motion.div
              initial={reduceMotion ? false : { opacity: 0, y: 12 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.15 }}
              transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}
              className="rounded-2xl border border-zinc-200 dark:border-white/[0.09] bg-white/90 dark:bg-[#11151d]/80 backdrop-blur-md p-5 md:p-6 shadow-sm dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05)]"
            >
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-center">
                {/* Left Bento: Controls + 4 KPIs */}
                <div className="space-y-4 lg:col-span-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold tracking-tight">
                        Live Audience Workbench
                      </span>
                      <Badge
                        variant="outline"
                        className="gap-1.5 border-emerald-500/25 bg-emerald-500/[0.08] text-[10px] font-mono text-emerald-700 dark:border-emerald-400/25 dark:text-emerald-300"
                      >
                        <LivePulseDot state={dbOnline ? "healthy" : "degraded"} />
                        <span>{dbOnline ? "LIVE" : "READY"}</span>
                      </Badge>
                    </div>

                    <div className="flex items-center gap-1 rounded-lg border border-zinc-200 dark:border-white/[0.08] bg-zinc-100/80 dark:bg-[#090b10] p-0.5">
                      {["bengaluru", "mumbai", "delhi"].map((c) => (
                        <button
                          key={c}
                          type="button"
                          disabled={previewBusy}
                          onClick={() => void triggerInteractivePreview(c)}
                          className={cn(
                            "rounded-md px-2.5 py-1 text-[11px] font-medium capitalize transition-colors cursor-pointer",
                            demoCity === c
                              ? "bg-indigo-600 text-white dark:bg-indigo-500/85 dark:text-white"
                              : "text-zinc-600 hover:text-zinc-950 dark:text-slate-400 dark:hover:text-slate-100"
                          )}
                        >
                          {c}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-xl border border-zinc-200 dark:border-white/[0.08] bg-zinc-50 dark:bg-[#090b10]/80 p-3.5">
                      <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-500 dark:text-slate-400">
                        Matched ({demoCity})
                      </div>
                      <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-indigo-600 dark:text-indigo-300">
                        <AnimatedNumber value={livePreview ? livePreview.data.matching_count : 323} />
                      </div>
                    </div>

                    <div className="rounded-xl border border-zinc-200 dark:border-white/[0.08] bg-zinc-50 dark:bg-[#090b10]/80 p-3.5">
                      <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-500 dark:text-slate-400">
                        Query Speed
                      </div>
                      <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-zinc-900 dark:text-slate-100">
                        <AnimatedNumber
                          value={
                            livePreview?.queryTimeMs
                              ? Number.parseFloat(String(livePreview.queryTimeMs))
                              : 2.54
                          }
                          decimals={1}
                          suffix="ms"
                        />
                      </div>
                    </div>

                    <div className="rounded-xl border border-zinc-200 dark:border-white/[0.08] bg-zinc-50 dark:bg-[#090b10]/80 p-3.5">
                      <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-500 dark:text-slate-400">
                        Redis Cache
                      </div>
                      <div
                        className={cn(
                          "mt-1 font-mono text-2xl font-semibold",
                          livePreview?.cacheStatus === "HIT"
                            ? "text-emerald-600 dark:text-emerald-300"
                            : "text-amber-600 dark:text-amber-300"
                        )}
                      >
                        {livePreview?.cacheStatus ?? "HIT"}
                      </div>
                    </div>

                    <div className="rounded-xl border border-zinc-200 dark:border-white/[0.08] bg-zinc-50 dark:bg-[#090b10]/80 p-3.5">
                      <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-500 dark:text-slate-400">
                        Compression
                      </div>
                      <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-sky-600 dark:text-sky-300">
                        <AnimatedNumber
                          value={warehouse?.compression_multiplier ?? 10.13}
                          decimals={2}
                          suffix="x"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Right Bento: Interactive Chart Stage */}
                <div className="rounded-xl border border-zinc-200 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-[#090b10]/80 p-4 space-y-3 lg:col-span-7">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 dark:text-slate-400">
                      {heroChartMode === "propensity"
                        ? `Propensity Tiers · ${demoCity} sample`
                        : heroChartMode === "cohorts"
                          ? "Live RFM Cohort Breakdown"
                          : "API & Cache Latency Trace"}
                    </span>
                    <div className="flex items-center gap-1 rounded-md border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#11151d] p-0.5 text-[11px]">
                      {(
                        [
                          { id: "propensity", label: "Propensity" },
                          { id: "cohorts", label: "Cohorts" },
                          { id: "latency", label: "Latency" },
                        ] as const
                      ).map((mode) => (
                        <button
                          key={mode.id}
                          type="button"
                          onClick={() => setHeroChartMode(mode.id)}
                          className={cn(
                            "rounded px-2.5 py-0.5 font-medium transition-colors cursor-pointer",
                            heroChartMode === mode.id
                              ? "bg-zinc-900 text-white dark:bg-indigo-500/25 dark:text-indigo-200"
                              : "text-zinc-500 hover:text-zinc-900 dark:text-slate-400 dark:hover:text-slate-200"
                          )}
                        >
                          {mode.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <AnimatePresence mode="wait">
                    {heroChartMode === "propensity" && (
                      <motion.div
                        key={`prop-${demoCity}-${sampleList.length}`}
                        initial={reduceMotion ? false : { opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={reduceMotion ? undefined : { opacity: 0 }}
                        transition={{ duration: 0.16 }}
                      >
                        <LiveColumnChart items={propensityBuckets} height={136} unit="users" />
                      </motion.div>
                    )}
                    {heroChartMode === "cohorts" && (
                      <motion.div
                        key="hero-cohorts"
                        initial={reduceMotion ? false : { opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={reduceMotion ? undefined : { opacity: 0 }}
                        transition={{ duration: 0.16 }}
                      >
                        <LiveColumnChart
                          items={
                            cohortColumns.length > 0
                              ? cohortColumns
                              : [
                                  { label: "Champion", value: 2595, hint: "High LTV", barClass: "bg-emerald-500/80 dark:bg-emerald-400/80" },
                                  { label: "Engaged", value: 1747, hint: "Active", barClass: "bg-indigo-500/80 dark:bg-indigo-400/80" },
                                  { label: "Recent", value: 358, hint: "Recent", barClass: "bg-sky-500/80 dark:bg-sky-400/80" },
                                  { label: "Dormant", value: 174, hint: "Winback", barClass: "bg-slate-400/80 dark:bg-slate-500/75" },
                                ]
                          }
                          height={136}
                          unit="profiles"
                        />
                      </motion.div>
                    )}
                    {heroChartMode === "latency" && (
                      <motion.div
                        key="hero-latency"
                        initial={reduceMotion ? false : { opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={reduceMotion ? undefined : { opacity: 0 }}
                        transition={{ duration: 0.16 }}
                      >
                        <LiveAreaChart
                          data={probeSeries}
                          height={136}
                          unit="ms"
                          accent="indigo"
                          emptyText="Click a city or wait 6s for live RTT trace..."
                        />
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>
            </motion.div>
          </div>
        </section>

        {/* 2. Enterprise Ecosystem Strip */}
        <section className="border-b border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#0d1017] py-7">
          <div className="mx-auto max-w-7xl px-4 md:px-6">
            <div className="text-center text-xs font-medium uppercase tracking-wider text-zinc-500 dark:text-slate-400 mb-4">
              Interactive Architecture Stack — Click any engine to inspect
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
              {INTEGRATIONS.map((item) => {
                const isSelected = tourTab === item.tab;
                return (
                  <motion.button
                    key={item.name}
                    type="button"
                    whileHover={reduceMotion ? undefined : { y: -2 }}
                    transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                    onClick={() => {
                      setTourTab(item.tab);
                      document.getElementById("interactive-tour")?.scrollIntoView({
                        behavior: "smooth",
                        block: "start",
                      });
                    }}
                    className={cn(
                      "rounded-lg border px-3 py-2.5 text-center transition-colors cursor-pointer",
                      isSelected
                        ? "border-indigo-500/40 bg-indigo-500/[0.08] dark:border-indigo-400/40 dark:bg-indigo-400/[0.09]"
                        : "border-zinc-200 bg-zinc-50 hover:border-zinc-300 dark:border-white/[0.08] dark:bg-[#11151d] dark:hover:border-white/20"
                    )}
                  >
                    <div className="text-xs font-semibold tracking-tight">{item.name}</div>
                    <div className="mt-0.5 text-[10px] text-zinc-500 truncate">{item.role}</div>
                  </motion.button>
                );
              })}
            </div>
          </div>
        </section>

        {/* 3. Interactive Live Product Tour */}
        <section id="interactive-tour" className="border-b border-zinc-200 dark:border-white/[0.08] py-16 md:py-20">
          <motion.div
            initial={reduceMotion ? false : { opacity: 0, y: 12 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.15 }}
            transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
            className="mx-auto max-w-7xl px-4 md:px-6 space-y-10"
          >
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
                        "w-full rounded-xl border p-4 text-left transition-colors cursor-pointer backdrop-blur-sm",
                        active
                          ? "border-indigo-500/40 bg-white shadow-xs dark:border-indigo-400/35 dark:bg-[#11151d]/90 dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05)]"
                          : "border-zinc-200 dark:border-white/[0.08] bg-zinc-100/60 dark:bg-[#0d1017]/60 hover:bg-white dark:hover:bg-[#11151d]/60"
                      )}
                    >
                      <div className="flex items-center gap-2.5">
                        <Icon
                          className={cn(
                            "size-4",
                            active ? "text-indigo-600 dark:text-indigo-300" : "text-zinc-500"
                          )}
                        />
                        <span className="text-sm font-semibold">{tab.title}</span>
                      </div>
                      <p className="mt-1 text-xs text-zinc-600 dark:text-slate-400">{tab.desc}</p>
                    </button>
                  );
                })}
              </div>

              {/* Live Preview Stage */}
              <Card className="border-zinc-200 dark:border-white/[0.09] bg-white/95 dark:bg-[#11151d]/80 backdrop-blur-md shadow-sm dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05)] lg:col-span-8">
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
          </motion.div>
        </section>

        {/* 4. Interactive Cost & Storage ROI Calculator */}
        <section id="roi" className="border-b border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#0d1017] py-16 md:py-20">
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
                      className="w-full accent-indigo-600 dark:accent-indigo-400 cursor-pointer"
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
                      className="w-full accent-indigo-600 dark:accent-indigo-400 cursor-pointer"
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

              <div className="space-y-4 lg:col-span-7">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <Card className="border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#11151d] shadow-none">
                    <CardHeader className="pb-2">
                      <CardDescription className="text-xs uppercase tracking-wider">
                        Est. Monthly Savings
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <div className="font-mono text-3xl font-semibold tracking-tight tabular-nums text-emerald-600 dark:text-emerald-300">
                        ${formatNumber(monthlySavings)}
                      </div>
                      <p className="mt-1 text-xs text-zinc-500">
                        vs ~${formatNumber(legacyMtuMonthly)}/mo MTU CDP
                      </p>
                    </CardContent>
                  </Card>

                  <Card className="border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#11151d] shadow-none">
                    <CardHeader className="pb-2">
                      <CardDescription className="text-xs uppercase tracking-wider">
                        Annual Archive Size
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <div className="font-mono text-3xl font-semibold tracking-tight tabular-nums text-indigo-600 dark:text-indigo-300">
                        {formatNumber(hybridParquetGb)} GiB
                      </div>
                      <p className="mt-1 text-xs text-zinc-500">
                        vs ~{formatNumber(monolithGb)} GiB Postgres
                      </p>
                    </CardContent>
                  </Card>

                  <Card className="border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#11151d] shadow-none">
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

                <Card className="border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#11151d] shadow-none">
                  <CardContent className="space-y-3.5 p-5">
                    <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-zinc-500 dark:text-slate-400">
                      <span>Live Cost &amp; Storage Comparison</span>
                      <span className="font-mono text-[11px] text-emerald-600 dark:text-emerald-300">
                        {Math.round((monthlySavings / Math.max(1, legacyMtuMonthly)) * 100)}% lower TCO
                      </span>
                    </div>
                    <div className="space-y-2 text-xs">
                      <div className="flex justify-between font-mono tabular-nums">
                        <span className="text-zinc-500 dark:text-slate-400">Legacy MTU CDP</span>
                        <span>${formatNumber(legacyMtuMonthly)} / mo</span>
                      </div>
                      <LiveBarTrack
                        ratio={1}
                        barClassName="bg-rose-500/70 dark:bg-rose-400/65"
                        heightClass="h-2.5"
                      />
                    </div>
                    <div className="space-y-2 text-xs">
                      <div className="flex justify-between font-mono tabular-nums">
                        <span className="text-indigo-600 dark:text-indigo-300">PulseStack Event-Based</span>
                        <span>${formatNumber(pulsestackMonthly)} / mo</span>
                      </div>
                      <LiveBarTrack
                        ratio={pulsestackMonthly / Math.max(1, legacyMtuMonthly)}
                        barClassName="bg-indigo-500/80 dark:bg-indigo-400/80"
                        heightClass="h-2.5"
                      />
                    </div>
                  </CardContent>
                </Card>
              </div>
            </div>
          </div>
        </section>

        {/* 5. Comparison Matrix & Persona Value */}
        <section id="comparison" className="border-b border-zinc-200 dark:border-white/[0.08] py-16 md:py-20">
          <div className="mx-auto max-w-7xl px-4 md:px-6 space-y-12">
            <div className="max-w-xl">
              <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">
                Why PulseStack
              </h2>
            </div>

            <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#11151d]/75 backdrop-blur-md">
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
                    className="border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#11151d]/75 backdrop-blur-md shadow-none transition-colors hover:border-zinc-300 dark:hover:border-white/15"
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
        <section id="pricing" className="border-b border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#0d1017] py-16 md:py-20">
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
              <Card className="border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#11151d]/75 backdrop-blur-md shadow-none">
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

              <Card className="border-indigo-500/35 bg-white shadow-md dark:border-indigo-400/35 dark:bg-[#131823]/90 backdrop-blur-md dark:shadow-[inset_0_1px_0_0_rgba(129,140,248,0.12)]">
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-lg">Growth Cloud</CardTitle>
                    <Badge className="border border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:border-indigo-400/30 dark:bg-indigo-400/15 dark:text-indigo-200">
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

              <Card className="border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#11151d]/75 backdrop-blur-md shadow-none">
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
                    className="rounded-xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#11151d]/75 backdrop-blur-md"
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
                    <AnimatePresence initial={false}>
                      {isOpen && (
                        <motion.div
                          initial={reduceMotion ? false : { opacity: 0, y: -4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={reduceMotion ? undefined : { opacity: 0, y: -4 }}
                          transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                          className="border-t border-zinc-200 dark:border-white/[0.08] px-4 py-3 text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed"
                        >
                          {item.a}
                        </motion.div>
                      )}
                    </AnimatePresence>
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
