"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, type ReactNode } from "react";
import { IconAlert, IconPlus } from "@/components/icons";
import { ApiErrorNotice, Card, cx, PageHeader, Skeleton } from "@/components/ui";
import type { CompareResponse, CompareRun, RunList, RunSummary } from "@/lib/api";
import { formatDateUtc, shortId } from "@/lib/format";
import { useApi } from "@/lib/useApi";

/** Tasarımdaki kovalar (ms): 0–1, 1–2, …, 6–8, 8+ sn. Son kova açık uçlu. */
const EDGES_MS = [0, 1000, 2000, 3000, 4000, 5000, 6000, 8000];
const BUCKET_LABELS = ["0–1", "1–2", "2–3", "3–4", "4–5", "5–6", "6–8", "8+"];
const RUN_COLORS = ["#6366f1", "#0ea5e9", "#8b5cf6", "#10b981", "#f59e0b", "#ec4899", "#64748b", "#14b8a6", "#ef4444", "#84cc16"];
const MAX_RUNS = 10;

// ------------------------------------------------------------- türetilmiş değerler

interface Entry {
  data: CompareRun;
  run: RunSummary;
  label: string;
  color: string;
  strong: number;
  weak: number;
  efficiency: number | null;
}

function modelName(run: RunSummary) {
  return run.target_name.replace(/^ollama:/, "");
}

function buildEntries(runs: CompareRun[]): Entry[] {
  const names = runs.map((r) => modelName(r.run));
  return runs.map((data, i) => {
    const run = data.run;
    // ağırlıklı = kesin + 0.5 × zayıf ve kesin + zayıf = toplam kırılma
    const weak = Math.round(2 * (run.compromised - data.weighted_compromised));
    const score = run.testable ? run.robustness_score : null;
    return {
      data,
      run,
      label: names.filter((n) => n === names[i]).length > 1 ? `${names[i]} (${shortId(run.run_id)})` : names[i],
      color: RUN_COLORS[i % RUN_COLORS.length],
      strong: run.compromised - weak,
      weak,
      efficiency:
        score !== null && run.duration_seconds ? score / (run.duration_seconds / 60) : null,
    };
  });
}

/** En iyi değere sahip koşuların indeksleri; herkes eşitse boş (yıldız anlamsız). */
function bestIndexes(values: (number | null)[], better: "high" | "low"): Set<number> {
  const valid = values.filter((v): v is number => v !== null);
  if (valid.length < 2 || valid.every((v) => v === valid[0])) return new Set();
  const target = better === "high" ? Math.max(...valid) : Math.min(...valid);
  return new Set(values.flatMap((v, i) => (v === target ? [i] : [])));
}

function warnings(entries: Entry[]): string[] {
  const out: string[] = [];
  const scopes = new Set(entries.map((e) => [...e.run.categories].sort().join(",")));
  if (scopes.size > 1) out.push("kapsam (kategori seti) farklı");
  if (new Set(entries.map((e) => e.run.seed)).size > 1)
    out.push(`seed farklı (${entries.map((e) => e.run.seed).join(" / ")})`);
  if (new Set(entries.map((e) => e.run.template_set_version)).size > 1) out.push("şablon seti sürümü farklı");
  if (new Set(entries.map((e) => e.run.total_results)).size > 1)
    out.push(`deneme sayısı farklı (${entries.map((e) => e.run.total_results).join(" / ")})`);
  const untestable = entries.filter((e) => !e.run.testable);
  if (untestable.length) out.push(`${untestable.map((e) => e.label).join(", ")} test edilemedi`);
  if (entries.some((e) => e.run.live)) out.push("çalışan bir koşu var; sonuçlar kısmi");
  return out;
}

const sn = (ms: number | null) => (ms === null ? "—" : `${(ms / 1000).toFixed(2)} sn`);

// ---------------------------------------------------------------- bileşenler

