"use client";

import React, { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Activity, Cpu, Flame, Gauge, Loader2, Radio, Zap } from "lucide-react";
import { cn } from "cn";
import { api, ApiError } from "@/lib/api";
import { formatDurationMs, formatNumber, formatPercent } from "@/lib/format";
import type {
  EventType,
  RealtimeAudienceCountResponse,
  RealtimeFunnelResponse,
} from "@/lib/types";
import { useConsoleMode } from "@/components/console-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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

const WINDOW_OPTIONS = [
  { value: "60", label: "Last 60 minutes" },
  { value: "1440", label: "Last 24 hours" },
  { value: "10080", label: "Last 7 days" },
];

export default function ConsoleRealtimePage() {
  const { devTelemetry } = useConsoleMode();

  const [city, setCity] = useState<string>("bengaluru");
  const [category, setCategory] = useState<string>("electronics");
  const [activityDays, setActivityDays] = useState<string>("30");
  const [excludeDays, setExcludeDays] = useState<string>("14");
  const [windowMinutes, setWindowMinutes] = useState<string>("1440");

  const [audienceData, setAudienceData] = useState<RealtimeAudienceCountResponse | null>(null);
  const [funnelData, setFunnelData] = useState<RealtimeFunnelResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [burstRunning, setBurstRunning] = useState<boolean>(false);

  const runQueries = useCallback(async () => {
    setLoading(true);
    try {
      const actDays = Math.min(365, Math.max(1, Number(activityDays) || 30));
      const excl =
        excludeDays.trim() === ""
          ? null
          : Math.min(365, Math.max(1, Number(excludeDays) || 14));
      const [aud, fun] = await Promise.all([
        api.getRealtimeAudienceCount({
          city: city === "ALL" ? null : city,
          product_category: category,
          activity_days: actDays,
          exclude_purchase_days: excl,
        }),
        api.getRealtimeFunnel(category, Number(windowMinutes) || 1440),
      ]);
      setAudienceData(aud);
      setFunnelData(fun);
    } catch (err) {
      toast.error(
        err instanceof ApiError ? err.detail : "Real-time stream broker unavailable"
      );
    } finally {
      setLoading(false);
    }
  }, [activityDays, category, city, excludeDays, windowMinutes]);

  useEffect(() => {
    let active = true;
    const initialQuery = async () => {
      try {
        const actDays = Math.min(365, Math.max(1, Number(activityDays) || 30));
        const excl =
          excludeDays.trim() === ""
            ? null
            : Math.min(365, Math.max(1, Number(excludeDays) || 14));
        const [aud, fun] = await Promise.all([
          api.getRealtimeAudienceCount({
            city: city === "ALL" ? null : city,
            product_category: category,
            activity_days: actDays,
            exclude_purchase_days: excl,
          }),
          api.getRealtimeFunnel(category, Number(windowMinutes) || 1440),
        ]);
        if (active) {
          setAudienceData(aud);
          setFunnelData(fun);
        }
      } catch (err) {
        if (active) {
          toast.error(
            err instanceof ApiError ? err.detail : "Real-time stream broker unavailable"
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void initialQuery();
    return () => {
      active = false;
    };
  }, [activityDays, category, city, excludeDays, windowMinutes]);

  const handleTrafficBurst = async () => {
    setBurstRunning(true);
    const nowIso = new Date().toISOString();
    const runSeed = Date.now();
    const eventPool: EventType[] = ["VIEW_PRODUCT", "VIEW_PRODUCT", "ADD_TO_CART", "PURCHASE"];

    try {
      const batch = Array.from({ length: 100 }, (_, idx) => {
        const etype = eventPool[idx % eventPool.length];
        return api.ingestEventAsync({
          event_key: `ui_burst_${runSeed}_${idx}`,
          customer_id: (idx % 50) + 1,
          event_type: etype,
          event_timestamp: nowIso,
          monetary_value: etype === "PURCHASE" ? 129.0 : 0,
          event_payload: {
            category,
            sku: `${category.slice(0, 3).toUpperCase()}-${100 + idx}`,
            source: "nextjs-burst",
          },
        });
      });

      const results = await Promise.all(batch);
      toast.success(
        `Streamed ${results.length} events to Redpanda (${results[0]?.topic ?? "cdp.events.raw"}). Refreshing metrics...`
      );
      window.setTimeout(() => {
        void runQueries();
      }, 2000);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.detail : "Failed to publish event burst");
    } finally {
      setBurstRunning(false);
    }
  };

  const viewCount = funnelData?.counts?.VIEW_PRODUCT ?? 0;
  const cartCount = funnelData?.counts?.ADD_TO_CART ?? 0;
  const purchaseCount = funnelData?.counts?.PURCHASE ?? 0;
  const maxFunnel = Math.max(1, viewCount, cartCount, purchaseCount);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Live Funnels &amp; Streaming Reach
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            {devTelemetry
              ? "Pinot Theta Sketch & Star-Tree over Redpanda."
              : "Live product-to-purchase funnels and real-time audience reach."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            onClick={() => void handleTrafficBurst()}
            disabled={burstRunning}
            className="gap-2 border-cyan-500/30 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/20"
          >
            {burstRunning ? <Loader2 className="size-4 animate-spin" /> : <Flame className="size-4" />}
            <span>Simulate Live Burst (100 Events)</span>
          </Button>
          <Button
            onClick={() => void runQueries()}
            disabled={loading}
            className="gap-2 bg-zinc-950 text-zinc-50 hover:bg-zinc-800 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
          >
            {loading ? <Loader2 className="size-4 animate-spin" /> : <Activity className="size-4" />}
            <span>Refresh Stream</span>
          </Button>
        </div>
      </div>

      {/* KPI Metrics Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="border-zinc-200 bg-white dark:border-white/10 dark:bg-zinc-900/60 shadow-xs dark:shadow-none">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between text-xs uppercase tracking-wider text-zinc-500">
              <span>{devTelemetry ? "Theta Sketch Reach" : "Active Shopper Reach"}</span>
              <Radio className="size-4 text-cyan-600 dark:text-cyan-400" />
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loading && !audienceData ? (
              <Skeleton className="h-8 w-24" />
            ) : (
              <div className="text-3xl font-semibold tracking-tight tabular-nums text-cyan-600 dark:text-cyan-300">
                {formatNumber(audienceData?.estimated_audience)}
              </div>
            )}
            <p className="mt-1 text-[11px] text-zinc-500">
              {devTelemetry
                ? audienceData?.algorithm ?? "theta_sketch_set_diff"
                : "Interested non-purchasers"}
            </p>
          </CardContent>
        </Card>

        <Card className="border-zinc-200 bg-white dark:border-white/10 dark:bg-zinc-900/60 shadow-xs dark:shadow-none">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between text-xs uppercase tracking-wider text-zinc-500">
              <span>{devTelemetry ? "Star-Tree Events" : "Matched Interactions"}</span>
              <Zap className="size-4 text-zinc-400" />
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loading && !audienceData ? (
              <Skeleton className="h-8 w-24" />
            ) : (
              <div className="text-3xl font-semibold tracking-tight tabular-nums">
                {formatNumber(audienceData?.matching_events)}
              </div>
            )}
            <p className="mt-1 font-mono text-[11px] tabular-nums text-zinc-500">
              {devTelemetry
                ? `Docs scanned: ${formatNumber(audienceData?.num_docs_scanned)}`
                : "Across selected window"}
            </p>
          </CardContent>
        </Card>

        <Card className="border-zinc-200 bg-white dark:border-white/10 dark:bg-zinc-900/60 shadow-xs dark:shadow-none">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between text-xs uppercase tracking-wider text-zinc-500">
              <span>{devTelemetry ? "Pinot Server Time" : "Stream Latency"}</span>
              <Cpu className="size-4 text-zinc-400" />
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loading && !audienceData ? (
              <Skeleton className="h-8 w-20" />
            ) : (
              <div className="flex items-baseline gap-1.5">
                <span className="font-mono text-3xl font-semibold tracking-tight tabular-nums">
                  {formatNumber(audienceData?.pinot_time_used_ms)}
                </span>
                <span className="font-mono text-sm text-zinc-500">ms</span>
              </div>
            )}
            <p className="mt-1 font-mono text-[11px] text-zinc-500">
              {devTelemetry
                ? `Filter scans: ${formatNumber(audienceData?.num_entries_scanned_in_filter)}`
                : "Sub-second OLAP response"}
            </p>
          </CardContent>
        </Card>

        <Card className="border-zinc-200 bg-white dark:border-white/10 dark:bg-zinc-900/60 shadow-xs dark:shadow-none">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between text-xs uppercase tracking-wider text-zinc-500">
              <span>Latest Event Age</span>
              <Gauge className="size-4 text-zinc-400" />
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loading && !funnelData ? (
              <Skeleton className="h-8 w-24" />
            ) : (
              <div className="font-mono text-3xl font-semibold tracking-tight tabular-nums">
                {formatDurationMs(funnelData?.ingestion_lag_ms)}
              </div>
            )}
            <p className="mt-1 text-xs text-zinc-500">
              {devTelemetry
                ? `${formatNumber(funnelData?.ingestion_lag_ms)} ms since max event_timestamp`
                : "Elapsed since newest stream event"}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Filter Controls + Funnel */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Card className="border-zinc-200 bg-white dark:border-white/10 dark:bg-zinc-900/60 shadow-xs dark:shadow-none lg:col-span-4">
          <CardHeader className="border-b border-zinc-200 dark:border-white/10 pb-4">
            <CardTitle className="text-base font-medium tracking-tight">
              Stream Dimensions
            </CardTitle>
            <CardDescription className="text-xs text-zinc-500">
              Slice real-time funnel &amp; non-purchaser reach
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 pt-4">
            <div className="space-y-2">
              <Label htmlFor="olap-city" className="text-xs">
                City
              </Label>
              <Select
                value={city}
                items={CITY_OPTIONS}
                onValueChange={(v) => v !== null && setCity(v)}
              >
                <SelectTrigger id="olap-city" className="w-full border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="border-zinc-200 bg-white dark:border-white/10 dark:bg-zinc-950">
                  {CITY_OPTIONS.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="olap-cat" className="text-xs">
                Category
              </Label>
              <Select
                value={category}
                items={CATEGORY_OPTIONS}
                onValueChange={(v) => v !== null && setCategory(v)}
              >
                <SelectTrigger id="olap-cat" className="w-full border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="border-zinc-200 bg-white dark:border-white/10 dark:bg-zinc-950">
                  {CATEGORY_OPTIONS.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 items-end gap-4">
              <div className="space-y-2">
                <Label htmlFor="olap-act" className="text-xs whitespace-nowrap">
                  Activity Days
                </Label>
                <Input
                  id="olap-act"
                  type="number"
                  min={1}
                  max={365}
                  value={activityDays}
                  onChange={(e) => setActivityDays(e.target.value)}
                  className="border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950 font-mono tabular-nums"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="olap-excl" className="text-xs whitespace-nowrap">
                  Exclude Buy Days
                </Label>
                <Input
                  id="olap-excl"
                  type="number"
                  min={1}
                  max={365}
                  value={excludeDays}
                  onChange={(e) => setExcludeDays(e.target.value)}
                  className="border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950 font-mono tabular-nums"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="olap-win" className="text-xs">
                Funnel Window
              </Label>
              <Select
                value={windowMinutes}
                items={WINDOW_OPTIONS}
                onValueChange={(v) => v !== null && setWindowMinutes(v)}
              >
                <SelectTrigger id="olap-win" className="w-full border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="border-zinc-200 bg-white dark:border-white/10 dark:bg-zinc-950">
                  {WINDOW_OPTIONS.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </CardContent>
        </Card>

        <Card className="border-zinc-200 bg-white dark:border-white/10 dark:bg-zinc-900/60 shadow-xs dark:shadow-none lg:col-span-8">
          <CardHeader className="flex flex-row items-center justify-between border-b border-zinc-200 dark:border-white/10 pb-4">
            <div>
              <CardTitle className="capitalize text-base font-medium tracking-tight">
                Live Conversion Funnel ({category})
              </CardTitle>
              <CardDescription className="text-xs text-zinc-500">
                Real-time shopper journey across product view, cart add, and checkout
              </CardDescription>
            </div>
            <Badge
              variant="outline"
              className="border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950 font-mono text-xs tabular-nums"
            >
              {funnelData?.pinot_time_used_ms ?? "—"} ms
            </Badge>
          </CardHeader>
          <CardContent className="space-y-6 pt-6">
            {[
              {
                label: "Product Views",
                code: "VIEW_PRODUCT",
                count: viewCount,
                color: "bg-cyan-500 dark:bg-cyan-400",
                sub: "Top-of-funnel category discovery",
              },
              {
                label: "Cart Additions",
                code: "ADD_TO_CART",
                count: cartCount,
                color: "bg-violet-500 dark:bg-violet-400",
                sub: `View -> Cart conversion: ${formatPercent(funnelData?.conversion_rates?.view_to_cart)}`,
              },
              {
                label: "Completed Purchases",
                code: "PURCHASE",
                count: purchaseCount,
                color: "bg-emerald-500 dark:bg-emerald-400",
                sub: `Cart -> Buy: ${formatPercent(funnelData?.conversion_rates?.cart_to_purchase)} | View -> Buy: ${formatPercent(funnelData?.conversion_rates?.view_to_purchase)}`,
              },
            ].map((stage) => {
              const widthPct = Math.max(2, Math.round((stage.count / maxFunnel) * 100));
              return (
                <div key={stage.code} className="space-y-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <div>
                      <span className="text-sm font-medium">
                        {devTelemetry ? stage.code : stage.label}
                      </span>
                      <span className="ml-3 text-xs text-zinc-500">{stage.sub}</span>
                    </div>
                    <span className="font-mono text-lg font-semibold tabular-nums">
                      {formatNumber(stage.count)}
                    </span>
                  </div>
                  <div className="h-3 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-white/10">
                    <div
                      className={cn("h-full rounded-full transition-all duration-300", stage.color)}
                      style={{ width: `${widthPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
