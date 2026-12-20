"use client";

import React, { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Layers, Radio, ShieldCheck } from "lucide-react";
import { cn } from "cn";
import type { TopologyTier } from "@/components/hero-topology-3d-canvas";
import { LivePulseDot } from "@/components/live-telemetry";

const TIER_META: Record<
  TopologyTier,
  {
    label: string;
    engine: string;
    metric: string;
    caption: string;
    icon: React.ComponentType<{ className?: string }>;
  }
> = {
  stream: {
    label: "1. Event Stream",
    engine: "Redpanda + Pinot",
    metric: "19 ms OLAP p50",
    caption: "Live views, carts, checkouts & Theta Sketch reach",
    icon: Radio,
  },
  segment: {
    label: "2. Hot Segments",
    engine: "Postgres 16 + Redis",
    metric: "2.54 ms cache HIT",
    caption: "Partitioned SQL + atomic GDPR opt-out suppression",
    icon: ShieldCheck,
  },
  warehouse: {
    label: "3. Cold Archive",
    engine: "DuckDB / Snowflake",
    metric: "14.74x ZSTD Parquet",
    caption: "Batch propensity ML & UNNEST Reverse-ETL writeback",
    icon: Layers,
  },
};

export function HeroTopologyFallback2D({
  activeTier,
  onSelectTier,
}: {
  activeTier: TopologyTier;
  onSelectTier: (tier: TopologyTier) => void;
}) {
  return (
    <div className="relative flex h-full w-full flex-col justify-center gap-2.5 px-4 pt-12 pb-4">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_40%,rgba(129,140,248,0.14),transparent_65%)]" />
      {(["stream", "segment", "warehouse"] as const).map((tier, idx) => {
        const meta = TIER_META[tier];
        const Icon = meta.icon;
        const active = activeTier === tier;
        return (
          <button
            key={tier}
            type="button"
            onClick={() => onSelectTier(tier)}
            className={cn(
              "relative z-10 flex w-full items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-all cursor-pointer backdrop-blur-md",
              active
                ? "border-indigo-400/45 bg-indigo-500/[0.12] dark:border-indigo-400/45 dark:bg-indigo-400/[0.12]"
                : "border-zinc-200 bg-white/80 hover:border-zinc-300 dark:border-white/[0.08] dark:bg-[#11151d]/75 dark:hover:border-white/20"
            )}
          >
            <div
              className={cn(
                "flex size-8 shrink-0 items-center justify-center rounded-lg border",
                active
                  ? "border-indigo-400/40 bg-indigo-500/15 text-indigo-600 dark:text-indigo-200"
                  : "border-zinc-200 bg-zinc-100 text-zinc-600 dark:border-white/10 dark:bg-[#090b10] dark:text-slate-400"
              )}
            >
              <Icon className="size-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-semibold tracking-tight">{meta.label}</span>
                <span
                  className={cn(
                    "shrink-0 rounded-md px-2 py-0.5 font-mono text-[10px] tabular-nums whitespace-nowrap",
                    idx === 1
                      ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      : idx === 0
                        ? "bg-sky-500/10 text-sky-700 dark:text-sky-300"
                        : "bg-indigo-500/10 text-indigo-700 dark:text-indigo-200"
                  )}
                >
                  {meta.metric}
                </span>
              </div>
              <p className="mt-0.5 truncate text-[11px] text-zinc-600 dark:text-slate-400">
                <span className="font-mono text-[10px] text-zinc-500 dark:text-slate-300">
                  {meta.engine}
                </span>
                {" · "}
                {meta.caption}
              </p>
            </div>
          </button>
        );
      })}
    </div>
  );
}

const LazyHeroTopology3DCanvas = dynamic(
  () => import("@/components/hero-topology-3d-canvas"),
  {
    ssr: false,
  }
);

