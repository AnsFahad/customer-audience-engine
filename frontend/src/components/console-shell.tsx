"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion, useReducedMotion } from "framer-motion";
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  Database,
  Filter,
  KeyRound,
  LogIn,
  LogOut,
  Megaphone,
  RefreshCw,
  Terminal,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "cn";
import { api, getStoredToken, setStoredToken } from "@/lib/api";
import type { HealthResponse, WorkspaceResponse } from "@/lib/types";
import { formatDurationMs, formatNumber } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useConsoleMode } from "@/components/console-context";
import { ThemeToggle } from "@/components/theme-toggle";

interface NavItem {
  href: string;
  label: string;
  businessHint: string;
  techHint: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  {
    href: "/console",
    label: "Audience Builder",
    businessHint: "Segments & Reach",
    techHint: "PG 16 + Redis Cache",
    icon: Filter,
  },
  {
    href: "/console/campaigns",
    label: "Campaigns",
    businessHint: "Active & Paused",
    techHint: "Materialized Jobs",
    icon: Megaphone,
  },
  {
    href: "/console/realtime",
    label: "Live Funnels",
    businessHint: "Streaming Behavior",
    techHint: "Redpanda + Pinot",
    icon: Activity,
  },
  {
    href: "/console/warehouse",
    label: "Propensity & RFM",
    businessHint: "Scores & Cohorts",
    techHint: "DuckDB / Snowflake",
    icon: Database,
  },
  {
    href: "/console/customers",
    label: "Customer Directory",
    businessHint: "Consent & Profiles",
    techHint: "Cursor + Events",
    icon: Users,
  },
  {
    href: "/console/integrations",
    label: "Integrations & Keys",
    businessHint: "SDK, Keys & Billing",
    techHint: "SDK + Destinations",
    icon: KeyRound,
  },
];

function StatusDot({ state }: { state: "healthy" | "degraded" | "disabled" }) {
  return (
    <span
      className={cn(
        "inline-block size-2 rounded-full",
        state === "healthy" && "bg-emerald-500 dark:bg-emerald-400",
        state === "degraded" && "bg-rose-500 dark:bg-rose-400",
        state === "disabled" && "bg-zinc-400 dark:bg-zinc-600"
      )}
    />
  );
}

export function BrandMark({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 32 32"
      fill="none"
      className={cn("size-7 shrink-0", className)}
      aria-hidden="true"
    >
      <rect width="32" height="32" rx="8" fill="#09090B" />
      <rect
        x="0.75"
        y="0.75"
        width="30.5"
        height="30.5"
        rx="7.25"
        stroke="white"
        strokeOpacity="0.16"
      />
      <path
        d="M16 6L25 11.2V20.8L16 26L7 20.8V11.2L16 6Z"
        stroke="#22D3EE"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path
        d="M16 6V16M16 16L25 11.2M16 16L7 11.2M16 16V26"
        stroke="#A78BFA"
        strokeOpacity="0.85"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <circle cx="16" cy="16" r="2.2" fill="#22D3EE" />
    </svg>
  );
}

