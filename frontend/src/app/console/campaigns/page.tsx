"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  CheckCircle2,
  Download,
  Megaphone,
  Pause,
  Play,
  Plus,
  Send,
  Users,
} from "lucide-react";
import { cn } from "cn";
import { api, ApiError } from "@/lib/api";
import { formatNumber, formatTimestamp } from "@/lib/format";
import type {
  ActivationDeliveryResponse,
  CampaignAudienceListResponse,
  CampaignListResponse,
  CampaignResponse,
  DestinationResponse,
} from "@/lib/types";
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
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

const STATUS_TABS = ["ALL", "active", "paused", "queued", "failed"];

export default function CampaignsPage() {
  const [data, setData] = useState<CampaignListResponse | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [loading, setLoading] = useState<boolean>(true);
  const [togglingId, setTogglingId] = useState<number | null>(null);

  const [cursorHistory, setCursorHistory] = useState<(number | null)[]>([]);
  const [currentCursor, setCurrentCursor] = useState<number | null>(null);

  const [activeCampaign, setActiveCampaign] = useState<CampaignResponse | null>(null);
  const [audienceData, setAudienceData] = useState<CampaignAudienceListResponse | null>(null);
  const [audienceLoading, setAudienceLoading] = useState<boolean>(false);
  const [audCursorHistory, setAudCursorHistory] = useState<(number | null)[]>([]);
  const [audCursor, setAudCursor] = useState<number | null>(null);

  // Destination activation sync dialog
  const [destinations, setDestinations] = useState<DestinationResponse[]>([]);
  const [syncCampaign, setSyncCampaign] = useState<CampaignResponse | null>(null);
  const [selectedDestId, setSelectedDestId] = useState<string>("");
  const [deliveries, setDeliveries] = useState<ActivationDeliveryResponse[]>([]);
  const [deliveriesLoading, setDeliveriesLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const fetchCampaigns = useCallback(
    async (afterId: number | null, filter: string, historyUpdate?: (number | null)[]) => {
      setLoading(true);
      try {
        const res = await api.listCampaigns({ limit: 20, afterId, status: filter });
        setData(res);
        setCurrentCursor(afterId);
        if (historyUpdate) setCursorHistory(historyUpdate);
      } catch (err) {
        toast.error(err instanceof ApiError ? err.detail : "Failed to load campaigns");
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const res = await api.listCampaigns({ limit: 20, afterId: null, status: statusFilter });
        if (active) {
          setData(res);
          setCurrentCursor(null);
          setCursorHistory([]);
        }
      } catch (err) {
        if (active) {
          toast.error(err instanceof ApiError ? err.detail : "Failed to load campaigns");
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [statusFilter]);

  useEffect(() => {
    let active = true;
    const loadDestinations = async () => {
      try {
        const dests = await api.listDestinations();
        if (!active) return;
        setDestinations(dests);
        if (dests.length > 0) {
          setSelectedDestId(String(dests[0].id));
        }
      } catch {
        // Non-fatal if destinations aren't configured yet
      }
    };
    void loadDestinations();
    return () => {
      active = false;
    };
  }, []);

  const openSyncDialog = async (camp: CampaignResponse) => {
    setSyncCampaign(camp);
    setDeliveriesLoading(true);
    try {
      const [dests, hist] = await Promise.all([
        api.listDestinations(),
        api.listCampaignDeliveries(camp.id),
      ]);
      setDestinations(dests);
      if (dests.length > 0 && !selectedDestId) {
        setSelectedDestId(String(dests[0].id));
      }
      setDeliveries(hist);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.detail : "Failed to load deliveries");
    } finally {
      setDeliveriesLoading(false);
    }
  };

  const handleSyncToDestination = async () => {
    if (!syncCampaign || !selectedDestId) return;
    setSyncing(true);
    try {
      const receipt = await api.syncCampaignToDestination(
        syncCampaign.id,
        Number(selectedDestId)
      );
      setDeliveries((prev) => [receipt, ...prev]);
      toast.success(
        `Delivered ${receipt.delivered_count} profiles (${receipt.suppressed_skipped} suppressed skipped)`
      );
    } catch (err) {
      toast.error(err instanceof ApiError ? err.detail : "Destination sync failed");
    } finally {
      setSyncing(false);
    }
  };

  const handleToggleStatus = async (camp: CampaignResponse) => {
    const nextStatus = camp.status === "active" ? "paused" : "active";
    setTogglingId(camp.id);
    try {
      const updated = await api.updateCampaignStatus(camp.id, nextStatus);
      setData((prev) =>
        prev
          ? {
              ...prev,
              campaigns: prev.campaigns.map((c) => (c.id === camp.id ? updated : c)),
            }
          : prev
      );
      toast.success(`Campaign #${camp.id} is now ${nextStatus}.`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.detail : "Status update failed");
    } finally {
      setTogglingId(null);
    }
  };

  const loadAudience = async (
    camp: CampaignResponse,
    afterId: number | null,
    historyUpdate?: (number | null)[]
  ) => {
    setAudienceLoading(true);
    try {
      const res = await api.getCampaignAudience(camp.id, 15, afterId);
      setAudienceData(res);
      setAudCursor(afterId);
      if (historyUpdate) setAudCursorHistory(historyUpdate);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.detail : "Failed to load audience");
    } finally {
      setAudienceLoading(false);
    }
  };

  const handleExportAudienceCsv = () => {
    if (!audienceData?.members.length || !activeCampaign) return;
    const header = ["customer_id", "email", "first_name", "last_name", "city", "status", "matched_at"];
    const lines = [
      header.join(","),
      ...audienceData.members.map((m) =>
        [
          m.customer_id,
          m.email,
          m.first_name,
          m.last_name,
          m.city ?? "",
          m.status,
          m.matched_at,
        ].join(",")
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `campaign_${activeCampaign.id}_audience.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Exported audience slice to CSV.");
  };

  const totalReach = (data?.campaigns ?? []).reduce((sum, c) => sum + c.audience_count, 0);
  const activeCount = (data?.campaigns ?? []).filter((c) => c.status === "active").length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Campaigns Manager</h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Manage campaign jobs, delivery status, and audience syncs.
          </p>
        </div>

        <Button
          nativeButton={false}
          render={<Link href="/console" />}
          className="gap-2 bg-zinc-950 text-zinc-50 hover:bg-zinc-800 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
        >
          <Plus className="size-4" />
          <span>New Campaign in Builder</span>
        </Button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card className="border-zinc-200 bg-white/95 dark:border-white/[0.08] dark:bg-[#11151d]/80 backdrop-blur-sm shadow-xs dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]">
          <CardHeader className="pb-2">
            <CardDescription className="text-xs uppercase tracking-wider text-zinc-500">
              Total Campaigns
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-semibold tracking-tight tabular-nums">
              {formatNumber(data?.total_count)}
            </div>
          </CardContent>
        </Card>

        <Card className="border-zinc-200 bg-white/95 dark:border-white/[0.08] dark:bg-[#11151d]/80 backdrop-blur-sm shadow-xs dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]">
          <CardHeader className="pb-2">
            <CardDescription className="text-xs uppercase tracking-wider text-zinc-500">
              Active on Current Page
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-semibold tracking-tight tabular-nums text-emerald-600 dark:text-emerald-300">
              {formatNumber(activeCount)}
            </div>
          </CardContent>
        </Card>

        <Card className="border-zinc-200 bg-white/95 dark:border-white/[0.08] dark:bg-[#11151d]/80 backdrop-blur-sm shadow-xs dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]">
          <CardHeader className="pb-2">
            <CardDescription className="text-xs uppercase tracking-wider text-zinc-500">
              Materialized Reach (Page)
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-semibold tracking-tight tabular-nums text-cyan-600 dark:text-cyan-300">
              {formatNumber(totalReach)}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card className="border-zinc-200 bg-white/95 dark:border-white/[0.08] dark:bg-[#11151d]/80 backdrop-blur-sm shadow-xs dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]">
        <CardHeader className="flex flex-col gap-4 border-b border-zinc-200 dark:border-white/10 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <Megaphone className="size-4 text-zinc-600 dark:text-zinc-400" />
            <CardTitle className="text-base font-medium tracking-tight">
              Campaign History
            </CardTitle>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {STATUS_TABS.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={cn(
                  "rounded-md border px-2.5 py-1 text-xs font-medium capitalize transition-colors",
                  statusFilter === st
                    ? "border-zinc-400 bg-zinc-200/70 text-zinc-950 dark:border-white/25 dark:bg-white/[0.08] dark:text-zinc-100"
                    : "border-zinc-200 bg-zinc-50 text-zinc-600 hover:bg-zinc-100 dark:border-white/10 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-200"
                )}
              >
                {st}
              </button>
            ))}
          </div>
        </CardHeader>

        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="border-zinc-200 dark:border-white/10 hover:bg-transparent">
                <TableHead className="w-20 font-mono text-xs text-zinc-500">ID</TableHead>
                <TableHead className="text-xs text-zinc-500">Campaign &amp; Rules</TableHead>
                <TableHead className="text-xs text-zinc-500">Status</TableHead>
                <TableHead className="text-right text-xs text-zinc-500">Audience</TableHead>
                <TableHead className="text-right text-xs text-zinc-500">Created</TableHead>
                <TableHead className="text-right text-xs text-zinc-500">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && !data ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <TableRow key={i} className="border-zinc-200 dark:border-white/10">
                    <TableCell colSpan={6}>
                      <Skeleton className="h-6 w-full" />
                    </TableCell>
                  </TableRow>
                ))
              ) : data?.campaigns.length === 0 ? (
                <TableRow className="border-zinc-200 dark:border-white/10">
                  <TableCell colSpan={6} className="h-32 text-center text-sm text-zinc-500">
                    No campaigns found yet. Launch one from the{" "}
                    <Link href="/console" className="text-zinc-900 dark:text-zinc-200 hover:underline">
                      Audience Builder
                    </Link>
                    .
                  </TableCell>
                </TableRow>
              ) : (
                data?.campaigns.map((camp) => (
                  <TableRow
                    key={camp.id}
                    className="border-zinc-200 dark:border-white/10 hover:bg-zinc-50 dark:hover:bg-zinc-900/80"
                  >
                    <TableCell className="font-mono text-xs tabular-nums text-zinc-500">
                      #{camp.id}
                    </TableCell>
                    <TableCell className="min-w-0">
                      <div className="truncate text-sm font-medium">{camp.name}</div>
                      <div className="truncate font-mono text-[11px] text-zinc-500">
                        {camp.segment_rules?.city || "all cities"} ·{" "}
                        {camp.segment_rules?.product_category} · {camp.segment_rules?.activity_days}d
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={cn(
                          "font-mono text-[11px] uppercase",
                          camp.status === "active"
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                            : camp.status === "paused"
                              ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                              : camp.status === "failed"
                                ? "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                                : "border-zinc-200 dark:border-white/10"
                        )}
                      >
                        {camp.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {formatNumber(camp.audience_count)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-[11px] tabular-nums text-zinc-500">
                      {formatTimestamp(camp.created_at)}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        {(camp.status === "active" || camp.status === "paused") && (
                          <Button
                            variant="outline"
                            size="xs"
                            disabled={togglingId === camp.id}
                            onClick={() => void handleToggleStatus(camp)}
                            className="gap-1 border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950"
                          >
                            {camp.status === "active" ? (
                              <>
                                <Pause className="size-3" />
                                <span>Pause</span>
                              </>
                            ) : (
                              <>
                                <Play className="size-3" />
                                <span>Resume</span>
                              </>
                            )}
                          </Button>
                        )}
                        {camp.status === "active" && (
                          <Button
                            variant="outline"
                            size="xs"
                            onClick={() => void openSyncDialog(camp)}
                            className="gap-1 border-emerald-500/30 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
                          >
                            <Send className="size-3" />
                            <span>Push</span>
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => {
                            setActiveCampaign(camp);
                            setAudCursorHistory([]);
                            void loadAudience(camp, null, []);
                          }}
                          className="gap-1 text-zinc-700 dark:text-zinc-300"
                        >
                          <Users className="size-3" />
                          <span>Audience</span>
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>

        {data && (cursorHistory.length > 0 || data.next_cursor) && (
          <div className="flex items-center justify-between border-t border-zinc-200 dark:border-white/10 p-4">
            <Button
              variant="outline"
              size="sm"
              disabled={loading || cursorHistory.length === 0}
              onClick={() => {
                const prev = [...cursorHistory];
                const target = prev.pop() ?? null;
                void fetchCampaigns(target, statusFilter, prev);
              }}
              className="border-zinc-200 dark:border-white/10"
            >
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={loading || !data.next_cursor}
              onClick={() => {
                if (!data.next_cursor) return;
                void fetchCampaigns(data.next_cursor, statusFilter, [
                  ...cursorHistory,
                  currentCursor,
                ]);
              }}
              className="border-zinc-200 dark:border-white/10"
            >
              Next Page
            </Button>
          </div>
        )}
      </Card>

      {/* Audience Dialog */}
      <Dialog
        open={activeCampaign !== null}
        onOpenChange={(open) => !open && setActiveCampaign(null)}
      >
        <DialogContent className="sm:max-w-3xl border border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-950 text-zinc-950 dark:text-zinc-50">
          <DialogHeader>
            <DialogTitle className="flex items-center justify-between gap-2 pr-6 tracking-tight">
              <span className="flex items-center gap-2">
                <CheckCircle2 className="size-4 text-emerald-500" />
                Campaign #{activeCampaign?.id} — Audience Members
              </span>
              <Button
                variant="outline"
                size="xs"
                onClick={handleExportAudienceCsv}
                disabled={!audienceData?.members.length}
                className="gap-1.5 border-zinc-200 dark:border-white/10"
              >
                <Download className="size-3" />
                <span>CSV</span>
              </Button>
            </DialogTitle>
            <DialogDescription className="text-xs text-zinc-500">
              {activeCampaign?.name} · Total materialized:{" "}
              <span className="font-mono tabular-nums font-medium">
                {formatNumber(audienceData?.total_audience_count)}
              </span>
            </DialogDescription>
          </DialogHeader>

          <div className="max-h-[360px] overflow-y-auto rounded-md border border-zinc-200 dark:border-white/10">
            <Table>
              <TableHeader>
                <TableRow className="border-zinc-200 dark:border-white/10 hover:bg-transparent">
                  <TableHead className="font-mono text-xs text-zinc-500">Customer</TableHead>
                  <TableHead className="text-xs text-zinc-500">Email</TableHead>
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
                  audienceData?.members.map((m) => (
                    <TableRow key={m.customer_id} className="border-zinc-200 dark:border-white/10">
                      <TableCell className="font-mono text-xs tabular-nums text-zinc-500">
                        #{m.customer_id}
                      </TableCell>
                      <TableCell className="text-xs">{m.email}</TableCell>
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
              disabled={audienceLoading || audCursorHistory.length === 0}
              onClick={() => {
                if (!activeCampaign) return;
                const prev = [...audCursorHistory];
                const target = prev.pop() ?? null;
                void loadAudience(activeCampaign, target, prev);
              }}
              className="border-zinc-200 dark:border-white/10"
            >
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={audienceLoading || !audienceData?.next_cursor}
              onClick={() => {
                if (!activeCampaign || !audienceData?.next_cursor) return;
                void loadAudience(activeCampaign, audienceData.next_cursor, [
                  ...audCursorHistory,
                  audCursor,
                ]);
              }}
              className="border-zinc-200 dark:border-white/10"
            >
              Next Page
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Outbound Destination Sync Dialog */}
      <Dialog
        open={syncCampaign !== null}
        onOpenChange={(open) => {
          if (!open) setSyncCampaign(null);
        }}
      >
        <DialogContent className="sm:max-w-2xl border-zinc-200 bg-white dark:border-white/10 dark:bg-zinc-950">
          <DialogHeader className="min-w-0 pr-8">
            <DialogTitle className="flex min-w-0 items-center gap-2 text-lg tracking-tight">
              <Send className="size-4 shrink-0 text-emerald-500" />
              <span className="truncate">Push Audience: {syncCampaign?.name}</span>
            </DialogTitle>
            <DialogDescription>
              Sync qualified profiles to a destination. Opted-out users are skipped automatically.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {destinations.length === 0 ? (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-xs">
                <p className="font-medium text-amber-800 dark:text-amber-200">
                  No outbound destinations registered yet.
                </p>
                  <p className="mt-1 text-zinc-600 dark:text-zinc-400">
                    Add a webhook, Slack, Resend, or Meta connector first.
                  </p>
                <Button
                  nativeButton={false}
                  render={<Link href="/console/integrations" />}
                  size="sm"
                  className="mt-3"
                >
                  Configure Destinations
                </Button>
              </div>
            ) : (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="flex-1 space-y-1.5">
                  <Label className="text-xs text-zinc-500">Target Destination Connector</Label>
                  <Select
                    value={selectedDestId}
                    onValueChange={(v) => v && setSelectedDestId(v)}
                  >
                    <SelectTrigger className="h-9 border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-900">
                      <SelectValue placeholder="Choose destination" />
                    </SelectTrigger>
                    <SelectContent>
                      {destinations.map((d) => (
                        <SelectItem key={d.id} value={String(d.id)}>
                          {d.name} ({d.kind})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Button
                  type="button"
                  disabled={syncing || !selectedDestId}
                  onClick={() => void handleSyncToDestination()}
                  className="h-9 gap-1.5"
                >
                  <Send className="size-3.5" />
                  {syncing ? "Syncing..." : "Push Qualified Audience"}
                </Button>
              </div>
            )}

            <div className="space-y-2">
              <div className="text-xs font-medium text-zinc-500">Delivery Audit Log</div>
              <div className="max-h-56 overflow-y-auto rounded-md border border-zinc-200 dark:border-white/10">
                <Table>
                  <TableHeader>
                    <TableRow className="border-zinc-200 dark:border-white/10">
                      <TableHead className="text-xs">Status</TableHead>
                      <TableHead className="text-right text-xs">Delivered</TableHead>
                      <TableHead className="text-right text-xs">Suppressed</TableHead>
                      <TableHead className="text-xs">Summary</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {deliveriesLoading ? (
                      <TableRow>
                        <TableCell colSpan={4}>
                          <Skeleton className="h-8 w-full" />
                        </TableCell>
                      </TableRow>
                    ) : deliveries.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={4} className="text-center text-xs text-zinc-500">
                          No deliveries recorded yet.
                        </TableCell>
                      </TableRow>
                    ) : (
                      deliveries.map((del) => (
                        <TableRow key={del.id} className="border-zinc-200 dark:border-white/10">
                          <TableCell>
                            <Badge
                              variant="outline"
                              className="border-emerald-500/30 bg-emerald-500/10 font-mono text-[10px] text-emerald-700 dark:text-emerald-300"
                            >
                              {del.status}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums">
                            {formatNumber(del.delivered_count)}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums text-amber-600 dark:text-amber-400">
                            {formatNumber(del.suppressed_skipped)}
                          </TableCell>
                          <TableCell className="max-w-[260px] truncate text-xs text-zinc-500">
                            {del.response_summary}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