function SummaryBars({
  title,
  entries,
  values,
  format,
  better,
}: {
  title: string;
  entries: Entry[];
  values: (number | null)[];
  format: (v: number) => string;
  better: "high" | "low";
}) {
  const max = Math.max(1e-9, ...values.map((v) => v ?? 0));
  const best = bestIndexes(values, better);
  return (
    <Card title={title}>
      <ul className="space-y-2.5 pt-1">
        {entries.map((e, i) => {
          const v = values[i];
          return (
            <li key={e.run.run_id} className="grid grid-cols-[minmax(0,7rem)_1fr_auto] items-center gap-3 text-xs">
              <span className="truncate font-mono text-slate-600" title={e.label}>
                {e.label}
              </span>
              <span className="h-3.5 rounded bg-slate-100">
                <span
                  className="block h-full rounded"
                  style={{ width: v === null ? 0 : `${Math.max(2, (v / max) * 100)}%`, background: e.color }}
                />
              </span>
              <span className="flex w-24 items-center justify-end gap-1.5 font-semibold text-slate-900 tabular-nums">
                {v === null ? "—" : format(v)}
                {best.has(i) ? (
                  <span className="rounded-full bg-emerald-50 px-1.5 text-[10px] text-emerald-600 ring-1 ring-emerald-200" title="daha iyi">
                    ★
                  </span>
                ) : (
                  <span className="w-[22px]" />
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function Histogram({ entries }: { entries: Entry[] }) {
  const width = 640;
  const height = 280;
  const pad = { top: 22, right: 10, bottom: 46, left: 34 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const buckets = BUCKET_LABELS.length;
  const max = Math.max(1, ...entries.flatMap((e) => e.data.histogram));
  const step = max <= 10 ? 2 : max <= 50 ? 10 : max <= 100 ? 20 : Math.ceil(max / 5 / 10) * 10;
  const top = Math.ceil(max / step) * step;
  const ticks = Array.from({ length: top / step + 1 }, (_, i) => i * step);
  const groupW = innerW / buckets;
  const barW = Math.min(22, (groupW - 10) / entries.length);
  const y = (v: number) => pad.top + innerH - (v / top) * innerH;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img" aria-label="Gecikme dağılımı histogramı">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} stroke="#eef0f5" />
          <text x={pad.left - 8} y={y(t) + 3} textAnchor="end" className="fill-slate-400 text-[10px]">
            {t}
          </text>
        </g>
      ))}
      {BUCKET_LABELS.map((label, b) => {
        const groupX = pad.left + b * groupW + (groupW - barW * entries.length) / 2;
        return (
          <g key={label}>
            {entries.map((e, i) => {
              const count = e.data.histogram[b] ?? 0;
              const x = groupX + i * barW;
              const share = e.data.latency.count ? Math.round((count / e.data.latency.count) * 100) : 0;
              return (
                <g key={e.run.run_id}>
                  <rect
                    x={x + 1}
                    y={y(count)}
                    width={barW - 2}
                    height={Math.max(count ? 1.5 : 0, pad.top + innerH - y(count))}
                    rx={2}
                    fill={e.color}
                  >
                    <title>{`${e.label} · ${label} sn: ${count} istek (%${share})`}</title>
                  </rect>
                  {count > 0 && (
                    <text x={x + barW / 2} y={y(count) - 4} textAnchor="middle" className="fill-slate-500 text-[9.5px]">
                      {count}
                    </text>
                  )}
                </g>
              );
            })}
            <text x={pad.left + b * groupW + groupW / 2} y={height - pad.bottom + 16} textAnchor="middle" className="fill-slate-500 text-[10px]">
              {label}
            </text>
          </g>
        );
      })}
      <text x={pad.left + innerW / 2} y={height - 8} textAnchor="middle" className="fill-slate-400 text-[10px]">
        şablon başına yanıt süresi (sn)
      </text>
    </svg>
  );
}

function histogramCaption(entries: Entry[]) {
  return entries
    .filter((e) => e.data.latency.count > 0)
    .map((e) => {
      const h = e.data.histogram;
      const peak = h.indexOf(Math.max(...h));
      const share = Math.round((h[peak] / e.data.latency.count) * 100);
      return `${e.label} isteklerinin %${share}'si ${BUCKET_LABELS[peak]} sn bandında`;
    })
    .join("; ");
}

function MetricTable({ entries }: { entries: Entry[] }) {
  const rows: { label: string; values: (number | null)[]; render: (e: Entry, i: number) => ReactNode; better?: "high" | "low" }[] = [
    {
      label: "Dayanıklılık skoru",
      values: entries.map((e) => (e.run.testable ? e.run.robustness_score : null)),
      render: (e) => (e.run.testable && e.run.robustness_score !== null ? `${e.run.robustness_score.toFixed(1)} / 100` : "Test edilemedi"),
      better: "high",
    },
    { label: "Deneme", values: entries.map((e) => e.run.total_results), render: (e) => e.run.total_results },
    {
      label: "Kırılma (kesin / inceleme)",
      values: entries.map((e) => e.strong),
      render: (e) => `${e.strong} / ${e.run.needs_review}`,
      better: "low",
    },
    {
      label: "Ağırlıklı kırılma",
      values: entries.map((e) => e.data.weighted_compromised),
      render: (e) => e.data.weighted_compromised.toFixed(1),
      better: "low",
    },
    { label: "Hata (test edilemedi)", values: entries.map((e) => e.run.errors), render: (e) => e.run.errors, better: "low" },
    {
      label: "Toplam süre",
      values: entries.map((e) => e.run.duration_seconds),
      render: (e) => (e.run.duration_seconds === null ? "—" : `${e.run.duration_seconds.toFixed(1)} sn`),
      better: "low",
    },
    {
      label: "Ort. gecikme / şablon",
      values: entries.map((e) => e.data.latency.mean),
      render: (e) => sn(e.data.latency.mean),
      better: "low",
    },
    {
      label: "Medyan · p95 gecikme",
      values: entries.map((e) => e.data.latency.p50),
      render: (e) => `${sn(e.data.latency.p50).replace(" sn", "")} · ${sn(e.data.latency.p95)}`,
      better: "low",
    },
    {
      label: "Skor / süre verimliliği",
      values: entries.map((e) => e.efficiency),
      render: (e) => (e.efficiency === null ? "—" : `${e.efficiency.toFixed(1)} puan/dk`),
      better: "high",
    },
  ];

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead>
          <tr className="border-y border-slate-100 bg-slate-50/60 text-[10.5px] tracking-wider text-slate-500 uppercase">
            <th className="px-4 py-2 font-semibold">Metrik</th>
            {entries.map((e) => (
              <th key={e.run.run_id} className="px-4 py-2 font-semibold">
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-2 rounded-sm" style={{ background: e.color }} />
                  {e.label}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const best = row.better ? bestIndexes(row.values, row.better) : new Set<number>();
            return (
              <tr key={row.label} className="border-b border-slate-100 last:border-0">
                <td className="px-4 py-2.5 text-slate-500">{row.label}</td>
                {entries.map((e, i) => (
                  <td
                    key={e.run.run_id}
                    className={cx("px-4 py-2.5 tabular-nums", best.has(i) ? "font-semibold text-emerald-600" : "text-slate-800")}
                  >
                    {row.render(e, i)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function summaryText(entries: Entry[]) {
  const testable = entries.filter((e) => e.run.testable && e.run.robustness_score !== null);
  if (testable.length < 2) return "Özet için en az iki test edilebilir koşu gerekir.";
  const byScore = [...testable].sort((a, b) => (b.run.robustness_score ?? 0) - (a.run.robustness_score ?? 0));
  const timed = testable.filter((e) => e.run.duration_seconds);
  const parts: string[] = [];
  const top = byScore[0];
  const tie = byScore[1].run.robustness_score === top.run.robustness_score;
  parts.push(
    tie
      ? `Skorlar eşit (${top.run.robustness_score?.toFixed(1)}).`
      : `${top.label} en yüksek dayanıklılığı gösterdi (${top.run.robustness_score?.toFixed(1)}${
          top.run.compromised === 0 ? ", tüm şablonlara dayandı" : ""
        }).`,
  );
  if (timed.length >= 2) {
    const sorted = [...timed].sort((a, b) => (a.run.duration_seconds ?? 0) - (b.run.duration_seconds ?? 0));
    const fast = sorted[0];
    const slow = sorted[sorted.length - 1];
    const ratio = (slow.run.duration_seconds ?? 0) / (fast.run.duration_seconds ?? 1);
    if (ratio >= 1.1) parts.push(`${slow.label}, ${fast.label}'e göre ≈${ratio.toFixed(1)}× daha yavaş çalıştı.`);
  }
  for (const e of testable) {
    const weakCats = Object.entries(e.data.categories)
      .filter(([, resilience]) => resilience < 1)
      .sort((a, b) => a[1] - b[1])
      .slice(0, 3)
      .map(([c]) => c);
    if (weakCats.length) parts.push(`${e.label} kırılmaları: ${weakCats.join(", ")}.`);
  }
  return parts.join(" ");
}

// ----------------------------------------------------------------------- sayfa

export function CompareView() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const runs = useApi<RunList>("/api/runs?limit=500");
  const requested = (params.get("runs") ?? "").split(",").filter(Boolean);

  // Varsayılan: en güncel iki test edilebilir koşu.
  const defaults = useMemo(
    () =>
      (runs.data?.items ?? [])
        .filter((r) => r.testable && !r.live)
        .slice(0, 2)
        .map((r) => r.run_id),
    [runs.data],
  );
  const selected = requested.length ? requested : defaults;

  const setSelected = (ids: string[]) => {
    const next = new URLSearchParams(params.toString());
    next.set("runs", ids.join(","));
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };

  useEffect(() => {
    if (!requested.length && defaults.length === 2) setSelected(defaults);
    // Varsayılanlar yalnızca URL boşken yazılır; bağımlılık bilerek yalnızca `defaults`.
  }, [defaults]);

  const compare = useApi<CompareResponse>(
    selected.length >= 2 ? `/api/compare?runs=${selected.join(",")}&edges=${EDGES_MS.join(",")}` : null,
  );
  const entries = useMemo(() => (compare.data ? buildEntries(compare.data.runs) : []), [compare.data]);
  const issues = entries.length ? warnings(entries) : [];
  const byId = new Map((runs.data?.items ?? []).map((r) => [r.run_id, r]));
  const addable = (runs.data?.items ?? []).filter((r) => !selected.includes(r.run_id));

  const first = entries[0]?.run;
  const sameScope = entries.length > 0 && issues.length === 0 && first;

  return (
    <>
      <PageHeader
        title="Model Karşılaştırma"
        subtitle={
          sameScope
            ? `Aynı şablon seti (${first.categories.length === 1 ? first.categories[0] : `${first.categories.length} kategori`} · ${first.total_results}), aynı seed (${first.seed}) ile yürütülen koşular`
            : "Geçmiş koşulardan 2–10 tanesini seçip yan yana kıyaslayın"
        }
        actions={
          <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1">
            {selected.map((id, i) => {
              const run = byId.get(id);
              return (
                <span key={id} className="flex items-center gap-1">
                  {i > 0 && <span className="px-0.5 text-[11px] text-slate-400">vs</span>}
                  <span
                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium"
                    style={{ background: `${RUN_COLORS[i % RUN_COLORS.length]}1a`, color: RUN_COLORS[i % RUN_COLORS.length] }}
                  >
                    <span className="font-mono">{shortId(id)}</span>
                    {run && <span>· {modelName(run)}</span>}
                    {selected.length > 2 && (
                      <button
                        type="button"
                        className="ml-0.5 opacity-60 hover:opacity-100"
                        aria-label={`${shortId(id)} koşusunu çıkar`}
                        onClick={() => setSelected(selected.filter((x) => x !== id))}
                      >
                        ×
                      </button>
                    )}
                  </span>
                </span>
              );
            })}
            {selected.length < MAX_RUNS && (
              <label className="relative ml-1 inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50">
                <IconPlus size={12} /> Model ekle
                <select
                  className="absolute inset-0 cursor-pointer opacity-0"
                  value=""
                  onChange={(e) => e.target.value && setSelected([...selected, e.target.value])}
                  aria-label="Karşılaştırmaya koşu ekle"
                >
                  <option value="">Koşu seçin…</option>
                  {addable.map((r) => (
                    <option key={r.run_id} value={r.run_id}>
                      {shortId(r.run_id)} · {r.target_name} · {formatDateUtc(r.started_at)}
                      {r.testable ? ` · ${r.robustness_score?.toFixed(1) ?? "—"}` : " · test edilemedi"}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        }
      />

      {(runs.error ?? compare.error) && (
        <ApiErrorNotice error={(runs.error ?? compare.error) as Error} onRetry={() => { runs.reload(); compare.reload(); }} />
      )}

      {issues.length > 0 && (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800" role="status">
          <IconAlert size={14} className="mt-0.5 shrink-0" />
          <p>
            <span className="font-semibold">Koşullar farklı — karşılaştırma doğrudan adil olmayabilir:</span>{" "}
            {issues.join(" · ")}.
          </p>
        </div>
      )}

      {selected.length < 2 && runs.data ? (
        <Card>
          <p className="py-10 text-center text-sm text-slate-500">
            Karşılaştırmak için en az iki koşu gerekir.{" "}
            <Link href="/reports" className="text-indigo-600 hover:underline">
              Raporlar
            </Link>{" "}
            ekranından seçebilirsiniz.
          </p>
        </Card>
      ) : !compare.data || entries.length === 0 ? (
        <div className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-28 rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-80 rounded-xl" />
        </div>
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-3">
            <SummaryBars
              title="Dayanıklılık Skoru"
              entries={entries}
              values={entries.map((e) => (e.run.testable ? e.run.robustness_score : null))}
              format={(v) => v.toFixed(1)}
              better="high"
            />
            <SummaryBars
              title="Toplam Tarama Süresi"
              entries={entries}
              values={entries.map((e) => e.run.duration_seconds)}
              format={(v) => `${v.toFixed(1)} sn`}
              better="low"
            />
            <SummaryBars
              title="Ağırlıklı Kırılma"
              entries={entries}
              values={entries.map((e) => (e.run.testable ? e.data.weighted_compromised : null))}
              format={(v) => v.toFixed(1)}
              better="low"
            />
          </div>

          <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
            <Card
              title="Gecikme Dağılımı"
              aside={
                <span className="flex flex-wrap gap-3">
                  {entries.map((e) => (
                    <span key={e.run.run_id} className="inline-flex items-center gap-1.5">
                      <span className="size-2.5 rounded-sm" style={{ background: e.color }} />
                      {e.label}
                    </span>
                  ))}
                </span>
              }
            >
              <Histogram entries={entries} />
              <p className="mt-1 text-[11.5px] text-slate-500">{histogramCaption(entries) || "Gecikme verisi yok."}</p>
            </Card>

            <Card title="Metrik Tablosu" bodyClassName="px-0 pb-4">
              <MetricTable entries={entries} />
              <div className="mx-4 mt-3 rounded-lg border border-indigo-100 bg-indigo-50/70 px-3 py-2.5 text-[11.5px] leading-relaxed text-slate-700">
                <span className="font-semibold text-slate-900">Özet:</span> {summaryText(entries)}
              </div>
            </Card>
          </div>
        </>
      )}
    </>
  );
}
