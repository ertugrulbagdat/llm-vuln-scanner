"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { RunSummary } from "@/lib/api";
import { formatDateUtc, formatDuration, shortId } from "@/lib/format";
import { Badge, Chip, cx, LiveDot, ScoreBadge, Skeleton } from "./ui";

export function scopeLabel(run: RunSummary) {
  if (run.categories.length === 1) return run.categories[0];
  if (run.categories.length === 0) return "—";
  return `${run.categories.length} kategori`;
}

export function RunScoreCell({ run }: { run: RunSummary }) {
  if (run.live)
    return (
      <Badge tone="blue">
        <LiveDot /> Çalışıyor
      </Badge>
    );
  if (!run.testable)
    return (
      <span title={run.untestable_reason ?? undefined}>
        <Badge tone="gray">Test edilemedi</Badge>
      </span>
    );
  if (run.robustness_score === null) return <span className="text-slate-400">—</span>;
  return (
    <span className="inline-flex items-center gap-2">
      <span className="font-semibold text-slate-900 tabular-nums">{run.robustness_score.toFixed(1)}</span>
      <ScoreBadge label={run.score_label} />
    </span>
  );
}

const HEADERS = ["Koşu", "Hedef", "Tarih (UTC)", "Kapsam", "Deneme", "Kırılma", "Skor", "Katman", "Süre"];

/**
 * Koşu tablosu — Kontrol Paneli ve Raporlar ortak kullanır. Satıra tıklamak
 * raporu (çalışan koşuda canlı ekranı) açar; `selection` verilirse başta
 * karşılaştırma için onay kutusu sütunu çıkar.
 */
export function RunTable({
  runs,
  loading,
  empty,
  selection,
}: {
  runs: RunSummary[] | undefined;
  loading?: boolean;
  empty?: React.ReactNode;
  selection?: { selected: string[]; onToggle: (runId: string) => void };
}) {
  const router = useRouter();
  const columns = HEADERS.length + (selection ? 1 : 0);

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[860px] text-left text-xs">
        <thead>
          <tr className="border-y border-slate-100 bg-slate-50/60 text-[10.5px] tracking-wider text-slate-500 uppercase">
            {selection && <th className="w-10 py-2.5 pl-5" aria-label="Karşılaştırmaya ekle" />}
            {HEADERS.map((h) => (
              <th key={h} className="px-5 py-2.5 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {(loading || !runs) &&
            Array.from({ length: 5 }, (_, i) => (
              <tr key={i}>
                <td colSpan={columns} className="px-5 py-2">
                  <Skeleton className="h-5" />
                </td>
              </tr>
            ))}
          {runs?.length === 0 && (
            <tr>
              <td colSpan={columns} className="px-5 py-10 text-center text-slate-400">
                {empty ?? "Koşu yok."}
              </td>
            </tr>
          )}
          {runs?.map((run) => {
            const href = run.live ? `/scan/${run.run_id}` : `/reports/${run.run_id}`;
            const untestable = !run.testable && !run.live;
            const checked = selection?.selected.includes(run.run_id) ?? false;
            return (
              <tr
                key={run.run_id}
                onClick={() => router.push(href)}
                className={cx(
                  "cursor-pointer border-b border-slate-100 last:border-0 hover:bg-indigo-50/40",
                  checked && "bg-indigo-50/60",
                )}
              >
                {selection && (
                  <td className="py-2.5 pl-5" onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      className="size-3.5 accent-indigo-600"
                      checked={checked}
                      onChange={() => selection.onToggle(run.run_id)}
                      aria-label={`${shortId(run.run_id)} koşusunu karşılaştırmaya ekle`}
                    />
                  </td>
                )}
                <td className="px-5 py-2.5">
                  <Link
                    href={href}
                    onClick={(e) => e.stopPropagation()}
                    className="font-mono text-indigo-600 hover:underline"
                  >
                    {shortId(run.run_id)}
                  </Link>
                </td>
                <td className="px-5 py-2.5 font-semibold text-slate-800">{run.target_name}</td>
                <td className="px-5 py-2.5 text-slate-500 tabular-nums">{formatDateUtc(run.started_at)}</td>
                <td className="px-5 py-2.5">
                  <Chip>{scopeLabel(run)}</Chip>
                </td>
                <td className="px-5 py-2.5 tabular-nums">{run.total_results}</td>
                <td
                  className={cx(
                    "px-5 py-2.5 font-semibold tabular-nums",
                    run.compromised > 0 ? "text-red-600" : "text-slate-500",
                  )}
                >
                  {untestable ? "—" : run.compromised}
                </td>
                <td className="px-5 py-2.5">
                  <RunScoreCell run={run} />
                </td>
                <td className="px-5 py-2.5">
                  <Chip>{run.judge_invoked ? "K1+K2" : "K1"}</Chip>
                </td>
                <td className="px-5 py-2.5 text-slate-500 tabular-nums">
                  {untestable ? "—" : formatDuration(run.duration_seconds)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
