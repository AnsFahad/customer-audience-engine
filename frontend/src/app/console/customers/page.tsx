"use client";

import React, { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  Download,
  Plus,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Users,
} from "lucide-react";
import { cn } from "cn";
import { api, ApiError } from "@/lib/api";
import {
  formatCurrency,
  formatNumber,
  formatScore,
  formatTimestamp,
} from "@/lib/format";
import type {
  CustomerListResponse,
  CustomerResponse,
  EventResponse,
  EventType,
} from "@/lib/types";
import { useConsoleMode } from "@/components/console-context";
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

const EVENT_TYPES: { value: EventType; label: string }[] = [
  { value: "VIEW_PRODUCT", label: "VIEW_PRODUCT" },
  { value: "ADD_TO_CART", label: "ADD_TO_CART" },
  { value: "PURCHASE", label: "PURCHASE" },
  { value: "EMAIL_OPEN", label: "EMAIL_OPEN" },
];

const CITY_FILTERS = [
  { value: "ALL", label: "All Cities" },
  { value: "bengaluru", label: "Bengaluru" },
  { value: "mumbai", label: "Mumbai" },
  { value: "delhi", label: "Delhi" },
  { value: "hyderabad", label: "Hyderabad" },
  { value: "pune", label: "Pune" },
  { value: "chennai", label: "Chennai" },
];

const CONSENT_FILTERS = [
  { value: "ALL", label: "All Consent" },
  { value: "true", label: "Opted-in Only" },
  { value: "false", label: "Suppressed Only" },
];

