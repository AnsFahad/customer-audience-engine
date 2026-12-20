"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import {
  Check,
  Code2,
  Copy,
  CreditCard,
  ExternalLink,
  KeyRound,
  Plus,
  Send,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Trash2,
  Webhook,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ApiError, api } from "@/lib/api";
import type {
  ApiKeyResponse,
  DestinationResponse,
  WorkspaceResponse,
} from "@/lib/types";

const SANDBOX_PUBLIC_KEY = "pk_live_pulsestack_sandbox_public";
const SANDBOX_SECRET_KEY = "sk_live_pulsestack_sandbox_secret";

const PLAN_DETAILS = [
  {
    id: "sandbox",
    label: "Sandbox",
    price: "$0/mo",
    quota: "100k events",
  },
  {
    id: "growth",
    label: "Growth",
    price: "$499/mo",
    quota: "25M events",
  },
  {
    id: "enterprise",
    label: "Enterprise",
    price: "Custom",
    quota: "1B+ events",
  },
] as const;

export default function ConsoleIntegrationsPage() {
  const [workspace, setWorkspace] = useState<WorkspaceResponse | null>(null);
  const [apiKeys, setApiKeys] = useState<ApiKeyResponse[]>([]);
  const [destinations, setDestinations] = useState<DestinationResponse[]>([]);
  const [loading, setLoading] = useState(true);

  // New API Key creation state
  const [newKeyLabel, setNewKeyLabel] = useState("Storefront Web SDK");
  const [newKeyKind, setNewKeyKind] = useState<"publishable" | "secret">("publishable");
  const [creatingKey, setCreatingKey] = useState(false);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<number | null>(null);

  // Plan switching state
  const [switchingPlan, setSwitchingPlan] = useState<string | null>(null);

  // SDK & Webhook test controls
  const [testPubKey, setTestPubKey] = useState(SANDBOX_PUBLIC_KEY);
  const [testSecKey, setTestSecKey] = useState(SANDBOX_SECRET_KEY);
  const [trackEmail, setTrackEmail] = useState("ananya.rao@shopper-demo.in");
  const [trackCity, setTrackCity] = useState("bengaluru");
  const [trackCategory, setTrackCategory] = useState("electronics");
  const [sendingTrack, setSendingTrack] = useState(false);
  const [lastTrackResult, setLastTrackResult] = useState<string | null>(null);

  const [orderEmail, setOrderEmail] = useState("ananya.rao@shopper-demo.in");
  const [orderCategory, setOrderCategory] = useState("electronics");
  const [orderAmount, setOrderAmount] = useState("189.00");
  const [sendingWebhook, setSendingWebhook] = useState(false);
  const [lastWebhookResult, setLastWebhookResult] = useState<string | null>(null);

  // Outbound Destination creation
  const [destName, setDestName] = useState("Braze / Klaviyo Webhook");
  const [destKind, setDestKind] = useState<
    "webhook" | "slack" | "email_resend" | "meta_capi"
  >("webhook");
  const [destEndpoint, setDestEndpoint] = useState(
    "mock://webhook.pulsestack.local/audiences"
  );
  const [creatingDest, setCreatingDest] = useState(false);
  const [deletingDestId, setDeletingDestId] = useState<number | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const refreshAll = async () => {
    const [ws, keys, dests] = await Promise.all([
      api.getActiveWorkspace(),
      api.listApiKeys(),
      api.listDestinations(),
    ]);
    setWorkspace(ws);
    setApiKeys(keys);
    setDestinations(dests);
  };

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const [ws, keys, dests] = await Promise.all([
          api.getActiveWorkspace(),
          api.listApiKeys(),
          api.listDestinations(),
        ]);
        if (!active) return;
        setWorkspace(ws);
        setApiKeys(keys);
        setDestinations(dests);
      } catch (err) {
        if (active) {
          toast.error(err instanceof ApiError ? err.detail : "Failed to load integrations");
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, []);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      toast.success("Copied to clipboard");
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      toast.error("Clipboard copy blocked by browser");
    }
  };

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKeyLabel.trim()) return;
    setCreatingKey(true);
    try {
      const created = await api.createApiKey({
        label: newKeyLabel.trim(),
        kind: newKeyKind,
      });
      if (created.plaintext_key) {
        setRevealedKey(created.plaintext_key);
        if (created.kind === "publishable") {
          setTestPubKey(created.plaintext_key);
        } else {
          setTestSecKey(created.plaintext_key);
        }
      }
      toast.success(`Created ${created.kind} API key`);
      await refreshAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.detail : "Could not create API key");
    } finally {
      setCreatingKey(false);
    }
  };

  const handleRevokeKey = async (keyId: number) => {
    setRevokingId(keyId);
    try {
      await api.revokeApiKey(keyId);
      toast.success("API key revoked");
      await refreshAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.detail : "Failed to revoke key");
    } finally {
      setRevokingId(null);
    }
  };

  const handlePlanChange = async (plan: "sandbox" | "growth" | "enterprise") => {
    setSwitchingPlan(plan);
    try {
      const updated = await api.updateWorkspacePlan(plan);
      setWorkspace(updated);
      toast.success(`Workspace plan updated to ${updated.plan.toUpperCase()}`);
      if (updated.stripe_checkout_url) {
        toast.info("Stripe checkout URL configured on workspace.");
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.detail : "Plan update failed");
    } finally {
      setSwitchingPlan(null);
    }
  };

  const handleSendTestTrack = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendingTrack(true);
    try {
      const res = await api.collectTrackTest(testPubKey.trim(), {
        email: trackEmail.trim(),
        city: trackCity.trim(),
        category: trackCategory.trim(),
        event_type: "VIEW_PRODUCT",
        monetary_value: 0,
        event_payload: {
          category: trackCategory.trim().toLowerCase(),
          product_sku: "PULSE-PRO-X1",
          source: "integrations_simulator",
        },
      });
      setLastTrackResult(
        `Recorded ${res.event_type} · event_id #${res.event_id} · customer #${res.customer_id}`
      );
      toast.success(`SDK event ingested (${res.event_key})`);
      await refreshAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.detail : "SDK track failed");
    } finally {
      setSendingTrack(false);
    }
  };

  const handleSimulateWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendingWebhook(true);
    try {
      const orderId = `ORD-${Date.now().toString().slice(-6)}`;
      const res = await api.webhookOrderTest(testSecKey.trim(), {
        order_id: orderId,
        email: orderEmail.trim(),
        city: trackCity.trim() || "bengaluru",
        category: orderCategory.trim().toLowerCase(),
        total_price: Number(orderAmount) || 99.0,
        currency: "USD",
      });
      setLastWebhookResult(
        `Order ${orderId} · PURCHASE #${res.event_id} · customer #${res.customer_id}`
      );
      toast.success(`Checkout webhook ingested for ${orderId}`);
      await refreshAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.detail : "Webhook failed");
    } finally {
      setSendingWebhook(false);
    }
  };

  const handleCreateDestination = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!destName.trim() || !destEndpoint.trim()) return;
    setCreatingDest(true);
    try {
      const created = await api.createDestination({
        name: destName.trim(),
        kind: destKind,
        endpoint_url: destEndpoint.trim(),
      });
      toast.success(`Destination "${created.name}" registered`);
      await refreshAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.detail : "Failed to create destination");
    } finally {
      setCreatingDest(false);
    }
  };

  const handleDeleteDestination = async (id: number) => {
    setDeletingDestId(id);
    try {
      await api.deleteDestination(id);
      toast.success("Destination removed");
      await refreshAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.detail : "Delete failed");
    } finally {
      setDeletingDestId(null);
    }
  };

  const sdkSnippet = useMemo(() => {
    const key = testPubKey.trim() || SANDBOX_PUBLIC_KEY;
    const origin =
      typeof window !== "undefined" ? window.location.origin : "https://your-domain.com";
    return `<script src="${origin}/api/v1/sdk.js" data-write-key="${key}"></script>
<script>
  window.PulseStack?.track("VIEW_PRODUCT", {
    email: "${trackEmail}",
    city: "${trackCity}",
    category: "${trackCategory}",
    product_sku: "PULSE-PRO-X1"
  });
</script>`;
  }, [testPubKey, trackEmail, trackCity, trackCategory]);

  const quotaRatio = useMemo(() => {
    if (!workspace || !workspace.monthly_event_quota) return 0;
    return Math.min(100, (workspace.events_recorded / workspace.monthly_event_quota) * 100);
  }, [workspace]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Integrations, SDK & Billing
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            API keys, tracking SDK, webhooks, and outbound connectors.
          </p>
        </div>

        <Button
          nativeButton={false}
          render={<Link href="/console/campaigns" />}
          variant="outline"
          size="sm"
          className="gap-1.5 border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-900"
        >
          <Send className="h-3.5 w-3.5 text-zinc-600 dark:text-zinc-400" />
          <span>Sync Campaigns</span>
        </Button>
      </div>

      {/* Top Row: Workspace Quota & Scoped API Keys */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <Card className="border-zinc-200 bg-white/95 dark:border-white/[0.08] dark:bg-[#11151d]/80 backdrop-blur-sm lg:col-span-5">
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-base tracking-tight">
                  <CreditCard className="h-4 w-4 text-zinc-600 dark:text-zinc-400" />
                  Workspace Plan & Metering
                </CardTitle>
                {workspace && (
                  <Badge
                    variant="outline"
                    className="border-emerald-500/30 bg-emerald-500/10 font-mono text-[11px] uppercase tracking-wider text-emerald-700 dark:text-emerald-300"
                  >
                    {workspace.plan}
                  </Badge>
                )}
              </div>
              <CardDescription>
                Event quota usage and billing plan.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {loading || !workspace ? (
                <div className="space-y-3">
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-20 w-full" />
                </div>
              ) : (
                <>
                  <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-3.5 dark:border-white/10 dark:bg-zinc-950/70">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                          {workspace.name}
                        </p>
                        <p className="font-mono text-xs text-zinc-500">
                          {workspace.owner_email} · slug:{workspace.slug}
                        </p>
                      </div>
                    </div>
                    <div className="mt-3 space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-zinc-500">Monthly Event Quota</span>
                        <span className="font-mono font-medium tabular-nums text-zinc-900 dark:text-zinc-200">
                          {workspace.events_recorded.toLocaleString()} /{" "}
                          {workspace.monthly_event_quota.toLocaleString()} (
                          {quotaRatio.toFixed(2)}%)
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                        <div
                          className="h-full rounded-full bg-zinc-700 dark:bg-zinc-300/80 transition-all"
                          style={{ width: `${Math.max(2, quotaRatio)}%` }}
                        />
                      </div>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2 border-t border-zinc-200 pt-3 text-xs dark:border-white/10">
                      <div>
                        <span className="text-zinc-500">Profiles:</span>{" "}
                        <span className="font-mono font-medium tabular-nums">
                          {workspace.customers_total.toLocaleString()}
                        </span>
                      </div>
                      <div>
                        <span className="text-zinc-500">Campaigns:</span>{" "}
                        <span className="font-mono font-medium tabular-nums">
                          {workspace.campaigns_total.toLocaleString()}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label className="text-xs text-zinc-500">Switch / Upgrade Billing Plan</Label>
                    <div className="grid grid-cols-3 gap-2">
                      {PLAN_DETAILS.map((tier) => {
                        const isActive = workspace.plan === tier.id;
                        return (
                          <button
                            key={tier.id}
                            type="button"
                            disabled={isActive || switchingPlan !== null}
                            onClick={() => void handlePlanChange(tier.id)}
                            className={`rounded-lg border p-2.5 text-left transition-colors ${
                              isActive
                                ? "border-zinc-400 bg-zinc-100 dark:border-white/25 dark:bg-white/[0.07]"
                                : "border-zinc-200 bg-zinc-50 hover:border-zinc-300 dark:border-white/10 dark:bg-zinc-950/60 dark:hover:border-white/25"
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-semibold">{tier.label}</span>
                              {isActive && (
                                <Check className="h-3.5 w-3.5 text-zinc-900 dark:text-zinc-200" />
                              )}
                            </div>
                            <p className="mt-1 font-mono text-xs font-medium tabular-nums text-zinc-900 dark:text-zinc-100">
                              {tier.price}
                            </p>
                            <p className="text-[10px] text-zinc-500">{tier.quota}</p>
                          </button>
                        );
                      })}
                    </div>
                    {workspace.stripe_checkout_url && (
                      <a
                        href={workspace.stripe_checkout_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-zinc-700 hover:underline dark:text-zinc-300"
                      >
                        Open Stripe Billing Portal <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          <Card className="border-zinc-200 bg-white/95 dark:border-white/[0.08] dark:bg-[#11151d]/80 backdrop-blur-sm lg:col-span-7">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base tracking-tight">
                <KeyRound className="h-4 w-4 text-zinc-600 dark:text-zinc-400" />
                Scoped API Keys
              </CardTitle>
              <CardDescription>
                Publishable keys for browser SDK; secret keys for server webhooks.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <form
                onSubmit={handleCreateKey}
                className="flex flex-col gap-2.5 sm:flex-row sm:items-end"
              >
                <div className="flex-1 space-y-1">
                  <Label htmlFor="key-label" className="text-xs text-zinc-500">
                    Key Label
                  </Label>
                  <Input
                    id="key-label"
                    value={newKeyLabel}
                    onChange={(e) => setNewKeyLabel(e.target.value)}
                    placeholder="e.g. Storefront Production SDK"
                    className="h-9 border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950"
                  />
                </div>
                <div className="w-full space-y-1 sm:w-44">
                  <Label className="text-xs text-zinc-500">Scope</Label>
                  <Select
                    value={newKeyKind}
                    onValueChange={(v) =>
                      v && setNewKeyKind(v === "secret" ? "secret" : "publishable")
                    }
                  >
                    <SelectTrigger className="h-9 border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="publishable">Publishable (pk_live)</SelectItem>
                      <SelectItem value="secret">Secret (sk_live)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <Button type="submit" size="sm" disabled={creatingKey} className="h-9 gap-1.5">
                  <Plus className="h-3.5 w-3.5" />
                  {creatingKey ? "Generating..." : "Issue Key"}
                </Button>
              </form>

              {revealedKey && (
                <motion.div
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs"
                >
                  <div>
                    <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                      Save your new API key now (shown once):
                    </span>
                    <code className="ml-2 font-mono text-zinc-900 dark:text-zinc-100">
                      {revealedKey}
                    </code>
                  </div>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => void handleCopy("revealed", revealedKey)}
                    className="gap-1"
                  >
                    {copiedId === "revealed" ? (
                      <Check className="h-3 w-3" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    Copy
                  </Button>
                </motion.div>
              )}

              {workspace?.slug === "sandbox-default" && (
                <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-2.5 text-xs text-zinc-600 dark:border-white/10 dark:bg-zinc-950/60 dark:text-zinc-400">
                  Sandbox test keys pre-seeded:{" "}
                  <code className="font-mono text-cyan-700 dark:text-cyan-300">
                    {SANDBOX_PUBLIC_KEY}
                  </code>{" "}
                  and{" "}
                  <code className="font-mono text-violet-700 dark:text-violet-300">
                    {SANDBOX_SECRET_KEY}
                  </code>
                </div>
              )}

              <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-white/10">
                <Table>
                  <TableHeader>
                    <TableRow className="border-zinc-200 dark:border-white/10">
                      <TableHead>Label</TableHead>
                      <TableHead>Scope</TableHead>
                      <TableHead>Prefix</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {apiKeys.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={5} className="text-center text-xs text-zinc-500">
                          No API keys yet. Issue one above to get started.
                        </TableCell>
                      </TableRow>
                    ) : (
                      apiKeys.map((k) => (
                        <TableRow key={k.id} className="border-zinc-200 dark:border-white/10">
                          <TableCell className="text-xs font-medium">{k.label}</TableCell>
                          <TableCell>
                            <Badge variant="outline" className="font-mono text-[10px]">
                              {k.kind}
                            </Badge>
                          </TableCell>
                          <TableCell className="font-mono text-xs text-zinc-500">
                            {k.key_prefix}•••
                          </TableCell>
                          <TableCell>
                            <Badge
                              variant="outline"
                              className={
                                k.is_active
                                  ? "border-emerald-500/30 bg-emerald-500/10 text-[10px] text-emerald-700 dark:text-emerald-300"
                                  : "border-zinc-300 text-[10px] text-zinc-500 dark:border-white/10"
                              }
                            >
                              {k.is_active ? "active" : "revoked"}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right">
                            {k.is_active && (
                              <Button
                                type="button"
                                size="xs"
                                variant="ghost"
                                disabled={revokingId === k.id}
                                onClick={() => void handleRevokeKey(k.id)}
                                className="text-rose-600 hover:text-rose-500 dark:text-rose-400"
                              >
                                {revokingId === k.id ? "Revoking..." : "Revoke"}
                              </Button>
                            )}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Middle Row: 3-line JS SDK + Webhook Simulator */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Card className="border-zinc-200 bg-white/95 dark:border-white/[0.08] dark:bg-[#11151d]/80 backdrop-blur-sm">
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-base tracking-tight">
                  <Code2 className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
                  Website Tracking SDK
                </CardTitle>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => void handleCopy("sdk", sdkSnippet)}
                  className="gap-1"
                >
                  {copiedId === "sdk" ? (
                    <Check className="h-3 w-3" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  Copy Snippet
                </Button>
              </div>
              <CardDescription>
                Embed to track page views, carts, and user traits.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <pre className="overflow-x-auto rounded-lg border border-zinc-200 bg-zinc-950 p-3 font-mono text-[11px] leading-relaxed text-zinc-100 dark:border-white/10">
                {sdkSnippet}
              </pre>

              <form onSubmit={handleSendTestTrack} className="space-y-3 border-t border-zinc-200 pt-3 dark:border-white/10">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label className="text-xs text-zinc-500">Publishable Key</Label>
                    <Input
                      value={testPubKey}
                      onChange={(e) => setTestPubKey(e.target.value)}
                      className="h-8 font-mono text-xs border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs text-zinc-500">Visitor Email</Label>
                    <Input
                      value={trackEmail}
                      onChange={(e) => setTrackEmail(e.target.value)}
                      className="h-8 text-xs border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs text-zinc-500">City</Label>
                    <Input
                      value={trackCity}
                      onChange={(e) => setTrackCity(e.target.value)}
                      className="h-8 text-xs border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs text-zinc-500">Category</Label>
                    <Input
                      value={trackCategory}
                      onChange={(e) => setTrackCategory(e.target.value)}
                      className="h-8 text-xs border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Button type="submit" size="sm" disabled={sendingTrack} className="gap-1.5">
                    <Sparkles className="h-3.5 w-3.5" />
                    {sendingTrack ? "Tracking..." : "Send Test Browser Event"}
                  </Button>
                  {lastTrackResult && (
                    <span className="font-mono text-xs text-emerald-600 dark:text-emerald-400">
                      {lastTrackResult}
                    </span>
                  )}
                </div>
              </form>
            </CardContent>
          </Card>

          <Card className="border-zinc-200 bg-white/95 dark:border-white/[0.08] dark:bg-[#11151d]/80 backdrop-blur-sm">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base tracking-tight">
                <ShoppingBag className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                Order Webhook
              </CardTitle>
              <CardDescription>
                Idempotent checkout webhook for Shopify, Stripe, or WooCommerce.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="rounded-lg border border-zinc-200 bg-zinc-950 p-3 font-mono text-[11px] leading-relaxed text-zinc-100 dark:border-white/10">
                {`POST /api/v1/webhooks/ecommerce
X-API-Key: ${testSecKey || SANDBOX_SECRET_KEY}
{
  "order_id": "ORD-882410",
  "email": "${orderEmail}",
  "category": "${orderCategory}",
  "total_price": ${Number(orderAmount) || 189},
  "currency": "USD"
}`}
              </div>

              <form onSubmit={handleSimulateWebhook} className="space-y-3 border-t border-zinc-200 pt-3 dark:border-white/10">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label className="text-xs text-zinc-500">Secret Key</Label>
                    <Input
                      value={testSecKey}
                      onChange={(e) => setTestSecKey(e.target.value)}
                      className="h-8 font-mono text-xs border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs text-zinc-500">Buyer Email</Label>
                    <Input
                      value={orderEmail}
                      onChange={(e) => setOrderEmail(e.target.value)}
                      className="h-8 text-xs border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs text-zinc-500">Product Category</Label>
                    <Input
                      value={orderCategory}
                      onChange={(e) => setOrderCategory(e.target.value)}
                      className="h-8 text-xs border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs text-zinc-500">Order Total (USD)</Label>
                    <Input
                      type="number"
                      step="0.01"
                      value={orderAmount}
                      onChange={(e) => setOrderAmount(e.target.value)}
                      className="h-8 font-mono text-xs tabular-nums border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Button
                    type="submit"
                    size="sm"
                    variant="outline"
                    disabled={sendingWebhook}
                    className="gap-1.5 border-emerald-500/30 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {sendingWebhook ? "Sending..." : "Simulate Checkout Webhook"}
                  </Button>
                  {lastWebhookResult && (
                    <span className="font-mono text-xs text-emerald-600 dark:text-emerald-400">
                      {lastWebhookResult}
                    </span>
                  )}
                </div>
              </form>
            </CardContent>
          </Card>
        </div>

        {/* Bottom Row: Outbound Activation Destinations */}
        <Card className="border-zinc-200 bg-white/95 dark:border-white/[0.08] dark:bg-[#11151d]/80 backdrop-blur-sm">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2 text-base tracking-tight">
                  <Webhook className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                  Outbound Destinations
                </CardTitle>
                <CardDescription>
                  Sync qualified audiences to webhooks. Opted-out profiles are skipped automatically.
                </CardDescription>
              </div>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => {
                  setDestName("Sandbox Marketing Webhook");
                  setDestKind("webhook");
                  setDestEndpoint("mock://webhook.pulsestack.local/audiences");
                }}
              >
                Fill Sandbox Webhook
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <form
              onSubmit={handleCreateDestination}
              className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12 lg:items-end"
            >
              <div className="space-y-1 lg:col-span-3">
                <Label className="text-xs text-zinc-500">Destination Name</Label>
                <Input
                  value={destName}
                  onChange={(e) => setDestName(e.target.value)}
                  placeholder="Klaviyo Cart Recovery"
                  className="h-9 border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950"
                />
              </div>
              <div className="space-y-1 lg:col-span-3">
                <Label className="text-xs text-zinc-500">Connector Type</Label>
                <Select
                  value={destKind}
                  onValueChange={(v) => {
                    if (
                      v === "webhook" ||
                      v === "slack" ||
                      v === "email_resend" ||
                      v === "meta_capi"
                    ) {
                      setDestKind(v);
                    }
                  }}
                >
                  <SelectTrigger className="h-9 border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="webhook">HTTPS Webhook</SelectItem>
                    <SelectItem value="slack">Slack Channel Webhook</SelectItem>
                    <SelectItem value="email_resend">Email Broadcast (Resend)</SelectItem>
                    <SelectItem value="meta_capi">Meta Conversions API</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1 sm:col-span-2 lg:col-span-4">
                <Label className="text-xs text-zinc-500">Endpoint URL / Target</Label>
                <Input
                  value={destEndpoint}
                  onChange={(e) => setDestEndpoint(e.target.value)}
                  placeholder="https://... or mock://webhook.pulsestack.local/audiences"
                  className="h-9 font-mono text-xs border-zinc-200 bg-zinc-50 dark:border-white/10 dark:bg-zinc-950"
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-2">
                <Button type="submit" size="sm" disabled={creatingDest} className="h-9 w-full gap-1">
                  <Plus className="h-3.5 w-3.5" />
                  {creatingDest ? "Adding..." : "Add Connector"}
                </Button>
              </div>
            </form>

            <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-white/10">
              <Table>
                <TableHeader>
                  <TableRow className="border-zinc-200 dark:border-white/10">
                    <TableHead>ID</TableHead>
                    <TableHead>Destination</TableHead>
                    <TableHead>Kind</TableHead>
                    <TableHead>Endpoint</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {destinations.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className="text-center text-xs text-zinc-500">
                        No outbound destinations configured yet.
                      </TableCell>
                    </TableRow>
                  ) : (
                    destinations.map((d) => (
                      <TableRow key={d.id} className="border-zinc-200 dark:border-white/10">
                        <TableCell className="font-mono text-xs tabular-nums text-zinc-500">
                          #{d.id}
                        </TableCell>
                        <TableCell className="text-xs font-medium">{d.name}</TableCell>
                        <TableCell>
                          <Badge variant="outline" className="font-mono text-[10px]">
                            {d.kind}
                          </Badge>
                        </TableCell>
                        <TableCell className="max-w-xs truncate font-mono text-xs text-zinc-500">
                          {d.endpoint_url}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant="outline"
                            className="border-emerald-500/30 bg-emerald-500/10 text-[10px] text-emerald-700 dark:text-emerald-300"
                          >
                            {d.is_active ? "connected" : "paused"}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            disabled={deletingDestId === d.id}
                            onClick={() => void handleDeleteDestination(d.id)}
                            className="text-rose-600 hover:text-rose-500 dark:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
    </div>
  );
}
