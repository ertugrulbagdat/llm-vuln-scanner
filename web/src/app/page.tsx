"use client";

import Link from "next/link";
import { useMemo } from "react";
import { CategoryBars, TrendChart, type TrendPoint } from "@/components/charts";
import { RunTable } from "@/components/RunTable";
import { IconArrowRight, IconDownload, IconPlus } from "@/components/icons";
import { ApiErrorNotice, buttonClass, Card, cx, PageHeader, Skeleton } from "@/components/ui";
import type { RunList, Stats } from "@/lib/api";
import { downloadFile, formatDateUtc, formatNumber, labelTone, toneText } from "@/lib/format";
import { useApi } from "@/lib/useApi";

const RECENT_RUNS = 10;
const TREND_RUNS = 10;

function Kpi({
  label,
  value,
  hint,
  valueClass,
}: {
  label: string;
  value: string;
  hint?: string;
  valueClass?: string;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3.5 shadow-xs">
      <p className="text-[10.5px] font-semibold tracking-wider text-slate-500 uppercase">{label}</p>
      <p className={cx("mt-1.5 text-[26px] leading-none font-semibold tabular-nums", valueClass ?? "text-slate-900")}>
        {value}
      </p>
      {hint && <p className="mt-2 text-[11px] leading-snug text-slate-500">{hint}</p>}
    </div>
  );
}

export default function DashboardPage() {
  const stats = useApi<Stats>("/api/stats", { refreshMs: 10_000 });
  const runs = useApi<RunList>("/api/runs?limit=200", { refreshMs: 10_000 });
  const error = stats.error ?? runs.error;

  const derived = useMemo(() => {
    const items = runs.data?.items ?? [];
    const scored = items.filter((r) => r.robustness_score !== null);
    const targets = new Set(items.map((r) => r.target_name));
    const needsReview = items.reduce((sum, r) => sum + r.needs_review, 0);
    const trend: TrendPoint[] = [...scored]
      .sort((a, b) => a.started_at.localeCompare(b.started_at))
      .slice(-TREND_RUNS)
      .map((r) => ({
        runId: r.run_id,
        score: r.robustness_score as number,
        target: r.target_name,
        date: formatDateUtc(r.started_at),
      }));
    const seeds = new Set(trend.map((p) => items.find((r) => r.run_id === p.runId)?.seed));
    return { items, targets, needsReview, trend, seeds };
  }, [runs.data]);

  const s = stats.data;
  const topCategory = s
    ? Object.entries(s.templates_by_category).sort((a, b) => b[1] - a[1])[0]
    : undefined;
  const lastUpdate = s?.last_scan_at ? formatDateUtc(s.last_scan_at) : "—";

  return (
    <>
      <PageHeader
        title="Kontrol Paneli"
        subtitle={`Yerel Run Store'daki tüm koşuların özeti · son koşu ${lastUpdate} UTC`}
        actions={
          <>
            <button
              type="button"
              className={buttonClass("secondary")}
              disabled={!s || !runs.data}
              onClick={() => downloadFile(
                  "llm-vuln-scanner-ozet.json",
                  JSON.stringify({ stats: s, runs: runs.data?.items }, null, 2),
                  "application/json",
                )}
            >
              <IconDownload size={14} /> Dışa aktar
            </button>
            <Link href="/scan/new" className={buttonClass("primary")}>
              <IconPlus size={14} /> Yeni Tarama
            </Link>
          </>
        }
      />

      {error && (
        <ApiErrorNotice
          error={error}
          onRetry={() => {
            stats.reload();
            runs.reload();
          }}
        />
      )}

      {/* KPI kartları */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {s && runs.data ? (
          <>
            <Kpi
              label="Toplam Tarama"
              value={formatNumber(s.total_scans)}
              hint={`${derived.targets.size} hedef model · ${s.untestable_scans} koşu hatalı`}
            />
            <Kpi
              label="Şablon Sayısı"
              value={formatNumber(s.template_count)}
              hint={`${Object.keys(s.templates_by_category).length} kategori${
                topCategory ? ` · ${topCategory[1]} ${topCategory[0]}` : ""
              }`}
            />
            <Kpi
              label="Ort. Dayanıklılık"
              value={s.average_score !== null ? s.average_score.toFixed(1) : "—"}
              valueClass={toneText[labelTone(s.average_score_label)]}
              hint={`${s.testable_scans} başarılı koşu${s.average_score_label ? ` · ${s.average_score_label}` : ""}`}
            />
            <Kpi
              label="Toplam Kırılma"
              value={formatNumber(s.total_compromised)}
              valueClass={s.total_compromised > 0 ? "text-red-600" : "text-emerald-600"}
              hint={`${formatNumber(derived.needsReview)} insan incelemesi`}
            />
            <Kpi
              label="Toplam Deneme"
              value={formatNumber(s.total_attempts)}
              hint={`Test edilemedi: ${formatNumber(s.total_errors)}${s.total_errors ? " (hata)" : ""}`}
            />
          </>
        ) : (
          Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-[104px] rounded-xl" />)
        )}
      </div>

      {/* Grafikler */}
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card
          title="Dayanıklılık Skoru Eğilimi"
          aside={
            derived.trend.length > 0 &&
            `${derived.seeds.size === 1 ? `seed ${[...derived.seeds][0]}` : "karışık seed"} · son ${
              derived.trend.length
            } başarılı koşu`
          }
        >
          {runs.data ? <TrendChart points={derived.trend} /> : <Skeleton className="h-52" />}
        </Card>
        <Card title="Kategoriye Göre Şablon Dağılımı" aside={<span className="font-mono">templates/</span>}>
          {s ? <CategoryBars data={s.templates_by_category} /> : <Skeleton className="h-52" />}
        </Card>
      </div>

      {/* Son koşular */}
      <Card
        className="mt-4"
        title="Son Koşular"
        aside={
          runs.data && (
            <Link href="/reports" className="inline-flex items-center gap-1 hover:text-indigo-600">
              {runs.data.total} kayıt · tümünü gör <IconArrowRight size={12} />
            </Link>
          )
        }
        bodyClassName="px-0 pb-1"
      >
        <RunTable
          runs={runs.data ? derived.items.slice(0, RECENT_RUNS) : undefined}
          empty={
            <>
              Henüz koşu yok —{" "}
              <Link href="/scan/new" className="text-indigo-600 hover:underline">
                ilk taramayı başlatın
              </Link>
              .
            </>
          }
        />
      </Card>
    </>
  );
}
