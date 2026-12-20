"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { cn } from "cn";

export interface TelemetryPoint {
  label: string;
  value: number;
  meta?: string;
}

export function TypewriterText({
  phrases,
  typingMs = 58,
  deletingMs = 34,
  pauseMs = 1900,
  className,
}: {
  phrases: string[];
  typingMs?: number;
  deletingMs?: number;
  pauseMs?: number;
  className?: string;
}) {
  const reduceMotion = useReducedMotion();
  const [phraseIndex, setPhraseIndex] = useState(0);
  const [charCount, setCharCount] = useState(() => phrases[0]?.length ?? 0);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (reduceMotion || phrases.length <= 1) return;
    const current = phrases[phraseIndex % phrases.length] ?? "";

    let delay = deleting ? deletingMs : typingMs;
    if (!deleting && charCount === current.length) {
      delay = pauseMs;
    } else if (deleting && charCount === 0) {
      delay = 260;
    }

    const timer = window.setTimeout(() => {
      if (!deleting) {
        if (charCount < current.length) {
          setCharCount((c) => c + 1);
        } else {
          setDeleting(true);
        }
      } else {
        if (charCount > 0) {
          setCharCount((c) => c - 1);
        } else {
          setDeleting(false);
          setPhraseIndex((idx) => (idx + 1) % phrases.length);
        }
      }
    }, delay);

    return () => window.clearTimeout(timer);
  }, [charCount, deleting, deletingMs, pauseMs, phraseIndex, phrases, reduceMotion, typingMs]);

  const activePhrase = phrases[phraseIndex % phrases.length] ?? "";
  const visible = reduceMotion ? (phrases[0] ?? "") : activePhrase.slice(0, charCount);

  return (
    <span className={cn("inline-flex items-baseline", className)}>
      <span>{visible}</span>
      {!reduceMotion && (
        <motion.span
          aria-hidden="true"
          className="ml-0.5 inline-block h-[0.9em] w-[2px] translate-y-[0.08em] bg-current"
          animate={{ opacity: [1, 0, 1] }}
          transition={{ duration: 0.95, repeat: Infinity, ease: "easeInOut" }}
        />
      )}
    </span>
  );
}

export function LivePulseDot({
  state,
  className,
}: {
  state: "healthy" | "degraded" | "disabled";
  className?: string;
}) {
  const reduceMotion = useReducedMotion();

  return (
    <span className={cn("relative inline-flex size-2 shrink-0 items-center justify-center", className)}>
      {state === "healthy" && !reduceMotion && (
        <motion.span
          aria-hidden="true"
          className="absolute inset-0 rounded-full bg-emerald-500/45 dark:bg-emerald-400/35"
          animate={{ scale: [1, 2.1], opacity: [0.55, 0] }}
          transition={{ duration: 2.4, repeat: Infinity, ease: "easeOut" }}
        />
      )}
      <span
        className={cn(
          "relative inline-block size-2 rounded-full",
          state === "healthy" && "bg-emerald-500 dark:bg-emerald-400/80",
          state === "degraded" && "bg-rose-500 dark:bg-rose-400/80",
          state === "disabled" && "bg-zinc-400 dark:bg-zinc-600"
        )}
      />
    </span>
  );
}

