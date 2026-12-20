"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  CheckCircle2,
  Clock,
  Download,
  Filter,
  Loader2,
  Play,
  Rocket,
  ShieldCheck,
  Users,
  Zap,
} from "lucide-react";
import { cn } from "cn";
import { api, ApiError } from "@/lib/api";
import { formatNumber, formatScore, formatTimestamp } from "@/lib/format";
import type {
  CampaignAudienceListResponse,
  CampaignResponse,
  SegmentPreviewResult,
} from "@/lib/types";
import { useConsoleMode } from "@/components/console-context";
import {
  AnimatedNumber,
  LiveAreaChart,
  LiveColumnChart,
  type TelemetryPoint,
} from "@/components/live-telemetry";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

const CITY_OPTIONS = [
  { value: "ALL", label: "All Cities" },
  { value: "bengaluru", label: "Bengaluru" },
  { value: "mumbai", label: "Mumbai" },
  { value: "delhi", label: "Delhi" },
  { value: "hyderabad", label: "Hyderabad" },
  { value: "pune", label: "Pune" },
  { value: "chennai", label: "Chennai" },
];

const CATEGORY_OPTIONS = [
  { value: "electronics", label: "Electronics" },
  { value: "fashion", label: "Fashion" },
  { value: "books", label: "Books" },
  { value: "home", label: "Home" },
];

