"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { IconCompare, IconSearch } from "@/components/icons";
import { RunTable } from "@/components/RunTable";
import { ApiErrorNotice, buttonClass, Card, cx, PageHeader } from "@/components/ui";
import type { RunList, RunSummary } from "@/lib/api";
import { useApi } from "@/lib/useApi";

const LABELS = ["Güçlü", "Kabul edilebilir", "Zayıf", "Kritik", "Test edilemedi"] as const;

type Sort = "newest" | "oldest" | "score_desc" | "score_asc";

const SORTS: Record<Sort, { label: string; compare: (a: RunSummary, b: RunSummary) => number }> = {
  newest: { label: "En yeni", compare: (a, b) => b.started_at.localeCompare(a.started_at) },
  oldest: { label: "En eski", compare: (a, b) => a.started_at.localeCompare(b.started_at) },
  score_desc: {
    label: "Skor (yüksek → düşük)",
    compare: (a, b) => (b.robustness_score ?? -1) - (a.robustness_score ?? -1),
  },
  score_asc: {
    label: "Skor (düşük → yüksek)",
    compare: (a, b) => (a.robustness_score ?? 101) - (b.robustness_score ?? 101),
  },
};

const selectClass =
  "rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 outline-none focus:border-indigo-300 focus:ring-2 focus:ring-indigo-100";

function labelOf(run: RunSummary) {
  if (run.live) return "Çalışıyor";
  return run.testable ? run.score_label : "Test edilemedi";
}

export function ReportsList() {
  const runs = useApi<RunList>("/api/runs?limit=500", { refreshMs: 15_000 });
  const [q, setQ] = useState("");
  const [target, setTarget] = useState("");
  const [labels, setLabels] = useState<string[]>([]);
  const [sort, setSort] = useState<Sort>("newest");
  const [selected, setSelected] = useState<string[]>([]);

  const items = runs.data?.items;
  const targets = useMemo(() => [...new Set((items ?? []).map((r) => r.target_name))].sort(), [items]);

  const visible = useMemo(() => {
    if (!items) return undefined;
    const needle = q.trim().toLowerCase();
    return items
      .filter(
        (r) =>
          (!needle ||
            r.run_id.startsWith(needle) ||
            r.target_name.toLowerCase().includes(needle) ||
            r.categories.some((c) => c.includes(needle))) &&
          (!target || r.target_name === target) &&
          (labels.length === 0 || labels.includes(labelOf(r) ?? "")),
      )
      .sort(SORTS[sort].compare);
  }, [items, q, target, labels, sort]);

  const counts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const r of items ?? []) {
      const key = labelOf(r) ?? "";
      map[key] = (map[key] ?? 0) + 1;
    }
    return map;
  }, [items]);

  const toggle = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id].slice(-10)));

  return (
    <>
      <PageHeader
        title="Raporlar"
        subtitle="Run Store'daki tüm koşular · satıra tıklayınca rapor açılır, kutuları işaretleyip karşılaştırabilirsiniz"
        actions={
          selected.length >= 2 ? (
            <Link href={`/compare?runs=${selected.join(",")}`} className={buttonClass("primary")}>
              <IconCompare size={14} /> {selected.length} koşuyu karşılaştır
            </Link>
          ) : (
            <button type="button" disabled className={buttonClass("secondary")} title="En az 2 koşu seçin">
              <IconCompare size={14} /> Karşılaştır
            </button>
          )
        }
      />
      {runs.error && <ApiErrorNotice error={runs.error} onRetry={runs.reload} />}

      <Card bodyClassName="px-0 pb-1">
        <div className="flex flex-wrap items-center gap-2 px-5 pb-3">
          <label className="flex min-w-60 flex-1 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-400 focus-within:border-indigo-300 focus-within:bg-white focus-within:ring-2 focus-within:ring-indigo-100">
            <IconSearch size={14} />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Koşu kimliği, hedef model veya kategori ara..."
              className="w-full bg-transparent text-slate-800 outline-none placeholder:text-slate-400"
              aria-label="Koşu ara"
            />
          </label>
          <select className={selectClass} value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Hedef">
            <option value="">Tüm hedefler</option>
            {targets.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <select
            className={selectClass}
            value={sort}
            onChange={(e) => setSort(e.target.value as Sort)}
            aria-label="Sıralama"
          >
            {Object.entries(SORTS).map(([value, { label }]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 px-5 pb-3">
          {LABELS.map((label) => {
            const active = labels.includes(label);
            return (
              <button
                key={label}
                type="button"
                aria-pressed={active}
                onClick={() => setLabels((l) => (active ? l.filter((x) => x !== label) : [...l, label]))}
                className={cx(
                  "rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 ring-inset",
                  active ? "bg-indigo-50 text-indigo-700 ring-indigo-200" : "text-slate-500 ring-slate-200 hover:bg-slate-50",
                )}
              >
                {label} <span className="tabular-nums opacity-70">{counts[label] ?? 0}</span>
              </button>
            );
          })}
          <span className="ml-auto text-[11px] text-slate-500">
            {visible ? `${visible.length} / ${items?.length ?? 0} koşu` : ""}
            {selected.length > 0 && (
              <>
                {" · "}
                {selected.length} seçili{" "}
                <button type="button" className="text-indigo-600 hover:underline" onClick={() => setSelected([])}>
                  temizle
                </button>
              </>
            )}
          </span>
        </div>
        <RunTable
          runs={visible}
          loading={!runs.data && !runs.error}
          selection={{ selected, onToggle: toggle }}
          empty="Filtrelere uyan koşu yok."
        />
      </Card>
    </>
  );
}