export function HeroTopologyStage({
  dbOnline,
  compressionMultiplier,
  onTierJump,
}: {
  dbOnline: boolean;
  compressionMultiplier: number;
  onTierJump?: (tier: TopologyTier) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const pointerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const scrollProgressRef = useRef<number>(0);

  // Hydration-safe default: always render 2D on SSR & initial mount
  const [enable3D, setEnable3D] = useState<boolean>(false);
  const [webglFailed, setWebglFailed] = useState<boolean>(false);
  const [activeTier, setActiveTier] = useState<TopologyTier>("segment");

  useEffect(() => {
    const desktopMq = window.matchMedia("(min-width: 768px)");
    const reducedMq = window.matchMedia("(prefers-reduced-motion: reduce)");

    const syncCapability = () => {
      const allowed = desktopMq.matches && !reducedMq.matches;
      setEnable3D(allowed);
    };

    const rafId = window.requestAnimationFrame(syncCapability);
    desktopMq.addEventListener("change", syncCapability);
    reducedMq.addEventListener("change", syncCapability);

    const handleScroll = () => {
      scrollProgressRef.current = Math.min(1, Math.max(0, window.scrollY / 650));
    };
    window.addEventListener("scroll", handleScroll, { passive: true });

    return () => {
      window.cancelAnimationFrame(rafId);
      desktopMq.removeEventListener("change", syncCapability);
      reducedMq.removeEventListener("change", syncCapability);
      window.removeEventListener("scroll", handleScroll);
    };
  }, []);

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    pointerRef.current = {
      x: ((e.clientX - rect.left) / rect.width) * 2 - 1,
      y: ((e.clientY - rect.top) / rect.height) * 2 - 1,
    };
  };

  const handlePointerLeave = () => {
    pointerRef.current = { x: 0, y: 0 };
  };

  const selectTier = (tier: TopologyTier) => {
    setActiveTier(tier);
    onTierJump?.(tier);
  };

  const activeInfo = TIER_META[activeTier];
  const show3D = enable3D && !webglFailed;

  return (
    <div
      ref={containerRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className="relative min-h-[360px] md:h-[420px] w-full overflow-hidden rounded-2xl border border-zinc-200 dark:border-white/[0.1] bg-white/80 dark:bg-[#0d1118]/90 backdrop-blur-md shadow-lg dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)]"
    >
      {/* Top Glass HUD Status */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between px-4 py-3">
        <div className="pointer-events-auto inline-flex items-center gap-2 rounded-full border border-zinc-200 dark:border-white/10 bg-white/85 dark:bg-[#090b10]/80 px-2.5 py-1 text-[11px] font-medium backdrop-blur-md">
          <LivePulseDot state={dbOnline ? "healthy" : "degraded"} />
          <span className="font-mono text-zinc-700 dark:text-slate-200">
            {show3D ? "3D TOPOLOGY · LIVE" : "3-TIER TOPOLOGY"}
          </span>
        </div>

        <div className="rounded-full border border-zinc-200 dark:border-white/10 bg-white/85 dark:bg-[#090b10]/80 px-2.5 py-1 font-mono text-[11px] tabular-nums text-emerald-700 dark:text-emerald-300 backdrop-blur-md">
          {compressionMultiplier.toFixed(2)}x ZSTD
        </div>
      </div>

      {/* 3D WebGL Canvas (Desktop + Motion Allowed) or Instant Hydration-Safe 2D Fallback */}
      {show3D ? (
        <div className="h-full w-full">
          <LazyHeroTopology3DCanvas
            activeTier={activeTier}
            pointerRef={pointerRef}
            scrollProgressRef={scrollProgressRef}
            onContextLost={() => setWebglFailed(true)}
          />
        </div>
      ) : (
        <HeroTopologyFallback2D activeTier={activeTier} onSelectTier={selectTier} />
      )}

      {/* Bottom Glassmorphic Tier Selector Overlay */}
      {show3D && (
        <div className="absolute inset-x-3 bottom-3 z-20 rounded-xl border border-zinc-200 dark:border-white/10 bg-white/85 dark:bg-[#090b10]/80 p-2.5 backdrop-blur-md">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              {(["stream", "segment", "warehouse"] as const).map((tier) => (
                <button
                  key={tier}
                  type="button"
                  onClick={() => selectTier(tier)}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer",
                    activeTier === tier
                      ? "bg-indigo-600 text-white dark:bg-indigo-500/85"
                      : "text-zinc-600 hover:bg-zinc-100 dark:text-slate-400 dark:hover:bg-white/[0.06] dark:hover:text-slate-100"
                  )}
                >
                  {TIER_META[tier].label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 font-mono text-[11px]">
              <span className="text-zinc-500 dark:text-slate-400">{activeInfo.engine}</span>
              <span className="text-indigo-600 dark:text-indigo-300 font-semibold">
                {activeInfo.metric}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