export function AnimatedNumber({
  value,
  decimals = 0,
  prefix = "",
  suffix = "",
  formatter,
  className,
}: {
  value: number | null | undefined;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  formatter?: (n: number) => string;
  className?: string;
}) {
  const reduceMotion = useReducedMotion();
  const target = typeof value === "number" && Number.isFinite(value) ? value : null;
  const [display, setDisplay] = useState<number>(target ?? 0);
  const currentRef = useRef<number>(target ?? 0);

  useEffect(() => {
    if (target === null || reduceMotion) {
      if (target !== null) currentRef.current = target;
      return;
    }

    const from = currentRef.current;
    if (from === target) return;

    const duration = 420;
    const startTime = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / duration);
      // Cubic ease-out
      const eased = 1 - Math.pow(1 - progress, 3);
      const next = from + (target - from) * eased;
      currentRef.current = next;
      setDisplay(next);
      if (progress < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        currentRef.current = target;
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [target, reduceMotion]);

  if (target === null) {
    return <span className={cn("tabular-nums", className)}>—</span>;
  }

  const shownValue = reduceMotion ? target : display;
  const rounded = decimals > 0 ? Number(shownValue.toFixed(decimals)) : Math.round(shownValue);
  const formatted = formatter
    ? formatter(rounded)
    : decimals > 0
      ? rounded.toLocaleString("en-US", {
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals,
        })
      : rounded.toLocaleString("en-US");

  return (
    <span className={cn("tabular-nums", className)}>
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
}

const CHART_ACCENTS = {
  indigo: {
    stroke: "#818cf8",
    fillStart: "rgba(129, 140, 248, 0.24)",
    fillEnd: "rgba(129, 140, 248, 0.0)",
    dot: "#a5b4fc",
  },
  teal: {
    stroke: "#38bdf8",
    fillStart: "rgba(56, 189, 248, 0.22)",
    fillEnd: "rgba(56, 189, 248, 0.0)",
    dot: "#7dd3fc",
  },
  emerald: {
    stroke: "#34d399",
    fillStart: "rgba(52, 211, 153, 0.22)",
    fillEnd: "rgba(52, 211, 153, 0.0)",
    dot: "#6ee7b7",
  },
  slate: {
    stroke: "#94a3b8",
    fillStart: "rgba(148, 163, 184, 0.2)",
    fillEnd: "rgba(148, 163, 184, 0.0)",
    dot: "#cbd5e1",
  },
} as const;

export function LiveAreaChart({
  data,
  height = 112,
  unit = "",
  accent = "teal",
  emptyText = "Waiting for live telemetry...",
  className,
}: {
  data: TelemetryPoint[];
  height?: number;
  unit?: string;
  accent?: keyof typeof CHART_ACCENTS;
  emptyText?: string;
  className?: string;
}) {
  const gradId = useId().replace(/:/g, "");
  const reduceMotion = useReducedMotion();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const width = 460;
  const padX = 8;
  const padY = 12;
  const usableW = width - padX * 2;
  const usableH = height - padY * 2;

  const { linePath, areaPath, coords, minVal, maxVal } = useMemo(() => {
    if (data.length === 0) {
      return { linePath: "", areaPath: "", coords: [] as { x: number; y: number; pt: TelemetryPoint }[], minVal: 0, maxVal: 0 };
    }

    const vals = data.map((d) => d.value);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const span = max === min ? Math.max(1, max * 0.25) : max - min;
    const floor = Math.max(0, min - span * 0.15);
    const ceil = max + span * 0.15;
    const range = Math.max(0.001, ceil - floor);

    const pts = data.map((pt, idx) => {
      const x =
        data.length === 1
          ? padX + usableW / 2
          : padX + (idx / (data.length - 1)) * usableW;
      const y = padY + (1 - (pt.value - floor) / range) * usableH;
      return { x, y, pt };
    });

    if (pts.length === 1) {
      const single = pts[0];
      const l = `M ${padX} ${single.y.toFixed(2)} L ${width - padX} ${single.y.toFixed(2)}`;
      const a = `${l} L ${width - padX} ${height - 2} L ${padX} ${height - 2} Z`;
      return { linePath: l, areaPath: a, coords: pts, minVal: min, maxVal: max };
    }

    // Smooth monotonic-ish cubic spline
    let l = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      const cx = ((p0.x + p1.x) / 2).toFixed(2);
      l += ` C ${cx} ${p0.y.toFixed(2)}, ${cx} ${p1.y.toFixed(2)}, ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`;
    }
    const last = pts[pts.length - 1];
    const first = pts[0];
    const a = `${l} L ${last.x.toFixed(2)} ${height - 2} L ${first.x.toFixed(2)} ${height - 2} Z`;

    return { linePath: l, areaPath: a, coords: pts, minVal: min, maxVal: max };
  }, [data, height, usableH, usableW]);

  const palette = CHART_ACCENTS[accent];
  const activeCoord =
    hoverIdx !== null && coords[hoverIdx]
      ? coords[hoverIdx]
      : coords[coords.length - 1] ?? null;

  if (data.length === 0) {
    return (
      <div
        className={cn(
          "flex items-center justify-center rounded-lg border border-dashed border-zinc-200 dark:border-white/10 text-xs text-zinc-500",
          className
        )}
        style={{ height }}
      >
        {emptyText}
      </div>
    );
  }

  return (
    <div className={cn("relative select-none", className)}>
      <div className="mb-1.5 flex items-center justify-between text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
        <span>
          {activeCoord
            ? `${activeCoord.pt.label}: ${activeCoord.pt.value.toLocaleString("en-US", {
                maximumFractionDigits: 2,
              })}${unit ? ` ${unit}` : ""}${activeCoord.pt.meta ? ` · ${activeCoord.pt.meta}` : ""}`
            : "—"}
        </span>
        <span className="text-[10px] text-zinc-400 dark:text-zinc-500">
          min {minVal.toLocaleString("en-US", { maximumFractionDigits: 1 })} · max{" "}
          {maxVal.toLocaleString("en-US", { maximumFractionDigits: 1 })}
          {unit ? ` ${unit}` : ""}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full overflow-visible"
        style={{ height }}
        onMouseLeave={() => setHoverIdx(null)}
        role="img"
        aria-label="Live telemetry area chart"
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={palette.fillStart} />
            <stop offset="100%" stopColor={palette.fillEnd} />
          </linearGradient>
        </defs>

        {/* Subtle baseline & mid gridlines */}
        {[0.25, 0.55, 0.85].map((pct) => (
          <line
            key={pct}
            x1={padX}
            y1={height * pct}
            x2={width - padX}
            y2={height * pct}
            stroke="currentColor"
            strokeDasharray="3 4"
            className="text-zinc-200 dark:text-white/[0.06]"
          />
        ))}

        {/* Area */}
        <path d={areaPath} fill={`url(#${gradId})`} />

        {/* Line */}
        <motion.path
          d={linePath}
          fill="none"
          stroke={palette.stroke}
          strokeWidth={1.8}
          strokeLinecap="round"
          initial={reduceMotion ? false : { pathLength: 0.25, opacity: 0.4 }}
          animate={{ pathLength: 1, opacity: 1 }}
          transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
        />

        {/* Hover guide */}
        {activeCoord && hoverIdx !== null && (
          <line
            x1={activeCoord.x}
            y1={padY / 2}
            x2={activeCoord.x}
            y2={height - 2}
            stroke="currentColor"
            strokeDasharray="2 3"
            className="text-zinc-400/50 dark:text-white/20"
          />
        )}

        {/* Data points & hover hit targets */}
        {coords.map((c, idx) => {
          const isLast = idx === coords.length - 1;
          const isHovered = hoverIdx === idx;
          return (
            <g
              key={`${c.pt.label}-${idx}`}
              onMouseEnter={() => setHoverIdx(idx)}
              className="cursor-crosshair"
            >
              <rect
                x={c.x - usableW / Math.max(4, coords.length * 2)}
                y={0}
                width={usableW / Math.max(2, coords.length)}
                height={height}
                fill="transparent"
              />
              {isLast && !reduceMotion && (
                <motion.circle
                  cx={c.x}
                  cy={c.y}
                  r={6}
                  fill={palette.dot}
                  animate={{ scale: [0.85, 1.45, 0.85], opacity: [0.32, 0.05, 0.32] }}
                  transition={{ duration: 2.2, repeat: Infinity, ease: "easeInOut" }}
                  style={{ transformBox: "fill-box", transformOrigin: "center" }}
                />
              )}
              {(isLast || isHovered) && (
                <circle
                  cx={c.x}
                  cy={c.y}
                  r={isHovered ? 4 : 3}
                  fill={palette.dot}
                  stroke="#09090b"
                  strokeWidth={1.25}
                />
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function LiveBarTrack({
  ratio,
  barClassName,
  heightClass = "h-2.5",
  delay = 0,
}: {
  ratio: number;
  barClassName?: string;
  heightClass?: string;
  delay?: number;
}) {
  const reduceMotion = useReducedMotion();
  const clamped = Math.max(0.02, Math.min(1, Number.isFinite(ratio) ? ratio : 0.02));

  return (
    <div
      className={cn(
        "w-full overflow-hidden rounded-full border border-zinc-200 bg-zinc-100 dark:border-white/[0.08] dark:bg-zinc-950/80",
        heightClass
      )}
    >
      <motion.div
        className={cn("h-full w-full rounded-full", barClassName)}
        style={{ transformOrigin: "left center" }}
        initial={reduceMotion ? { scaleX: clamped } : { scaleX: 0 }}
        animate={{ scaleX: clamped }}
        transition={{ duration: 0.45, delay, ease: [0.16, 1, 0.3, 1] }}
      />
    </div>
  );
}

export interface ColumnBarItem {
  label: string;
  value: number;
  hint?: string;
  barClass?: string;
}

export function LiveColumnChart({
  items,
  height = 88,
  unit = "",
  className,
}: {
  items: ColumnBarItem[];
  height?: number;
  unit?: string;
  className?: string;
}) {
  const reduceMotion = useReducedMotion();
  const [hovered, setHovered] = useState<number | null>(null);
  const maxVal = Math.max(1, ...items.map((i) => i.value));
  const active = hovered !== null ? items[hovered] : null;

  return (
    <div className={cn("space-y-2 select-none", className)}>
      <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-zinc-500 dark:text-slate-400">
        <span>
          {active
            ? `${active.label}: ${active.value.toLocaleString("en-US")}${unit ? ` ${unit}` : ""}${active.hint ? ` (${active.hint})` : ""}`
            : "Hover a bar to inspect"}
        </span>
        <span className="text-[10px] text-zinc-400 dark:text-slate-500">
          peak {maxVal.toLocaleString("en-US")}
          {unit ? ` ${unit}` : ""}
        </span>
      </div>

      <div
        className="flex items-end gap-2 rounded-lg border border-zinc-200/80 dark:border-white/[0.07] bg-zinc-100/60 dark:bg-[#090b10]/70 px-3 pt-3 pb-2"
        style={{ height }}
        onMouseLeave={() => setHovered(null)}
      >
        {items.map((item, idx) => {
          const ratio = Math.max(0.08, Math.min(1, item.value / maxVal));
          const isHovered = hovered === idx;
          return (
            <div
              key={item.label}
              onMouseEnter={() => setHovered(idx)}
              className="group flex h-full flex-1 flex-col items-center justify-end gap-1.5 cursor-pointer"
            >
              <div className="relative flex w-full flex-1 items-end">
                <motion.div
                  className={cn(
                    "w-full rounded-t-md transition-opacity",
                    item.barClass ?? "bg-indigo-500/75 dark:bg-indigo-400/75",
                    hovered !== null && !isHovered && "opacity-45"
                  )}
                  style={{ height: "100%", transformOrigin: "bottom center" }}
                  initial={reduceMotion ? { scaleY: ratio } : { scaleY: 0.08 }}
                  animate={{ scaleY: ratio }}
                  transition={{ duration: 0.42, delay: idx * 0.04, ease: [0.16, 1, 0.3, 1] }}
                />
              </div>
              <span className="truncate max-w-full font-mono text-[10px] text-zinc-500 dark:text-slate-400 group-hover:text-zinc-900 dark:group-hover:text-slate-200">
                {item.label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