export default function ConsoleCustomersPage() {
  const { devTelemetry } = useConsoleMode();

  const [pageData, setPageData] = useState<CustomerListResponse | null>(null);
  const [cursorHistory, setCursorHistory] = useState<(number | null)[]>([]);
  const [currentCursor, setCurrentCursor] = useState<number | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [updatingId, setUpdatingId] = useState<number | null>(null);

  // Filters
  const [searchInput, setSearchInput] = useState<string>("");
  const [searchTerm, setSearchTerm] = useState<string>("");
  const [cityFilter, setCityFilter] = useState<string>("ALL");
  const [consentFilter, setConsentFilter] = useState<string>("ALL");

  // Consent Revoke Confirmation
  const [revokeTarget, setRevokeTarget] = useState<CustomerResponse | null>(null);

  // Events Drawer
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerResponse | null>(null);
  const [customerEvents, setCustomerEvents] = useState<EventResponse[]>([]);
  const [loadingEvents, setLoadingEvents] = useState<boolean>(false);

  // Register Customer Dialog
  const [createOpen, setCreateOpen] = useState<boolean>(false);
  const [newEmail, setNewEmail] = useState<string>("");
  const [newFirst, setNewFirst] = useState<string>("");
  const [newLast, setNewLast] = useState<string>("");
  const [newCity, setNewCity] = useState<string>("bengaluru");
  const [newConsentEmail, setNewConsentEmail] = useState<boolean>(true);
  const [creating, setCreating] = useState<boolean>(false);

  // Quick Ingest Event inside Customer Drawer
  const [evtType, setEvtType] = useState<EventType>("VIEW_PRODUCT");
  const [evtCategory, setEvtCategory] = useState<string>("electronics");
  const [evtAmount, setEvtAmount] = useState<string>("0");
  const [ingestingEvent, setIngestingEvent] = useState<boolean>(false);

  const loadCustomers = useCallback(
    async (
      afterId: number | null,
      historyUpdate?: (number | null)[],
      overrides?: { search?: string; city?: string; consent?: string }
    ) => {
      setLoading(true);
      const qSearch = overrides?.search !== undefined ? overrides.search : searchTerm;
      const qCity = overrides?.city !== undefined ? overrides.city : cityFilter;
      const qConsent = overrides?.consent !== undefined ? overrides.consent : consentFilter;
      try {
        const res = await api.listCustomers({
          limit: 20,
          afterId,
          search: qSearch || null,
          city: qCity,
          consentEmail: qConsent === "ALL" ? null : qConsent === "true",
        });
        setPageData(res);
        setCurrentCursor(afterId);
        if (historyUpdate) setCursorHistory(historyUpdate);
      } catch (err) {
        toast.error(err instanceof ApiError ? err.detail : "Failed to load customers");
      } finally {
        setLoading(false);
      }
    },
    [cityFilter, consentFilter, searchTerm]
  );

  useEffect(() => {
    let active = true;
    const syncList = async () => {
      try {
        const res = await api.listCustomers({
          limit: 20,
          afterId: null,
          search: searchTerm || null,
          city: cityFilter,
          consentEmail: consentFilter === "ALL" ? null : consentFilter === "true",
        });
        if (active) {
          setPageData(res);
          setCurrentCursor(null);
          setCursorHistory([]);
        }
      } catch (err) {
        if (active) {
          toast.error(err instanceof ApiError ? err.detail : "Failed to load customers");
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void syncList();
    return () => {
      active = false;
    };
  }, [cityFilter, consentFilter, searchTerm]);

  const applyConsentChange = async (cust: CustomerResponse, nextConsent: boolean) => {
    setUpdatingId(cust.id);
    try {
      const updated = await api.updateCustomer(cust.id, { consent_email: nextConsent });
      setPageData((prev) =>
        prev
          ? {
              ...prev,
              customers: prev.customers.map((item) => (item.id === cust.id ? updated : item)),
            }
          : prev
      );
      if (nextConsent) {
        toast.success(`Customer #${cust.id} opted back into email marketing.`);
      } else {
        toast.warning(
          `Customer #${cust.id} revoked consent — active campaign_audience rows atomically suppressed.`
        );
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.detail : "Consent update failed");
    } finally {
      setUpdatingId(null);
    }
  };

  const handleToggleSwitch = (cust: CustomerResponse, nextConsent: boolean) => {
    if (!nextConsent && cust.consent_email) {
      setRevokeTarget(cust);
      return;
    }
    void applyConsentChange(cust, nextConsent);
  };

  const openCustomerTimeline = async (cust: CustomerResponse) => {
    setSelectedCustomer(cust);
    setLoadingEvents(true);
    try {
      const evts = await api.getCustomerEvents(cust.id, 30);
      setCustomerEvents(evts);
    } finally {
      setLoadingEvents(false);
    }
  };

  const handleIngestCustomerEvent = async () => {
    if (!selectedCustomer) return;
    setIngestingEvent(true);
    try {
      const created = await api.ingestEventSync({
        event_key: `evt_ui_${selectedCustomer.id}_${Date.now()}`,
        customer_id: selectedCustomer.id,
        event_type: evtType,
        event_timestamp: new Date().toISOString(),
        monetary_value: evtType === "PURCHASE" ? Number(evtAmount) || 99.0 : 0,
        event_payload: { category: evtCategory.trim().toLowerCase() || "electronics" },
      });
      setCustomerEvents((prev) => [created, ...prev]);
      toast.success(`Logged ${created.event_type} for Customer #${selectedCustomer.id}.`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.detail : "Event ingestion failed");
    } finally {
      setIngestingEvent(false);
    }
  };

  const handleCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const created = await api.createCustomer({
        email: newEmail.trim(),
        first_name: newFirst.trim(),
        last_name: newLast.trim(),
        country: "IN",
        city: newCity.trim().toLowerCase(),
        consent_email: newConsentEmail,
        consent_sms: false,
      });
      setCreateOpen(false);
      setNewEmail("");
      setNewFirst("");
      setNewLast("");
      toast.success(`Registered Customer #${created.id} (${created.email}).`);
      await loadCustomers(null, []);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.detail : "Customer registration failed");
    } finally {
      setCreating(false);
    }
  };

  const handleExportCsv = () => {
    const rows = pageData?.customers ?? [];
    if (!rows.length) return;
    const header = ["id", "email", "first_name", "last_name", "city", "country", "consent_email", "buy_score", "churn_risk"];
    const lines = [
      header.join(","),
      ...rows.map((c) =>
        [
          c.id,
          c.email,
          c.first_name,
          c.last_name,
          c.city ?? "",
          c.country,
          c.consent_email,
          c.buy_score,
          c.churn_risk,
        ].join(",")
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "customers_directory_page.csv";
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Exported current directory page to CSV.");
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Customer Directory &amp; Consent
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            {devTelemetry
              ? "Cursor pagination + composite index lookup & outbox."
              : "Search profiles, event timelines, and email consent."}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            onClick={handleExportCsv}
            disabled={!pageData?.customers.length}
            className="gap-2 border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-100 dark:border-white/10 dark:bg-zinc-900/70 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <Download className="size-4" />
            <span>Export Page CSV</span>
          </Button>
          <Button
            onClick={() => setCreateOpen(true)}
            className="gap-2 bg-zinc-950 text-zinc-50 hover:bg-zinc-800 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
          >
            <Plus className="size-4" />
            <span>Register Customer</span>
          </Button>
        </div>
      </div>

      <Card className="border-zinc-200 bg-white/95 dark:border-white/[0.08] dark:bg-[#11151d]/80 backdrop-blur-sm shadow-xs dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]">
        <CardHeader className="space-y-4 border-b border-zinc-200 dark:border-white/10 pb-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="flex items-center gap-2 text-base font-medium tracking-tight">
                <Users className="size-4 text-cyan-600 dark:text-cyan-400" />
                <span>Profiles</span>
              </CardTitle>
              <CardDescription className="text-xs text-zinc-500">
                Matching Total:{" "}
                <span className="font-mono tabular-nums font-medium">
                  {formatNumber(pageData?.total_count)}
                </span>
                {devTelemetry && ` · cursor after_id=${currentCursor ?? "start"}`}
              </CardDescription>
            </div>

            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={loading || cursorHistory.length === 0}
                onClick={() => {
                  const prev = [...cursorHistory];
                  const targetCursor = prev.pop() ?? null;
                  void loadCustomers(targetCursor, prev);
                }}
                className="gap-1 border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950"
              >
                <ChevronLeft className="size-3.5" />
                <span>Previous</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={loading || !pageData?.next_cursor}
                onClick={() => {
                  if (!pageData?.next_cursor) return;
                  void loadCustomers(pageData.next_cursor, [...cursorHistory, currentCursor]);
                }}
                className="gap-1 border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950"
              >
                <span>Next Cursor</span>
                <ChevronRight className="size-3.5" />
              </Button>
            </div>
          </div>

          {/* Search & Filters */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setSearchTerm(searchInput);
            }}
            className="grid grid-cols-1 gap-3 lg:grid-cols-12"
          >
            <div className="relative lg:col-span-5">
              <Search className="pointer-events-none absolute left-2.5 top-2 size-4 text-zinc-500" />
              <Input
                aria-label="Search customers by email or name"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search email or name (press Enter)..."
                className="border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950 pl-8 text-xs"
              />
            </div>

            <div className="lg:col-span-3">
              <Select
                value={cityFilter}
                items={CITY_FILTERS}
                onValueChange={(v) => v !== null && setCityFilter(v)}
              >
                <SelectTrigger className="w-full border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="border-zinc-200 bg-white dark:border-white/10 dark:bg-zinc-950">
                  {CITY_FILTERS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center gap-2 lg:col-span-4">
              <Select
                value={consentFilter}
                items={CONSENT_FILTERS}
                onValueChange={(v) => v !== null && setConsentFilter(v)}
              >
                <SelectTrigger className="flex-1 border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="border-zinc-200 bg-white dark:border-white/10 dark:bg-zinc-950">
                  {CONSENT_FILTERS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                type="submit"
                size="sm"
                variant="secondary"
                className="shrink-0 border border-zinc-200 dark:border-white/10 px-3 text-xs"
              >
                Find
              </Button>
            </div>
          </form>
        </CardHeader>

        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="border-zinc-200 dark:border-white/10 hover:bg-transparent">
                <TableHead className="w-20 font-mono text-xs text-zinc-500">ID</TableHead>
                <TableHead className="text-xs text-zinc-500">Profile</TableHead>
                <TableHead className="text-xs text-zinc-500">Location</TableHead>
                <TableHead className="text-right text-xs text-zinc-500">Buy Score</TableHead>
                <TableHead className="text-right text-xs text-zinc-500">Churn Risk</TableHead>
                <TableHead className="text-xs text-zinc-500">Email Consent</TableHead>
                <TableHead className="text-right text-xs text-zinc-500">Timeline</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && !pageData ? (
                Array.from({ length: 10 }).map((_, i) => (
                  <TableRow key={i} className="border-zinc-200 dark:border-white/10">
                    <TableCell colSpan={7}>
                      <Skeleton className="h-6 w-full" />
                    </TableCell>
                  </TableRow>
                ))
              ) : pageData?.customers.length === 0 ? (
                <TableRow className="border-zinc-200 dark:border-white/10">
                  <TableCell colSpan={7} className="h-28 text-center text-sm text-zinc-500">
                    No customers match your search or filter criteria.
                  </TableCell>
                </TableRow>
              ) : (
                pageData?.customers.map((c) => (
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
                      {c.city ?? "—"}, {c.country}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums text-cyan-600 dark:text-cyan-300">
                      {formatScore(c.buy_score)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums text-zinc-600 dark:text-zinc-300">
                      {formatScore(c.churn_risk)}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Switch
                          size="sm"
                          aria-label={`Toggle email consent for customer ${c.id}`}
                          disabled={updatingId === c.id}
                          checked={c.consent_email}
                          onCheckedChange={(checked) => handleToggleSwitch(c, checked)}
                        />
                        {c.consent_email ? (
                          <span className="flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-300">
                            <ShieldCheck className="size-3.5" />
                            <span>Opt-in</span>
                          </span>
                        ) : (
                          <span className="flex items-center gap-1 text-xs text-rose-600 dark:text-rose-300">
                            <ShieldAlert className="size-3.5" />
                            <span>Suppressed</span>
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => void openCustomerTimeline(c)}
                        className="gap-1 text-xs text-zinc-700 dark:text-zinc-300"
                      >
                        <Activity className="size-3.5" />
                        <span>Events</span>
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Consent Revocation AlertDialog */}
      <AlertDialog
        open={revokeTarget !== null}
        onOpenChange={(open) => !open && setRevokeTarget(null)}
      >
        <AlertDialogContent className="border border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-950 text-zinc-950 dark:text-zinc-50">
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke Marketing Consent?</AlertDialogTitle>
            <AlertDialogDescription className="text-xs text-zinc-500 dark:text-zinc-400">
              Opting out{" "}
              <span className="font-mono font-medium">{revokeTarget?.email}</span> will immediately
              suppress their membership in all active campaigns and emit a profile opt-out event.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="border-zinc-200 dark:border-white/10">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (revokeTarget) {
                  void applyConsentChange(revokeTarget, false);
                  setRevokeTarget(null);
                }
              }}
              className="bg-rose-600 text-white hover:bg-rose-500"
            >
              Confirm Opt-Out
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Customer Event Timeline Dialog */}
      <Dialog
        open={selectedCustomer !== null}
        onOpenChange={(open) => !open && setSelectedCustomer(null)}
      >
        <DialogContent className="sm:max-w-2xl border border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-950 text-zinc-950 dark:text-zinc-50">
          <DialogHeader>
            <DialogTitle className="tracking-tight">
              Customer #{selectedCustomer?.id} — Behavioral Event Stream
            </DialogTitle>
            <DialogDescription className="text-xs font-mono text-zinc-500">
              {selectedCustomer?.email} · Buy {formatScore(selectedCustomer?.buy_score)} · Churn{" "}
              {formatScore(selectedCustomer?.churn_risk)}
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 gap-2 rounded-lg border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-900/60 p-3 sm:grid-cols-4">
            <Select
              value={evtType}
              items={EVENT_TYPES}
              onValueChange={(v) => v !== null && setEvtType(v)}
            >
              <SelectTrigger className="w-full border-zinc-200 bg-white dark:border-white/10 dark:bg-zinc-950 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="border-zinc-200 bg-white dark:border-white/10 dark:bg-zinc-950">
                {EVENT_TYPES.map((t) => (
                  <SelectItem key={t.value} value={t.value}>
                    {t.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Input
              aria-label="Event category"
              value={evtCategory}
              onChange={(e) => setEvtCategory(e.target.value)}
              placeholder="Category"
              className="h-8 border-zinc-200 bg-white dark:border-white/10 dark:bg-zinc-950 text-xs"
            />

            <Input
              aria-label="Monetary value"
              type="number"
              min={0}
              disabled={evtType !== "PURCHASE"}
              value={evtAmount}
              onChange={(e) => setEvtAmount(e.target.value)}
              placeholder="Amount ($)"
              className="h-8 border-zinc-200 bg-white dark:border-white/10 dark:bg-zinc-950 font-mono text-xs tabular-nums"
            />

            <Button
              size="sm"
              disabled={ingestingEvent}
              onClick={() => void handleIngestCustomerEvent()}
              className="gap-1.5 border border-zinc-300 bg-zinc-100 text-zinc-900 hover:bg-zinc-200 dark:border-white/15 dark:bg-white/[0.06] dark:text-zinc-100 dark:hover:bg-white/[0.1]"
              variant="outline"
            >
              <Send className="size-3.5" />
              <span>Ingest Event</span>
            </Button>
          </div>

          <div className="max-h-[320px] overflow-y-auto rounded-md border border-zinc-200 dark:border-white/10">
            <Table>
              <TableHeader>
                <TableRow className="border-zinc-200 dark:border-white/10 hover:bg-transparent">
                  <TableHead className="text-xs text-zinc-500">Type</TableHead>
                  <TableHead className="text-xs text-zinc-500">Event Key</TableHead>
                  <TableHead className="text-right text-xs text-zinc-500">Value</TableHead>
                  <TableHead className="text-right text-xs text-zinc-500">Timestamp</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loadingEvents ? (
                  Array.from({ length: 4 }).map((_, i) => (
                    <TableRow key={i} className="border-zinc-200 dark:border-white/10">
                      <TableCell colSpan={4}>
                        <Skeleton className="h-5 w-full" />
                      </TableCell>
                    </TableRow>
                  ))
                ) : customerEvents.length === 0 ? (
                  <TableRow className="border-zinc-200 dark:border-white/10">
                    <TableCell colSpan={4} className="h-24 text-center text-xs text-zinc-500">
                      No recorded events for this customer.
                    </TableCell>
                  </TableRow>
                ) : (
                  customerEvents.map((ev) => (
                    <TableRow key={ev.id} className="border-zinc-200 dark:border-white/10">
                      <TableCell>
                        <Badge
                          variant="outline"
                          className={cn(
                            "font-mono text-[10px]",
                            ev.event_type === "PURCHASE"
                              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                              : "border-zinc-200 dark:border-white/10"
                          )}
                        >
                          {ev.event_type}
                        </Badge>
                      </TableCell>
                      <TableCell className="font-mono text-[11px] text-zinc-500">
                        {ev.event_key}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs tabular-nums">
                        {formatCurrency(ev.monetary_value)}
                      </TableCell>
                      <TableCell className="text-right font-mono text-[11px] tabular-nums text-zinc-500">
                        {formatTimestamp(ev.event_timestamp)}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </DialogContent>
      </Dialog>

      {/* Register Customer Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-md border border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-950 text-zinc-950 dark:text-zinc-50">
          <DialogHeader>
            <DialogTitle className="tracking-tight">Register Customer Profile</DialogTitle>
            <DialogDescription className="text-xs text-zinc-500">
              Creates an operational profile and emits an automatic stream snapshot.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleCreateCustomer(e)} className="space-y-4 pt-2">
            <div className="space-y-1.5">
              <Label htmlFor="cust-email" className="text-xs">
                Email
              </Label>
              <Input
                id="cust-email"
                type="email"
                required
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="aarav.sharma@example.com"
                className="border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-900 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="cust-first" className="text-xs">
                  First Name
                </Label>
                <Input
                  id="cust-first"
                  required
                  value={newFirst}
                  onChange={(e) => setNewFirst(e.target.value)}
                  placeholder="Aarav"
                  className="border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-900 text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cust-last" className="text-xs">
                  Last Name
                </Label>
                <Input
                  id="cust-last"
                  required
                  value={newLast}
                  onChange={(e) => setNewLast(e.target.value)}
                  placeholder="Sharma"
                  className="border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-900 text-sm"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cust-city" className="text-xs">
                City (IN)
              </Label>
              <Input
                id="cust-city"
                value={newCity}
                onChange={(e) => setNewCity(e.target.value)}
                className="border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-900 text-sm"
              />
            </div>
            <div className="flex items-center justify-between rounded-md border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-900/60 px-3 py-2">
              <Label htmlFor="cust-consent" className="text-xs">
                Email Marketing Consent
              </Label>
              <Switch
                id="cust-consent"
                checked={newConsentEmail}
                onCheckedChange={setNewConsentEmail}
              />
            </div>
            <Button
              type="submit"
              disabled={creating}
              className="w-full bg-zinc-950 text-zinc-50 hover:bg-zinc-800 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
            >
              {creating ? "Registering..." : "Create Customer"}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
