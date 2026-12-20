"use client";

import React, { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Archive,
  BarChart3,
  Database,
  DollarSign,
  HardDrive,
  Loader2,
  PlayCircle,
  Sparkles,
} from "lucide-react";
import { cn } from "cn";
import { api, ApiError } from "@/lib/api";
import {
  formatBytes,
  formatCurrency,
  formatNumber,
  formatTimestamp,
} from "@/lib/format";
import type { RFMAnalyticsResponse, WarehouseStatusResponse } from "@/lib/types";
import { useConsoleMode } from "@/components/console-context";
import { AnimatedNumber, LiveBarTrack } from "@/components/live-telemetry";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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

const COHORTS = ["ALL", "Champion", "At Risk", "Engaged Prospect", "New Lead", "Dormant"];

const COHORT_BAR_CLASSES: Record<string, string> = {
  Champion: "bg-emerald-600 dark:bg-emerald-400/65",
  "Engaged Prospect": "bg-teal-600 dark:bg-teal-400/60",
  "At Risk": "bg-amber-600 dark:bg-amber-400/60",
  Dormant: "bg-zinc-500 dark:bg-zinc-500/70",
  "New Lead": "bg-slate-600 dark:bg-slate-400/65",
  "Recent Buyer": "bg-sky-600 dark:bg-sky-400/60",
};

