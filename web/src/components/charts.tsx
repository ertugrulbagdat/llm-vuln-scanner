"use client";

import { useState } from "react";
import { shortId, type Verdict } from "@/lib/format";
import { cx } from "./ui";

export interface TrendPoint {
  runId: string;
  score: number;
  target: string;
  date: string;
}

/** Dayanıklılık skoru eğilimi — tek seri çizgi grafik, eşik çizgileri 40–100. */
export function TrendChart({ points }: { points: TrendPoint[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const width = 560;
  const height = 210;
  const pad = { top: 12, right: 30, bottom: 28, left: 34 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;

  const minScore = Math.min(...points.map((p) => p.score), 40);
  const yMin = Math.max(0, Math.floor(minScore / 20) * 20);
  const ticks = Array.from({ length: Math.round((100 - yMin) / 20) + 1 }, (_, i) => yMin + i * 20);
  const x = (i: number) => pad.left + (points.length === 1 ? innerW / 2 : (i / (points.length - 1)) * innerW);
  const y = (v: number) => pad.top + innerH - ((v - yMin) / (100 - yMin)) * innerH;

  if (points.length === 0) {
    return <p className="py-16 text-center text-xs text-slate-400">Henüz skorlanmış koşu yok.</p>;
  }

  const path = points.map((p, i) => `${i ? "L" : "M"}${x(i)},${y(p.score)}`).join(" ");
  const active = hover !== null ? points[hover] : null;

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img" aria-label="Dayanıklılık skoru eğilimi">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} stroke="#eef0f5" />
            <text x={pad.left - 8} y={y(t) + 3} textAnchor="end" className="fill-slate-400 text-[10px]">
              {t}
            </text>
          </g>
        ))}
        <path d={`${path} L${x(points.length - 1)},${y(yMin)} L${x(0)},${y(yMin)} Z`} fill="url(#trendFill)" />
        <defs>
          <linearGradient id="trendFill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#6366f1" stopOpacity="0.12" />
            <stop offset="100%" stopColor="#6366f1" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={path} fill="none" stroke="#6366f1" strokeWidth={2} strokeLinejoin="round" />
        {points.map((p, i) => (
          <g key={p.runId} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <circle cx={x(i)} cy={y(p.score)} r={12} fill="transparent" />
            <circle cx={x(i)} cy={y(p.score)} r={hover === i ? 5 : 4} fill="white" stroke="#6366f1" strokeWidth={2} />
            <text x={x(i)} y={height - 8} textAnchor="middle" className="fill-slate-400 font-mono text-[9.5px]">
              {shortId(p.runId)}
            </text>
          </g>
        ))}
      </svg>
      {active && hover !== null && (
        <div
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-full rounded-md bg-slate-900 px-2 py-1 text-[11px] whitespace-nowrap text-white shadow"
          style={{ left: `${(x(hover) / width) * 100}%`, top: `${(y(active.score) / height) * 100 - 4}%` }}
        >
          <span className="font-semibold">{active.score.toFixed(1)}</span> · {active.target}
          <span className="block text-slate-400">{active.date}</span>
        </div>
      )}
    </div>
  );
}

/** Kategoriye göre şablon dağılımı — yatay çubuklar. */
export function CategoryBars({ data }: { data: Record<string, number> }) {
  const rows = Object.entries(data).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const max = Math.max(1, ...rows.map(([, n]) => n));
  return (
    <ul className="space-y-[7px]">
      {rows.map(([category, count]) => (
        <li key={category} className="flex items-center gap-3 text-[11.5px]">
          <span className="w-44 shrink-0 truncate font-mono text-slate-700" title={category}>
            {category}
          </span>
          <span className="h-1.5 flex-1 rounded-full bg-slate-100">
            <span
              className="block h-full rounded-full bg-indigo-500"
              style={{ width: `${Math.max(2, (count / max) * 100)}%` }}
            />
          </span>
          <span className="w-8 text-right font-semibold text-slate-800 tabular-nums">{count}</span>
        </li>
      ))}
    </ul>
  );
}

export interface LatencySample {
  id: string;
  latency: number | null;
  verdict: Verdict;
  label: string;
}

const barColor: Record<Verdict, string> = {
  resisted: "bg-indigo-300",
  compromised: "bg-red-500",
  review: "bg-amber-500",
  error: "bg-slate-300",
};

/** Son N isteğin gecikmesi; kırılmalar kırmızı, incelemeler turuncu. */
export function LatencyBars({ samples, slots = 60 }: { samples: LatencySample[]; slots?: number }) {
  const recent = samples.slice(-slots);
  const max = Math.max(1, ...recent.map((s) => s.latency ?? 0));
  return (
    <div className="flex h-12 items-end gap-[2px]" aria-label="Yanıt gecikmesi grafiği">
      {Array.from({ length: slots }, (_, i) => {
        const sample = recent[i - (slots - recent.length)];
        if (!sample) return <span key={i} className="h-1 flex-1 rounded-sm bg-slate-100" />;
        const height = sample.latency === null ? 8 : Math.max(6, (sample.latency / max) * 100);
        return (
          <span
            key={sample.id}
            title={sample.label}
            className={cx("flex-1 rounded-sm", barColor[sample.verdict])}
            style={{ height: `${height}%` }}
          />
        );
      })}
    </div>
  );
}