export function ConsoleShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const shouldReduceMotion = useReducedMotion();
  const { devTelemetry, setDevTelemetry } = useConsoleMode();
  const [collapsed, setCollapsed] = useState(false);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [workspace, setWorkspace] = useState<WorkspaceResponse | null>(null);
  const [hasToken, setHasToken] = useState(false);

  const loadWorkspace = useCallback(async () => {
    try {
      const ws = await api.getActiveWorkspace();
      setWorkspace(ws);
      setHasToken(Boolean(getStoredToken()));
    } catch {
      // Non-fatal in sandbox mode
    }
  }, []);

  const loadHealth = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await api.getHealth();
      setHealth(res);
      setHealthError(null);
    } catch (err) {
      setHealthError(err instanceof Error ? err.message : "Backend unreachable");
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const syncHealth = async () => {
      try {
        const res = await api.getHealth();
        if (active) {
          setHealth(res);
          setHealthError(null);
        }
      } catch (err) {
        if (active) {
          setHealthError(err instanceof Error ? err.message : "Backend unreachable");
        }
      }
    };
    void syncHealth();
    void (async () => {
      try {
        const ws = await api.getActiveWorkspace();
        if (active) {
          setWorkspace(ws);
          setHasToken(Boolean(getStoredToken()));
        }
      } catch {
        // Non-fatal if auth is locked before login
      }
    })();
    const timer = window.setInterval(() => {
      void syncHealth();
    }, 10_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const dbConnected = health?.subsystems?.database?.status === "connected";
  const redisStatus = health?.subsystems?.redis?.status;
  const pinotInfo = health?.subsystems?.pinot;
  const warehouseMode = health?.subsystems?.warehouse?.mode ?? "local_parquet";

  return (
    <div className="flex min-h-screen flex-col bg-zinc-50 text-zinc-950 dark:bg-zinc-950 dark:text-zinc-50 transition-colors">
      {/* Top 56px Command Chrome */}
      <header className="sticky top-0 z-40 flex h-14 items-center justify-between gap-4 border-b border-zinc-200 dark:border-white/10 bg-white/90 dark:bg-zinc-950/90 px-4 backdrop-blur-md">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            href="/"
            className="flex items-center gap-2.5 min-w-0 rounded-md focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-cyan-500/60"
          >
            <BrandMark />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="truncate text-sm font-semibold tracking-tight">
                  PulseStack CDP
                </span>
                <Badge
                  variant="outline"
                  className="hidden border-cyan-500/30 bg-cyan-500/10 font-mono text-[10px] uppercase tracking-wider text-cyan-700 dark:text-cyan-300 sm:inline-flex"
                >
                  Console
                </Badge>
                {workspace && (
                  <Link
                    href="/console/integrations"
                    className="hidden items-center gap-1.5 rounded-md border border-zinc-200 bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-700 transition-colors hover:border-zinc-300 dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-white/20 lg:inline-flex"
                  >
                    <span className="max-w-[140px] truncate">{workspace.name}</span>
                    <span className="font-mono text-[10px] uppercase text-cyan-600 dark:text-cyan-400">
                      {workspace.plan}
                    </span>
                  </Link>
                )}
              </div>
            </div>
          </Link>
        </div>

        {/* Right Controls: Dev Telemetry + Health + Theme Toggle + Refresh */}
        <div className="flex items-center gap-2 overflow-x-auto">
          <div className="flex items-center gap-2 rounded-md border border-zinc-200 dark:border-white/10 bg-zinc-100 dark:bg-zinc-900/70 px-2.5 py-1">
            <Terminal className="size-3.5 text-zinc-500 dark:text-zinc-400" />
            <span className="hidden text-xs text-zinc-700 dark:text-zinc-300 sm:inline">
              Dev Telemetry
            </span>
            <Switch
              size="sm"
              aria-label="Toggle developer telemetry annotations"
              checked={devTelemetry}
              onCheckedChange={setDevTelemetry}
            />
          </div>

          {healthError ? (
            <div className="flex items-center gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-xs text-rose-700 dark:text-rose-300">
              <StatusDot state="degraded" />
              <span className="truncate max-w-[160px]">{healthError}</span>
            </div>
          ) : (
            <div className="hidden items-center gap-2 md:flex">
              <div className="flex items-center gap-2 rounded-md border border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-900/60 px-2.5 py-1 text-xs">
                <StatusDot state={dbConnected ? "healthy" : "degraded"} />
                <span className="text-zinc-500 dark:text-zinc-400">Core DB</span>
                <span className="font-mono font-medium">
                  {dbConnected ? "Online" : "..."}
                </span>
              </div>

              {devTelemetry && (
                <div className="flex items-center gap-2 rounded-md border border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-900/60 px-2.5 py-1 text-xs">
                  <StatusDot
                    state={
                      redisStatus === "connected"
                        ? "healthy"
                        : redisStatus === "unreachable"
                          ? "degraded"
                          : "disabled"
                    }
                  />
                  <span className="text-zinc-500 dark:text-zinc-400">Redis</span>
                  <span className="font-mono">{redisStatus ?? "off"}</span>
                </div>
              )}

              <Tooltip>
                <TooltipTrigger
                  render={
                    <div className="flex cursor-default items-center gap-2 rounded-md border border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-900/60 px-2.5 py-1 text-xs" />
                  }
                >
                  <StatusDot
                    state={
                      pinotInfo?.status === "connected"
                        ? "healthy"
                        : pinotInfo?.status === "unreachable"
                          ? "degraded"
                          : "disabled"
                    }
                  />
                  <span className="text-zinc-500 dark:text-zinc-400">Stream</span>
                  <span className="font-mono tabular-nums font-medium">
                    {pinotInfo?.status === "connected"
                      ? `Age ${formatDurationMs(pinotInfo.ingestion_lag_ms)}`
                      : (pinotInfo?.status ?? "off")}
                  </span>
                </TooltipTrigger>
                <TooltipContent>
                  Time since last event in Pinot ({formatNumber(pinotInfo?.ingestion_lag_ms)} ms)
                </TooltipContent>
              </Tooltip>

              {devTelemetry && (
                <div className="flex items-center gap-2 rounded-md border border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-900/60 px-2.5 py-1 text-xs">
                  <span className="inline-block size-2 rounded-full bg-violet-500" />
                  <span className="text-zinc-500 dark:text-zinc-400">Warehouse</span>
                  <span className="font-mono">{warehouseMode}</span>
                </div>
              )}
            </div>
          )}

          <ThemeToggle />

          {hasToken ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setStoredToken(null);
                setHasToken(false);
                toast.success("Signed out back to sandbox workspace");
                void loadWorkspace();
              }}
              className="h-8 gap-1.5 border-zinc-200 bg-white px-2.5 text-xs text-zinc-700 hover:bg-zinc-100 dark:border-white/10 dark:bg-zinc-900/60 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              <LogOut className="size-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </Button>
          ) : (
            <Button
              nativeButton={false}
              render={<Link href="/login" />}
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 border-zinc-200 bg-white px-2.5 text-xs text-zinc-700 hover:bg-zinc-100 dark:border-white/10 dark:bg-zinc-900/60 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              <LogIn className="size-3.5" />
              <span className="hidden sm:inline">Sign In</span>
            </Button>
          )}

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label="Refresh workspace health"
                  onClick={() => void loadHealth()}
                  className="border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-white/10 dark:bg-zinc-900/60 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-50"
                />
              }
            >
              <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} />
            </TooltipTrigger>
            <TooltipContent>Refresh cluster status</TooltipContent>
          </Tooltip>
        </div>
      </header>

      {/* Mobile Nav Strip */}
      <nav className="flex items-center gap-1 overflow-x-auto border-b border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-950 px-4 py-2 md:hidden">
        {NAV_ITEMS.map((item) => {
          const active = pathname === item.href;
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex shrink-0 items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-cyan-500/60",
                active
                  ? "border border-zinc-200 bg-zinc-100 text-zinc-950 dark:border-white/15 dark:bg-zinc-900 dark:text-zinc-50"
                  : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900/50 dark:hover:text-zinc-200"
              )}
            >
              <Icon className="size-3.5" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      {/* Workspace Split */}
      <div className="flex flex-1 min-h-0">
        <aside
          className={cn(
            "sticky top-14 hidden h-[calc(100vh-3.5rem)] shrink-0 flex-col justify-between overflow-y-auto border-r border-zinc-200 dark:border-white/10 bg-white/80 dark:bg-zinc-950/60 pb-10 transition-all duration-200 md:flex",
            collapsed ? "w-16" : "w-60"
          )}
        >
          <div className="flex flex-col gap-1 p-3">
            <div className="mb-2 flex items-center justify-between px-2">
              {!collapsed && (
                <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                  Workspace
                </span>
              )}
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                onClick={() => setCollapsed((c) => !c)}
                className="ml-auto text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100"
              >
                {collapsed ? (
                  <ChevronRight className="size-3.5" />
                ) : (
                  <ChevronLeft className="size-3.5" />
                )}
              </Button>
            </div>

            {NAV_ITEMS.map((item) => {
              const active = pathname === item.href;
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "group flex items-center gap-3 rounded-md border px-2.5 py-2 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-cyan-500/60",
                    active
                      ? "border-zinc-200 bg-zinc-100 text-zinc-950 dark:border-white/15 dark:bg-zinc-900 dark:text-zinc-50"
                      : "border-transparent text-zinc-600 hover:border-zinc-200 hover:bg-zinc-100/70 dark:text-zinc-400 dark:hover:border-white/10 dark:hover:bg-zinc-900/50 dark:hover:text-zinc-200"
                  )}
                >
                  <Icon
                    className={cn(
                      "size-4 shrink-0",
                      active
                        ? "text-cyan-600 dark:text-cyan-400"
                        : "text-zinc-500 group-hover:text-zinc-700 dark:group-hover:text-zinc-300"
                    )}
                  />
                  {!collapsed && (
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium leading-tight">
                        {item.label}
                      </div>
                      <div className="truncate text-[11px] text-zinc-500">
                        {devTelemetry ? item.techHint : item.businessHint}
                      </div>
                    </div>
                  )}
                </Link>
              );
            })}
          </div>

          {!collapsed && (
            <div className="m-3 rounded-lg border border-zinc-200 dark:border-white/10 bg-zinc-50 dark:bg-zinc-900/40 p-3">
              <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                <span>{devTelemetry ? "Engine Topology" : "Platform Status"}</span>
                <span className="size-1.5 rounded-full bg-emerald-500" />
              </div>
              <div className="mt-2 space-y-1.5 font-mono text-[11px] text-zinc-600 dark:text-zinc-400">
                <div className="flex justify-between">
                  <span>{devTelemetry ? "Hot OLTP" : "Compliance"}</span>
                  <span className="text-emerald-600 dark:text-emerald-400">
                    {devTelemetry ? "PgBouncer" : "GDPR Active"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>{devTelemetry ? "Cache Layer" : "Preview Speed"}</span>
                  <span className="text-amber-600 dark:text-amber-400">
                    {devTelemetry ? "Redis 7" : "Sub-5ms"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>{devTelemetry ? "Stream OLAP" : "Funnel Engine"}</span>
                  <span className="text-cyan-600 dark:text-cyan-400">
                    {devTelemetry ? "Pinot 1.2" : "Live Stream"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>{devTelemetry ? "Archive Mode" : "ML Scoring"}</span>
                  <span className="text-violet-600 dark:text-violet-400">{warehouseMode}</span>
                </div>
              </div>
            </div>
          )}
        </aside>

        <main className="min-w-0 flex-1 p-4 md:p-6">
          <motion.div
            key={pathname}
            initial={shouldReduceMotion ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="mx-auto max-w-7xl space-y-6"
          >
            {children}
          </motion.div>
        </main>
      </div>
    </div>
  );
}