export default function ConsoleWarehousePage() {
  const { devTelemetry } = useConsoleMode();

  const [statusData, setStatusData] = useState<WarehouseStatusResponse | null>(null);
  const [rfmData, setRfmData] = useState<RFMAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  const [selectedSegment, setSelectedSegment] = useState<string>("ALL");
  const [minSpend, setMinSpend] = useState<string>("");
  const [emitOutbox, setEmitOutbox] = useState<boolean>(false);

  const [confirmOpen, setConfirmOpen] = useState<boolean>(false);
  const [etlRunning, setEtlRunning] = useState<boolean>(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const parsedSpend = minSpend.trim() === "" ? undefined : Number(minSpend);
      const [wh, rfm] = await Promise.all([
        api.getWarehouseStatus(),
        api.getRfmAnalytics({
          segment: selectedSegment,
          minSpend: parsedSpend,
          limit: 25,
        }),
      ]);
      setStatusData(wh);
      setRfmData(rfm);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.detail : "Failed to load warehouse telemetry");
    } finally {
      setLoading(false);
    }
  }, [minSpend, selectedSegment]);

  useEffect(() => {
    let active = true;
    const syncData = async () => {
      try {
        const parsedSpend = minSpend.trim() === "" ? undefined : Number(minSpend);
        const [wh, rfm] = await Promise.all([
          api.getWarehouseStatus(),
          api.getRfmAnalytics({
            segment: selectedSegment,
            minSpend: parsedSpend,
            limit: 25,
          }),
        ]);
        if (active) {
          setStatusData(wh);
          setRfmData(rfm);
        }
      } catch (err) {
        if (active) {
          toast.error(err instanceof ApiError ? err.detail : "Failed to load warehouse telemetry");
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void syncData();
    return () => {
      active = false;
    };
  }, [minSpend, selectedSegment]);

  const handleRunBatchScoring = async () => {
    setConfirmOpen(false);
    setEtlRunning(true);
    try {
      let job = await api.runWarehouseBatchScoringAsync(emitOutbox);
      toast.info(`Queued batch scoring job #${job.id}...`);

      const maxPolls = 180;
      for (let i = 0; i < maxPolls; i++) {
        if (job.status === "completed" || job.status === "failed") {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
        job = await api.getWarehouseJob(job.id);
      }

      if (job.status === "failed") {
        throw new Error(job.error_message ?? "Batch scoring background job failed");
      }

      toast.success(
        `Scored ${formatNumber(job.customers_scored)} profiles in ${(job.duration_ms / 1000).toFixed(1)}s (${job.compression_ratio}x ZSTD).`
      );
      await loadData();
    } catch (err) {
      toast.error(
        err instanceof ApiError
          ? err.detail
          : err instanceof Error
            ? err.message
            : "Batch scoring pipeline failed"
      );
    } finally {
      setEtlRunning(false);
    }
  };

  const breakdownEntries = Object.entries(rfmData?.cohort_breakdown ?? {}).sort(
    (a, b) => b[1] - a[1]
  );
  const maxCohortCount = Math.max(1, ...breakdownEntries.map(([, v]) => v));

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Propensity Scoring &amp; RFM Cohorts
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            {devTelemetry
              ? "DuckDB / Snowflake scoring synced via Reverse-ETL."
              : "RFM cohorts, buy propensity, and archive compression."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {devTelemetry && (
            <div className="flex items-center gap-2 rounded-md border border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-900/60 px-3 py-1.5">
              <Label htmlFor="emit-outbox" className="text-xs">
                Emit Outbox
              </Label>
              <Switch
                id="emit-outbox"
                size="sm"
                checked={emitOutbox}
                onCheckedChange={setEmitOutbox}
              />
            </div>
          )}

          <Button
            onClick={() => setConfirmOpen(true)}
            disabled={etlRunning}
            className="gap-2 border border-zinc-300 bg-zinc-100 text-zinc-900 hover:bg-zinc-200 dark:border-white/15 dark:bg-white/[0.06] dark:text-zinc-100 dark:hover:bg-white/[0.1]"
            variant="outline"
          >
            {etlRunning ? <Loader2 className="size-4 animate-spin" /> : <PlayCircle className="size-4" />}
            <span>Run ML Scoring Sync</span>
          </Button>
        </div>
      </div>

      {/* Warehouse Metrics Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="border-zinc-200 bg-white/95 dark:border-white/[0.08] dark:bg-[#11151d]/80 backdrop-blur-sm shadow-xs dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between text-xs uppercase tracking-wider text-zinc-500">
              <span>Archived Events</span>
              <Archive className="size-4 text-zinc-500 dark:text-zinc-400" />
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loading && !statusData ? (
              <Skeleton className="h-8 w-28" />
            ) : (
              <div className="text-3xl font-semibold tracking-tight tabular-nums">
                <AnimatedNumber value={statusData?.total_archived_rows} />
              </div>
            )}
            <p className="mt-1 font-mono text-[11px] tabular-nums text-zinc-500">
              {formatNumber(statusData?.partition_count)} daily partitions
            </p>
          </CardContent>
        </Card>

        <Card className="border-zinc-200 bg-white/95 dark:border-white/[0.08] dark:bg-[#11151d]/80 backdrop-blur-sm shadow-xs dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between text-xs uppercase tracking-wider text-zinc-500">
              <span>Columnar Compression</span>
              <HardDrive className="size-4 text-zinc-400" />
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loading && !statusData ? (
              <Skeleton className="h-8 w-20" />
            ) : (
              <div className="text-3xl font-semibold tracking-tight tabular-nums text-emerald-700 dark:text-emerald-300/80">
                <AnimatedNumber value={statusData?.compression_multiplier ?? 1} decimals={2} suffix="x" />
              </div>
            )}
            <p className="mt-1 font-mono text-[11px] tabular-nums text-zinc-500">
              {formatBytes(statusData?.raw_bytes)} -&gt; {formatBytes(statusData?.parquet_bytes)}
            </p>
          </CardContent>
        </Card>

        <Card className="border-zinc-200 bg-white/95 dark:border-white/[0.08] dark:bg-[#11151d]/80 backdrop-blur-sm shadow-xs dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between text-xs uppercase tracking-wider text-zinc-500">
              <span>Scored Profiles</span>
              <Sparkles className="size-4 text-zinc-400" />
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loading && !statusData ? (
              <Skeleton className="h-8 w-24" />
            ) : (
              <div className="text-3xl font-semibold tracking-tight tabular-nums">
                <AnimatedNumber value={statusData?.last_customers_scored} />
              </div>
            )}
            <p className="mt-1 font-mono text-[11px] tabular-nums text-zinc-500">
              Last: {formatTimestamp(statusData?.last_scored_at)}
            </p>
          </CardContent>
        </Card>

        <Card className="border-zinc-200 bg-white/95 dark:border-white/[0.08] dark:bg-[#11151d]/80 backdrop-blur-sm shadow-xs dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between text-xs uppercase tracking-wider text-zinc-500">
              <span>Cohort Revenue</span>
              <DollarSign className="size-4 text-zinc-400" />
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loading && !rfmData ? (
              <Skeleton className="h-8 w-28" />
            ) : (
              <div className="text-3xl font-semibold tracking-tight tabular-nums">
                {formatCurrency(rfmData?.total_revenue)}
              </div>
            )}
            <p className="mt-1 font-mono text-[11px] tabular-nums text-zinc-500">
              {formatNumber(rfmData?.total_customers)} matching customers
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Live SVG Cohort Distribution Chart */}
      {breakdownEntries.length > 0 && (
        <Card className="border-zinc-200 bg-white/95 dark:border-white/[0.08] dark:bg-[#11151d]/80 backdrop-blur-sm shadow-xs dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]">
          <CardHeader className="border-b border-zinc-200 dark:border-white/10 pb-4">
            <CardTitle className="flex items-center gap-2 text-base font-medium tracking-tight">
              <BarChart3 className="size-4 text-zinc-500 dark:text-zinc-400" />
              <span>Behavioral Cohort Distribution</span>
            </CardTitle>
            <CardDescription className="text-xs text-zinc-500">
              Live customer segmentation computed across aggregate purchase recency, frequency, and spend
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-5">
            <div className="space-y-3">
              {breakdownEntries.map(([label, count], idx) => {
                const ratio = count / maxCohortCount;
                const totalShare = rfmData?.total_customers
                  ? ((count / rfmData.total_customers) * 100).toFixed(1)
                  : "0.0";
                const barClass = COHORT_BAR_CLASSES[label] ?? "bg-slate-600 dark:bg-slate-400/65";
                return (
                  <div key={label} className="grid grid-cols-12 items-center gap-3 text-xs">
                    <button
                      type="button"
                      onClick={() => setSelectedSegment(label)}
                      className="col-span-4 sm:col-span-3 truncate text-left font-medium hover:text-zinc-950 dark:hover:text-zinc-100"
                    >
                      {label}
                    </button>
                    <div className="col-span-5 sm:col-span-7">
                      <LiveBarTrack
                        ratio={ratio}
                        barClassName={barClass}
                        heightClass="h-2.5"
                        delay={idx * 0.04}
                      />
                    </div>
                    <div className="col-span-3 sm:col-span-2 text-right font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
                      <AnimatedNumber value={count} />{" "}
                      <span className="text-zinc-400">({totalShare}%)</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* RFM Table */}
      <Card className="border-zinc-200 bg-white/95 dark:border-white/[0.08] dark:bg-[#11151d]/80 backdrop-blur-sm shadow-xs dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]">
        <CardHeader className="flex flex-col gap-4 border-b border-zinc-200 dark:border-white/10 pb-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base font-medium tracking-tight">
              <Database className="size-4 text-zinc-500 dark:text-zinc-400" />
              <span>Customer RFM Leaderboard</span>
            </CardTitle>
            <CardDescription className="text-xs text-zinc-500">
              {devTelemetry
                ? "SQL CTE aggregation filtering min_spend & segment prior to LIMIT"
                : "Filter top revenue contributors and high-intent prospects by cohort"}
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-1">
              {COHORTS.map((cohort) => {
                const count =
                  cohort === "ALL"
                    ? rfmData?.total_customers
                    : rfmData?.cohort_breakdown?.[cohort];
                const active = selectedSegment === cohort;
                return (
                  <button
                    key={cohort}
                    type="button"
                    onClick={() => setSelectedSegment(cohort)}
                    className={cn(
                      "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                      active
                        ? "border-zinc-400 bg-zinc-200/70 text-zinc-950 dark:border-white/25 dark:bg-white/[0.08] dark:text-zinc-100"
                        : "border-zinc-200 bg-zinc-50 text-zinc-600 hover:bg-zinc-100 dark:border-white/10 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-200"
                    )}
                  >
                    {cohort}
                    {count !== undefined && (
                      <span className="ml-1.5 font-mono text-[11px] tabular-nums text-zinc-400">
                        ({formatNumber(count)})
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <Input
              type="number"
              min={0}
              placeholder="Min spend ($)"
              aria-label="Minimum purchase spend filter"
              value={minSpend}
              onChange={(e) => setMinSpend(e.target.value)}
              className="h-8 w-36 border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950 font-mono text-xs tabular-nums"
            />
          </div>
        </CardHeader>

        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="border-zinc-200 dark:border-white/10 hover:bg-transparent">
                <TableHead className="w-20 font-mono text-xs text-zinc-500">ID</TableHead>
                <TableHead className="text-xs text-zinc-500">Customer</TableHead>
                <TableHead className="text-xs text-zinc-500">Cohort</TableHead>
                <TableHead className="text-right text-xs text-zinc-500">Events</TableHead>
                <TableHead className="text-right text-xs text-zinc-500">Recency</TableHead>
                <TableHead className="text-right text-xs text-zinc-500">Total Spend</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && !rfmData ? (
                Array.from({ length: 8 }).map((_, i) => (
                  <TableRow key={i} className="border-zinc-200 dark:border-white/10">
                    <TableCell colSpan={6}>
                      <Skeleton className="h-6 w-full" />
                    </TableCell>
                  </TableRow>
                ))
              ) : rfmData?.customers.length === 0 ? (
                <TableRow className="border-zinc-200 dark:border-white/10">
                  <TableCell colSpan={6} className="h-32 text-center text-sm text-zinc-500">
                    No customers match this RFM filter.
                  </TableCell>
                </TableRow>
              ) : (
                rfmData?.customers.map((c) => (
                  <TableRow
                    key={c.customer_id}
                    className="border-zinc-200 dark:border-white/10 hover:bg-zinc-50 dark:hover:bg-zinc-900/80"
                  >
                    <TableCell className="font-mono text-xs tabular-nums text-zinc-500">
                      #{c.customer_id}
                    </TableCell>
                    <TableCell className="min-w-0">
                      <div className="truncate text-sm font-medium">{c.name}</div>
                      <div className="truncate font-mono text-xs text-zinc-500">{c.email}</div>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={cn(
                          "text-[11px]",
                          c.segment_label === "Champion"
                            ? "border-emerald-500/25 bg-emerald-500/[0.08] text-emerald-700 dark:border-emerald-500/20 dark:text-emerald-300/80"
                            : c.segment_label === "At Risk"
                              ? "border-amber-500/25 bg-amber-500/[0.08] text-amber-700 dark:border-amber-500/20 dark:text-amber-300/80"
                              : "border-zinc-200 dark:border-white/10"
                        )}
                      >
                        {c.segment_label}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {formatNumber(c.total_events)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums text-zinc-500">
                      {c.recency_days !== null ? `${c.recency_days}d` : "—"}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs font-medium tabular-nums">
                      {formatCurrency(c.total_spend)}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* AlertDialog for Heavy Batch Scoring Run */}
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent className="border border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-950 text-zinc-950 dark:text-zinc-50">
          <AlertDialogHeader>
            <AlertDialogTitle>Run Full Warehouse ML Scoring &amp; Sync?</AlertDialogTitle>
            <AlertDialogDescription className="text-xs text-zinc-500 dark:text-zinc-400">
              This will sync new events to columnar storage, recompute buy propensity &amp; churn
              scores across all{" "}
              <span className="font-mono font-medium">
                {formatNumber(statusData?.total_archived_rows)}
              </span>{" "}
              archived rows, and update customer profiles in PostgreSQL (~35s at 11M rows).
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="border-zinc-200 dark:border-white/10">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void handleRunBatchScoring()}
              className="bg-zinc-950 text-zinc-50 hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
            >
              Confirm &amp; Run Sync
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