export default function ConsoleAudiencePage() {
  const { devTelemetry } = useConsoleMode();

  const [city, setCity] = useState<string>("bengaluru");
  const [category, setCategory] = useState<string>("electronics");
  const [activityDays, setActivityDays] = useState<string>("30");
  const [excludePurchaseDays, setExcludePurchaseDays] = useState<string>("14");
  const [requireConsent, setRequireConsent] = useState<boolean>(true);
  const [bypassCache, setBypassCache] = useState<boolean>(false);

  const [preview, setPreview] = useState<SegmentPreviewResult | null>(null);
  const [loadingPreview, setLoadingPreview] = useState<boolean>(true);
  const [evalHistory, setEvalHistory] = useState<TelemetryPoint[]>([]);
  const [sampleChartTab, setSampleChartTab] = useState<"latency" | "propensity">("latency");

  const [campaignName, setCampaignName] = useState<string>(
    "Bengaluru Electronics Remarketing"
  );
  const [campaign, setCampaign] = useState<CampaignResponse | null>(null);
  const [launching, setLaunching] = useState<boolean>(false);

  const [audienceOpen, setAudienceOpen] = useState<boolean>(false);
  const [audiencePage, setAudiencePage] = useState<CampaignAudienceListResponse | null>(null);
  const [audienceLoading, setAudienceLoading] = useState<boolean>(false);
  const [audienceCursorHistory, setAudienceCursorHistory] = useState<(number | null)[]>([]);
  const [currentAudienceCursor, setCurrentAudienceCursor] = useState<number | null>(null);

  const pollTimerRef = useRef<number | null>(null);

  const buildPayload = useCallback(() => {
    const parsedActivity = Math.min(365, Math.max(1, Number(activityDays) || 30));
    const parsedExclude =
      excludePurchaseDays.trim() === ""
        ? null
        : Math.min(365, Math.max(1, Number(excludePurchaseDays) || 14));
    return {
      city: city === "ALL" ? null : city,
      product_category: category,
      activity_days: parsedActivity,
      exclude_purchase_days: parsedExclude,
      require_marketing_consent: requireConsent,
    };
  }, [activityDays, category, city, excludePurchaseDays, requireConsent]);

  const runPreview = useCallback(async () => {
    setLoadingPreview(true);
    try {
      const res = await api.previewSegment(buildPayload(), bypassCache);
      setPreview(res);
      const qMs = Number.parseFloat(String(res.queryTimeMs ?? "0")) || 0;
      const ts = new Date().toLocaleTimeString("en-US", {
        hour12: false,
        minute: "2-digit",
        second: "2-digit",
      });
      setEvalHistory((prev) => [
        ...prev.slice(-11),
        {
          label: ts,
          value: qMs,
          meta: `${res.cacheStatus ?? "LIVE"} · ${formatNumber(res.data.matching_count)} match`,
        },
      ]);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.detail : "Segment preview failed");
    } finally {
      setLoadingPreview(false);
    }
  }, [buildPayload, bypassCache]);

  useEffect(() => {
    let active = true;
    const initialLoad = async () => {
      try {
        const res = await api.previewSegment(buildPayload(), bypassCache);
        if (active) {
          setPreview(res);
          const qMs = Number.parseFloat(String(res.queryTimeMs ?? "0")) || 0;
          const ts = new Date().toLocaleTimeString("en-US", {
            hour12: false,
            minute: "2-digit",
            second: "2-digit",
          });
          setEvalHistory((prev) => [
            ...prev.slice(-11),
            {
              label: ts,
              value: qMs,
              meta: `${res.cacheStatus ?? "LIVE"} · ${formatNumber(res.data.matching_count)} match`,
            },
          ]);
        }
      } catch (err) {
        if (active) {
          toast.error(err instanceof ApiError ? err.detail : "Segment preview failed");
        }
      } finally {
        if (active) setLoadingPreview(false);
      }
    };
    void initialLoad();
    return () => {
      active = false;
      if (pollTimerRef.current) window.clearTimeout(pollTimerRef.current);
    };
  }, [buildPayload, bypassCache]);

  const pollCampaignStatus = useCallback((campaignId: number, attempt = 0) => {
    const check = async (currentAttempt: number) => {
      try {
        const latest = await api.getCampaign(campaignId);
        setCampaign(latest);
        if (latest.status === "queued" && currentAttempt < 20) {
          pollTimerRef.current = window.setTimeout(() => {
            void check(currentAttempt + 1);
          }, 700);
        } else if (latest.status === "active") {
          toast.success(
            `Campaign #${latest.id} activated with ${formatNumber(latest.audience_count)} customers.`
          );
        }
      } catch {
        // transient poll error ignored
      }
    };
    void check(attempt);
  }, []);

  const handleLaunchAsyncCampaign = async () => {
    const trimmedName = campaignName.trim();
    if (!trimmedName) {
      toast.error("Please enter a campaign name.");
      return;
    }
    setLaunching(true);
    try {
      const created = await api.createCampaignAsync({
        name: trimmedName,
        description: `Targeted ${category} non-purchasers`,
        segment_rules: buildPayload(),
      });
      setCampaign(created);
      toast.info(`Campaign #${created.id} queued for materialization.`);
      if (created.status === "queued") {
        pollCampaignStatus(created.id, 0);
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.detail : "Campaign creation failed");
    } finally {
      setLaunching(false);
    }
  };

  const handleExportSampleCsv = () => {
    const rows = preview?.data.sample_customers ?? [];
    if (!rows.length) return;
    const header = ["id", "email", "first_name", "last_name", "city", "consent_email", "buy_score", "churn_risk"];
    const lines = [
      header.join(","),
      ...rows.map((c) =>
        [
          c.id,
          c.email,
          c.first_name,
          c.last_name,
          c.city ?? "",
          c.consent_email,
          c.buy_score,
          c.churn_risk,
        ].join(",")
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `segment_${category}_sample.csv`;
    link.click();
    URL.revokeObjectURL(url);
    toast.success("Exported segment sample CSV.");
  };

  const loadAudienceSlice = async (
    campaignId: number,
    afterId: number | null,
    historyUpdate?: (number | null)[]
  ) => {
    setAudienceLoading(true);
    try {
      const res = await api.getCampaignAudience(campaignId, 15, afterId);
      setAudiencePage(res);
      setCurrentAudienceCursor(afterId);
      if (historyUpdate) setAudienceCursorHistory(historyUpdate);
    } finally {
      setAudienceLoading(false);
    }
  };

  const cacheBadgeClass =
    preview?.cacheStatus === "HIT"
      ? "border-emerald-500/25 bg-emerald-500/[0.08] text-emerald-700 dark:border-emerald-500/20 dark:text-emerald-300/80"
      : preview?.cacheStatus === "BYPASS"
        ? "border-zinc-300 bg-zinc-100 text-zinc-700 dark:border-white/15 dark:bg-white/[0.05] dark:text-zinc-200"
        : "border-amber-500/25 bg-amber-500/[0.08] text-amber-700 dark:border-amber-500/20 dark:text-amber-300/80";

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Audience Builder</h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            {devTelemetry
              ? "Partitioned Postgres segmentation + Redis cache."
              : "Target high-intent shoppers with automatic opt-in and buyer exclusions."}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            onClick={handleExportSampleCsv}
            disabled={!preview?.data.sample_customers.length}
            className="gap-2 border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-100 dark:border-white/10 dark:bg-zinc-900/70 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <Download className="size-4" />
            <span>Export CSV</span>
          </Button>
          <Button
            onClick={() => void runPreview()}
            disabled={loadingPreview}
            className="gap-2 bg-zinc-950 text-zinc-50 hover:bg-zinc-800 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
          >
            {loadingPreview ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />}
            <span>Preview Audience</span>
          </Button>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="border-zinc-200 bg-white/95 dark:border-white/[0.08] dark:bg-[#11151d]/80 backdrop-blur-sm shadow-xs dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between text-xs uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              <span>Eligible Reach</span>
              <Users className="size-4 text-zinc-400" />
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loadingPreview && !preview ? (
              <Skeleton className="h-8 w-28" />
            ) : (
              <div className="text-3xl font-semibold tracking-tight tabular-nums">
                <AnimatedNumber value={preview?.data.matching_count} />
              </div>
            )}
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">Consent-verified customers</p>
          </CardContent>
        </Card>

        <Card className="border-zinc-200 bg-white/95 dark:border-white/[0.08] dark:bg-[#11151d]/80 backdrop-blur-sm shadow-xs dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between text-xs uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              <span>Evaluation Speed</span>
              <Clock className="size-4 text-zinc-400" />
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loadingPreview && !preview ? (
              <Skeleton className="h-8 w-24" />
            ) : (
              <div className="flex items-baseline gap-1.5">
                <span className="font-mono text-3xl font-semibold tracking-tight tabular-nums">
                  <AnimatedNumber
                    value={preview?.queryTimeMs ? Number.parseFloat(String(preview.queryTimeMs)) : null}
                    decimals={2}
                  />
                </span>
                <span className="font-mono text-sm text-zinc-500">ms</span>
              </div>
            )}
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              {devTelemetry ? "X-Query-Time-Ms header" : "Real-time query response"}
            </p>
          </CardContent>
        </Card>

        <Card className="border-zinc-200 bg-white/95 dark:border-white/[0.08] dark:bg-[#11151d]/80 backdrop-blur-sm shadow-xs dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between text-xs uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              <span>{devTelemetry ? "Redis Cache State" : "Acceleration"}</span>
              <Zap className="size-4 text-zinc-400" />
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Badge
              variant="outline"
              className={cn("font-mono text-sm px-2.5 py-0.5", cacheBadgeClass)}
            >
              {devTelemetry
                ? `X-Cache: ${preview?.cacheStatus ?? "—"}`
                : preview?.cacheStatus === "HIT"
                  ? "Instant Cache Hit"
                  : "Live Computed"}
            </Badge>
            <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">
              {devTelemetry ? "TTL 60s canonical SHA-256 key" : "Sub-5ms repeat rule evaluation"}
            </p>
          </CardContent>
        </Card>

        <Card className="border-zinc-200 bg-white/95 dark:border-white/[0.08] dark:bg-[#11151d]/80 backdrop-blur-sm shadow-xs dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between text-xs uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              <span>Latest Campaign</span>
              <Rocket className="size-4 text-zinc-400" />
            </CardDescription>
          </CardHeader>
          <CardContent>
            {campaign ? (
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Badge
                    variant="outline"
                    className={cn(
                      "font-mono text-xs uppercase",
                      campaign.status === "active"
                        ? "border-emerald-500/25 bg-emerald-500/[0.08] text-emerald-700 dark:border-emerald-500/20 dark:text-emerald-300/80"
                        : campaign.status === "failed"
                          ? "border-rose-500/25 bg-rose-500/[0.08] text-rose-700 dark:border-rose-500/20 dark:text-rose-300/80"
                          : "border-amber-500/25 bg-amber-500/[0.08] text-amber-700 dark:border-amber-500/20 dark:text-amber-300/80"
                    )}
                  >
                    {campaign.status}
                  </Badge>
                  <span className="font-mono text-sm tabular-nums">#{campaign.id}</span>
                </div>
                <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
                  <span className="tabular-nums">
                    Reach: {formatNumber(campaign.audience_count)}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setAudienceOpen(true);
                      setAudienceCursorHistory([]);
                      void loadAudienceSlice(campaign.id, null, []);
                    }}
                    className="font-medium text-zinc-900 dark:text-zinc-200 hover:underline"
                  >
                    Inspect -&gt;
                  </button>
                </div>
              </div>
            ) : (
              <div>
                <Link
                  href="/console/campaigns"
                  className="text-sm font-medium text-zinc-900 dark:text-zinc-200 hover:underline"
                >
                  View all campaigns -&gt;
                </Link>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  Ready to materialize below
                </p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Main Split */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Card className="border-zinc-200 bg-white/95 dark:border-white/[0.08] dark:bg-[#11151d]/80 backdrop-blur-sm shadow-xs dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)] lg:col-span-4">
          <CardHeader className="border-b border-zinc-200 dark:border-white/10 pb-4">
            <CardTitle className="flex items-center gap-2 text-base font-medium tracking-tight">
              <Filter className="size-4 text-zinc-600 dark:text-zinc-400" />
              <span>Targeting Criteria</span>
            </CardTitle>
            <CardDescription className="text-xs text-zinc-500 dark:text-zinc-400">
              Define city, category intent, and purchase suppression window
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 pt-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="seg-city" className="text-xs">
                  City
                </Label>
                <Select
                  value={city}
                  items={CITY_OPTIONS}
                  onValueChange={(v) => v !== null && setCity(v)}
                >
                  <SelectTrigger id="seg-city" className="w-full border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="border-zinc-200 bg-white dark:border-white/10 dark:bg-zinc-950">
                    {CITY_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="seg-cat" className="text-xs">
                  Category
                </Label>
                <Select
                  value={category}
                  items={CATEGORY_OPTIONS}
                  onValueChange={(v) => v !== null && setCategory(v)}
                >
                  <SelectTrigger id="seg-cat" className="w-full border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="border-zinc-200 bg-white dark:border-white/10 dark:bg-zinc-950">
                    {CATEGORY_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 items-end gap-4">
              <div className="space-y-2">
                <Label htmlFor="seg-act" className="text-xs whitespace-nowrap">
                  Activity Days
                </Label>
                <Input
                  id="seg-act"
                  type="number"
                  min={1}
                  max={365}
                  value={activityDays}
                  onChange={(e) => setActivityDays(e.target.value)}
                  className="border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950 font-mono tabular-nums"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="seg-excl" className="text-xs whitespace-nowrap">
                  Exclude Buy Days
                </Label>
                <Input
                  id="seg-excl"
                  type="number"
                  min={1}
                  max={365}
                  placeholder="Optional"
                  value={excludePurchaseDays}
                  onChange={(e) => setExcludePurchaseDays(e.target.value)}
                  className="border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950 font-mono tabular-nums"
                />
              </div>
            </div>

            <div className="space-y-3 rounded-lg border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-950/60 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <Label htmlFor="seg-consent" className="text-xs font-medium">
                    Require Email Opt-In
                  </Label>
                  <p className="text-[11px] text-zinc-500">Enforces GDPR/CCPA consent</p>
                </div>
                <Switch
                  id="seg-consent"
                  checked={requireConsent}
                  onCheckedChange={setRequireConsent}
                />
              </div>

              {devTelemetry && (
                <>
                  <div className="h-px bg-zinc-200 dark:bg-white/10" />
                  <div className="flex items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <Label htmlFor="seg-bypass" className="text-xs font-medium">
                        Bypass Redis Cache
                      </Label>
                      <p className="text-[11px] text-zinc-500">
                        Benchmark direct PostgreSQL query
                      </p>
                    </div>
                    <Switch
                      id="seg-bypass"
                      checked={bypassCache}
                      onCheckedChange={setBypassCache}
                    />
                  </div>
                </>
              )}
            </div>

            {/* Launch Campaign */}
            <div className="space-y-3 border-t border-zinc-200 dark:border-white/10 pt-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wider text-zinc-500">
                  Launch Campaign
                </span>
                <Badge
                  variant="outline"
                  className="border-zinc-300 bg-zinc-100 font-mono text-[10px] text-zinc-700 dark:border-white/15 dark:bg-white/[0.04] dark:text-zinc-300"
                >
                  Async Job
                </Badge>
              </div>
              <Input
                aria-label="Campaign name"
                value={campaignName}
                onChange={(e) => setCampaignName(e.target.value)}
                placeholder="Campaign name..."
                className="border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950 text-xs"
              />
              <Button
                onClick={() => void handleLaunchAsyncCampaign()}
                disabled={launching}
                className="w-full gap-2 border border-indigo-500/35 bg-indigo-500/[0.1] text-indigo-700 hover:bg-indigo-500/[0.18] dark:border-indigo-400/25 dark:bg-indigo-400/[0.1] dark:text-indigo-200 dark:hover:bg-indigo-400/[0.18]"
                variant="outline"
              >
                {launching ? <Loader2 className="size-4 animate-spin" /> : <Rocket className="size-4" />}
                <span>Create &amp; Materialize Campaign</span>
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Sample Table */}
        <Card className="border-zinc-200 bg-white/95 dark:border-white/[0.08] dark:bg-[#11151d]/80 backdrop-blur-sm shadow-xs dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)] lg:col-span-8">
          <CardHeader className="flex flex-row items-center justify-between border-b border-zinc-200 dark:border-white/10 pb-4">
            <div>
              <CardTitle className="text-base font-medium tracking-tight">
                Qualifying Audience Sample
              </CardTitle>
              <CardDescription className="text-xs text-zinc-500 dark:text-zinc-400">
                Top 20 matched customer profiles ranked with ML propensity &amp; churn risk
              </CardDescription>
            </div>
            <Badge
              variant="outline"
              className="border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950 font-mono text-xs tabular-nums"
            >
              {preview?.data.sample_customers.length ?? 0} of{" "}
              {formatNumber(preview?.data.matching_count)}
            </Badge>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            {(evalHistory.length > 0 || (preview?.data.sample_customers.length ?? 0) > 0) && (
              <div className="border-b border-zinc-200 dark:border-white/10 bg-zinc-50/70 dark:bg-[#090b10]/55 px-5 py-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium uppercase tracking-wider text-zinc-500 dark:text-slate-400">
                  <span>
                    {sampleChartTab === "latency"
                      ? `Live Query Latency Trend (${evalHistory.length} evaluations)`
                      : "Matched Sample Buy Propensity Distribution"}
                  </span>
                  <div className="flex items-center gap-1 rounded-md border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#11151d] p-0.5 text-[10px]">
                    <button
                      type="button"
                      onClick={() => setSampleChartTab("latency")}
                      className={cn(
                        "rounded px-2 py-0.5 font-medium transition-colors cursor-pointer",
                        sampleChartTab === "latency"
                          ? "bg-zinc-900 text-white dark:bg-indigo-500/25 dark:text-indigo-200"
                          : "text-zinc-500 hover:text-zinc-900 dark:text-slate-400 dark:hover:text-slate-200"
                      )}
                    >
                      Latency
                    </button>
                    <button
                      type="button"
                      onClick={() => setSampleChartTab("propensity")}
                      className={cn(
                        "rounded px-2 py-0.5 font-medium transition-colors cursor-pointer",
                        sampleChartTab === "propensity"
                          ? "bg-zinc-900 text-white dark:bg-indigo-500/25 dark:text-indigo-200"
                          : "text-zinc-500 hover:text-zinc-900 dark:text-slate-400 dark:hover:text-slate-200"
                      )}
                    >
                      Propensity
                    </button>
                  </div>
                </div>
                {sampleChartTab === "latency" ? (
                  <LiveAreaChart data={evalHistory} height={72} unit="ms" accent="indigo" />
                ) : (
                  <LiveColumnChart
                    height={92}
                    unit="users"
                    items={[
                      {
                        label: "High ≥0.7",
                        value: (preview?.data.sample_customers ?? []).filter(
                          (c) => Number(c.buy_score ?? 0) >= 0.7
                        ).length,
                        barClass: "bg-emerald-500/80 dark:bg-emerald-400/80",
                      },
                      {
                        label: "Warm 0.3–0.7",
                        value: (preview?.data.sample_customers ?? []).filter((c) => {
                          const s = Number(c.buy_score ?? 0);
                          return s >= 0.3 && s < 0.7;
                        }).length,
                        barClass: "bg-sky-500/80 dark:bg-sky-400/80",
                      },
                      {
                        label: "Early 0.1–0.3",
                        value: (preview?.data.sample_customers ?? []).filter((c) => {
                          const s = Number(c.buy_score ?? 0);
                          return s >= 0.1 && s < 0.3;
                        }).length,
                        barClass: "bg-indigo-500/80 dark:bg-indigo-400/80",
                      },
                      {
                        label: "New <0.1",
                        value: (preview?.data.sample_customers ?? []).filter(
                          (c) => Number(c.buy_score ?? 0) < 0.1
                        ).length,
                        barClass: "bg-slate-400/80 dark:bg-slate-500/75",
                      },
                    ]}
                  />
                )}
              </div>
            )}
            <Table>
              <TableHeader>
                <TableRow className="border-zinc-200 dark:border-white/10 hover:bg-transparent">
                  <TableHead className="w-20 font-mono text-xs text-zinc-500">ID</TableHead>
                  <TableHead className="text-xs text-zinc-500">Customer</TableHead>
                  <TableHead className="text-xs text-zinc-500">City</TableHead>
                  <TableHead className="text-xs text-zinc-500">Consent</TableHead>
                  <TableHead className="text-right text-xs text-zinc-500">Buy Score</TableHead>
                  <TableHead className="text-right text-xs text-zinc-500">Churn Risk</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loadingPreview && !preview ? (
                  Array.from({ length: 8 }).map((_, i) => (
                    <TableRow key={i} className="border-zinc-200 dark:border-white/10">
                      <TableCell colSpan={6}>
                        <Skeleton className="h-6 w-full" />
                      </TableCell>
                    </TableRow>
                  ))
                ) : preview?.data.sample_customers.length === 0 ? (
                  <TableRow className="border-zinc-200 dark:border-white/10">
                    <TableCell colSpan={6} className="h-32 text-center text-sm text-zinc-500">
                      No matching customers found for these targeting criteria.
                    </TableCell>
                  </TableRow>
                ) : (
                  preview?.data.sample_customers.map((c) => (
                    <TableRow
                      key={c.id}
                      className="border-zinc-200 dark:border-white/10 hover:bg-zinc-50 dark:hover:bg-zinc-900/80"
                    >
                      <TableCell className="font-mono text-xs tabular-nums text-zinc-500">
                        #{c.id}
                      </TableCell>
                      <TableCell className="min-w-0">
                        <div className="truncate text-sm font-medium">
                          {c.first_name} {c.last_name}
                        </div>
                        <div className="truncate font-mono text-xs text-zinc-500">{c.email}</div>
                      </TableCell>
                      <TableCell className="capitalize text-xs text-zinc-700 dark:text-zinc-300">
                        {c.city ?? "—"}
                      </TableCell>
                      <TableCell>
                        {c.consent_email ? (
                          <Badge
                            variant="outline"
                            className="gap-1 border-emerald-500/30 bg-emerald-500/10 text-[11px] text-emerald-700 dark:text-emerald-300"
                          >
                            <ShieldCheck className="size-3" />
                            <span>Opt-in</span>
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="text-[11px] text-zinc-500">
                            Opt-out
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs tabular-nums text-cyan-600 dark:text-cyan-300">
                        {formatScore(c.buy_score)}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs tabular-nums text-zinc-600 dark:text-zinc-300">
                        {formatScore(c.churn_risk)}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>

      {/* Audience Drawer */}
      <Dialog open={audienceOpen} onOpenChange={setAudienceOpen}>
        <DialogContent className="sm:max-w-3xl border border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-950 text-zinc-950 dark:text-zinc-50">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 tracking-tight">
              <CheckCircle2 className="size-4 text-emerald-500" />
              <span>Campaign #{campaign?.id} Audience Snapshot</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-zinc-500 dark:text-zinc-400">
              {campaign?.name} — Total enrolled:{" "}
              <span className="font-mono tabular-nums font-medium">
                {formatNumber(audiencePage?.total_audience_count ?? campaign?.audience_count)}
              </span>
            </DialogDescription>
          </DialogHeader>

          <div className="max-h-[380px] overflow-y-auto rounded-md border border-zinc-200 dark:border-white/10">
            <Table>
              <TableHeader>
                <TableRow className="border-zinc-200 dark:border-white/10 hover:bg-transparent">
                  <TableHead className="font-mono text-xs text-zinc-500">Customer</TableHead>
                  <TableHead className="text-xs text-zinc-500">Profile</TableHead>
                  <TableHead className="text-xs text-zinc-500">Status</TableHead>
                  <TableHead className="text-right text-xs text-zinc-500">Enrolled</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {audienceLoading ? (
                  Array.from({ length: 5 }).map((_, i) => (
                    <TableRow key={i} className="border-zinc-200 dark:border-white/10">
                      <TableCell colSpan={4}>
                        <Skeleton className="h-5 w-full" />
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  audiencePage?.members.map((m) => (
                    <TableRow key={m.customer_id} className="border-zinc-200 dark:border-white/10">
                      <TableCell className="font-mono text-xs tabular-nums text-zinc-500">
                        #{m.customer_id}
                      </TableCell>
                      <TableCell>
                        <div className="text-xs font-medium">
                          {m.first_name} {m.last_name}
                        </div>
                        <div className="font-mono text-[11px] text-zinc-500">{m.email}</div>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant="outline"
                          className={cn(
                            "font-mono text-[11px]",
                            m.status === "qualified"
                              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                              : "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                          )}
                        >
                          {m.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right font-mono text-[11px] tabular-nums text-zinc-500">
                        {formatTimestamp(m.matched_at)}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>

          <div className="flex items-center justify-between pt-2">
            <Button
              variant="outline"
              size="sm"
              disabled={audienceLoading || audienceCursorHistory.length === 0}
              onClick={() => {
                if (!campaign) return;
                const prev = [...audienceCursorHistory];
                const targetCursor = prev.pop() ?? null;
                void loadAudienceSlice(campaign.id, targetCursor, prev);
              }}
              className="border-zinc-200 dark:border-white/10"
            >
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={audienceLoading || !audiencePage?.next_cursor}
              onClick={() => {
                if (!campaign || !audiencePage?.next_cursor) return;
                void loadAudienceSlice(campaign.id, audiencePage.next_cursor, [
                  ...audienceCursorHistory,
                  currentAudienceCursor,
                ]);
              }}
              className="border-zinc-200 dark:border-white/10"
            >
              Next Page
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
