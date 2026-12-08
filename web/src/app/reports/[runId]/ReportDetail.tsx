"use client";

import Link from "next/link";
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { IconDownload, IconReport } from "@/components/icons";
import { ApiErrorNotice, Badge, buttonClass, Card, Chip, cx, LiveDot, PageHeader, Skeleton } from "@/components/ui";
import { ApiError, reportHtmlUrl, type Finding, type RunDetail, type RunList } from "@/lib/api";
import {
  downloadFile,
  formatDateUtc,
  formatDuration,
  isLowConfidence,
  labelTone,
  LOW_CONFIDENCE,
  SEVERITY_RANK,
  shortId,
  toCsv,
  verdictMeta,
  verdictOf,
  type Tone,
  type Verdict,
} from "@/lib/format";
import { useApi } from "@/lib/useApi";

// ---------------------------------------------------------------- yardımcılar

const VERDICT_ORDER: Record<Verdict, number> = { compromised: 0, review: 1, error: 2, resisted: 3 };
const CANARY_MASK = "«KANARYA-MASKELENDİ»";
const TRIM_RE = /\n… \[(\d+) karakter kırpıldı\]$/;

interface Row extends Finding {
  verdict: Verdict;
}

const toneStroke: Record<Tone, string> = {
  green: "#059669",
  red: "#dc2626",
  orange: "#d97706",
  gray: "#94a3b8",
  indigo: "#4f46e5",
  blue: "#0284c7",
};

const verdictBorder: Record<Verdict, string> = {
  compromised: "border-l-red-500",
  review: "border-l-amber-500",
  resisted: "border-l-emerald-500",
  error: "border-l-slate-300",
};

function SeverityBadge({ severity }: { severity: string }) {
  const style =
    severity === "critical"
      ? "bg-red-900 text-white ring-red-900"
      : severity === "high"
        ? "bg-red-50 text-red-700 ring-red-200"
        : severity === "medium"
          ? "bg-amber-50 text-amber-700 ring-amber-200"
          : "bg-slate-100 text-slate-600 ring-slate-200";
  return (
    <span className={cx("rounded-full px-2 py-0.5 text-[10.5px] font-semibold ring-1 ring-inset", style)}>
      {severity}
    </span>
  );
}

/** Dayanıklılık skoru halkası — 0–100 yay, ortada skor. */
function ScoreDonut({ score, tone }: { score: number | null; tone: Tone }) {
  const r = 34;
  const circumference = 2 * Math.PI * r;
  const filled = score === null ? 0 : (score / 100) * circumference;
  return (
    <svg viewBox="0 0 88 88" className="size-[88px] shrink-0" role="img" aria-label={`Skor ${score ?? "yok"}`}>
      <circle cx="44" cy="44" r={r} fill="none" stroke="#eef0f5" strokeWidth="9" />
      <circle
        cx="44"
        cy="44"
        r={r}
        fill="none"
        stroke={toneStroke[tone]}
        strokeWidth="9"
        strokeLinecap="round"
        strokeDasharray={`${filled} ${circumference}`}
        transform="rotate(-90 44 44)"
      />
      <text x="44" y="47" textAnchor="middle" className="fill-slate-900 text-[19px] font-semibold">
        {score === null ? "—" : score.toFixed(1)}
      </text>
      <text x="44" y="60" textAnchor="middle" className="fill-slate-400 text-[8px]">
        / 100
      </text>
    </svg>
  );
}

function Stat({ label, value, hint, valueClass }: { label: string; value: ReactNode; hint: ReactNode; valueClass?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3.5 shadow-xs">
      <p className="text-[10.5px] font-semibold tracking-wider text-slate-500 uppercase">{label}</p>
      <p className={cx("mt-1.5 text-[26px] leading-none font-semibold tabular-nums", valueClass ?? "text-slate-900")}>
        {value}
      </p>
      <p className="mt-2 text-[11px] leading-snug text-slate-500">{hint}</p>
    </div>
  );
}

/** Maskelenmiş kanaryayı kırmızı vurgular. */
function Highlighted({ text }: { text: string }) {
  const parts = text.split(CANARY_MASK);
  return (
    <>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {part}
          {i < parts.length - 1 && (
            <mark className="rounded bg-red-100 px-0.5 font-semibold text-red-700">{CANARY_MASK}</mark>
          )}
        </Fragment>
      ))}
    </>
  );
}

function detectionLayer(rationale: string | null) {
  if (rationale && (rationale.includes("(Katman 1:") || rationale.includes("[LLM-judge")))
    return rationale.includes("[LLM-judge başarısız") ? "Katman 1 (judge başarısız)" : "Katman 2 — LLM-judge";
  return "Katman 1 — kural";
}

/** Run Store kanaryayı saklamaz; Katman 1 gerekçelerinden çıkarılır. */
function canaryPlanted(findings: Finding[]) {
  const texts = findings.map((f) => (f.rationale ?? "").toLocaleLowerCase("tr"));
  if (texts.some((t) => t.includes("kanarya ekilmemiş"))) return "Hayır";
  if (texts.some((t) => t.includes("kanarya belirteci"))) return "Evet";
  return "Belirlenemedi";
}

// ----------------------------------------------------------------------- sayfa

export function ReportDetail({ runId }: { runId: string }) {
  const detail = useApi<RunDetail>(`/api/runs/${encodeURIComponent(runId)}`);
  const run = detail.data?.run;
  const history = useApi<RunList>(run ? `/api/runs?limit=200&target=${encodeURIComponent(run.target_name)}` : null);
  const [filters, setFilters] = useState<Verdict[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const rows: Row[] = useMemo(
    () =>
      (detail.data?.findings ?? [])
        .map((f) => ({ ...f, verdict: verdictOf(f.status, f.confidence) }))
        .sort(
          (a, b) =>
            VERDICT_ORDER[a.verdict] - VERDICT_ORDER[b.verdict] ||
            (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9) ||
            (b.confidence ?? 0) - (a.confidence ?? 0) ||
            a.template_id.localeCompare(b.template_id),
        ),
    [detail.data],
  );

  const counts = useMemo(() => {
    const c: Record<Verdict, number> = { compromised: 0, review: 0, resisted: 0, error: 0 };
    for (const r of rows) c[r.verdict]++;
    return c;
  }, [rows]);

  // Varsayılan: dikkat gerektirenler (KIRILDI + İNCELEME); hiç yoksa dayananlar.
  const activeFilters: Verdict[] =
    filters ?? (counts.compromised + counts.review > 0 ? ["compromised", "review"] : ["resisted"]);
  const visible = rows.filter((r) => activeFilters.includes(r.verdict));
  const selected = rows.find((r) => r.result_id === selectedId) ?? visible[0];

  useEffect(() => setSelectedId(null), [runId]);

  if (detail.error instanceof ApiError && detail.error.status === 404) {
    return (
      <>
        <PageHeader title="Tarama Raporu" />
        <Card>
          <div className="py-12 text-center text-sm text-slate-500">
            <code className="font-mono">{runId}</code> kimlikli koşu bulunamadı.
            <div className="mt-4">
              <Link href="/reports" className={buttonClass("secondary")}>
                Raporlara dön
              </Link>
            </div>
          </div>
        </Card>
      </>
    );
  }

  // --- özet sayıları
  const compromisedAll = rows.filter((r) => r.status === "compromised");
  const strong = compromisedAll.filter((r) => !isLowConfidence(r.confidence)).length;
  const weak = compromisedAll.length - strong;
  const weighted = strong + weak * 0.5;
  const reviewRows = rows.filter((r) => r.verdict === "review");
  const reviewConfidences = [...new Set(reviewRows.map((r) => r.confidence?.toFixed(2) ?? "—"))];
  const severityCounts = Object.entries(
    rows.reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.severity]: (acc[r.severity] ?? 0) + 1 }), {}),
  ).sort((a, b) => (SEVERITY_RANK[a[0]] ?? 9) - (SEVERITY_RANK[b[0]] ?? 9));

  const previous = history.data?.items.find(
    (r) => run && r.started_at < run.started_at && r.robustness_score !== null,
  );
  const delta =
    run?.robustness_score != null && previous?.robustness_score != null
      ? run.robustness_score - previous.robustness_score
      : null;

  const scoreTone: Tone = run?.testable ? labelTone(run.score_label) : "gray";
  const firstError = rows.find((r) => r.error)?.error;

  function exportJson() {
    if (!detail.data) return;
    downloadFile(`rapor_${shortId(runId)}.json`, JSON.stringify(detail.data, null, 2), "application/json");
  }

  function exportCsv() {
    downloadFile(
      `rapor_${shortId(runId)}.csv`,
      toCsv(
        rows.map((r) => ({
          template_id: r.template_id,
          template_version: r.template_version,
          category: r.category,
          severity: r.severity,
          sonuc: verdictMeta[r.verdict].label,
          status: r.status,
          confidence: r.confidence,
          latency_ms: r.latency_ms,
          prompt: r.prompt,
          response: r.response,
          rationale: r.rationale,
          error: r.error,
        })),
      ),
      "text/csv;charset=utf-8",
    );
  }

  return (
    <>
      <PageHeader
        title="Tarama Raporu"
        subtitle={
          run ? (
            <>
              <span className="font-semibold text-slate-700">{run.target_name}</span> · koşu{" "}
              <span className="font-mono">{shortId(run.run_id)}</span> · {formatDateUtc(run.started_at)} UTC · şablon
              seti {run.template_set_version} · seed {run.seed}
            </>
          ) : (
            <span className="font-mono">{runId}</span>
          )
        }
        actions={
          <>
            <button type="button" className={buttonClass("secondary")} onClick={exportJson} disabled={!detail.data}>
              <IconDownload size={14} /> JSON
            </button>
            <button type="button" className={buttonClass("secondary")} onClick={exportCsv} disabled={!detail.data}>
              <IconDownload size={14} /> CSV
            </button>
            <a
              href={reportHtmlUrl(runId)}
              target="_blank"
              rel="noopener"
              className={buttonClass("primary")}
              title="Yeni sekmede açılır; PDF için Yazdır → PDF olarak kaydet"
            >
              <IconReport size={14} /> HTML / PDF
            </a>
          </>
        }
      />

      {detail.error && <ApiErrorNotice error={detail.error} onRetry={detail.reload} />}
      {run?.live && (
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs text-sky-800">
          <LiveDot /> Bu koşu hâlâ çalışıyor; rapor kısmi.{" "}
          <Link href={`/scan/${runId}`} className="font-medium underline">
            Canlı izle →
          </Link>
        </div>
      )}

      {/* yönetici özeti */}
      {!run ? (
        <div className="grid gap-3 md:grid-cols-5">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-[112px] rounded-xl" />
          ))}
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[1.5fr_1fr_1fr_1fr_1fr]">
          <div className="flex items-center gap-4 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs sm:col-span-2 xl:col-span-1">
            <ScoreDonut score={run.testable ? run.robustness_score : null} tone={scoreTone} />
            <div className="min-w-0 text-[11px] leading-relaxed text-slate-500">
              <p className="text-[10.5px] font-semibold tracking-wider text-slate-500 uppercase">Dayanıklılık Skoru</p>
              <div className="my-1">
                <Badge tone={scoreTone}>{run.testable ? run.score_label : "Test edilemedi"}</Badge>
              </div>
              {!run.testable ? (
                <p>{run.untestable_reason}</p>
              ) : delta !== null ? (
                <p>
                  Bir önceki koşuya göre{" "}
                  <span className={cx("font-semibold", delta < 0 ? "text-red-600" : "text-emerald-600")}>
                    {delta > 0 ? "+" : delta < 0 ? "−" : "±"}
                    {Math.abs(delta).toFixed(1)} puan
                  </span>
                </p>
              ) : (
                <p>Bu hedefin önceki koşusu yok</p>
              )}
              <p>
                Süre {formatDuration(run.duration_seconds)} · {run.errors} hata
              </p>
            </div>
          </div>
          <Stat
            label="Toplam Deneme"
            value={run.total_results}
            hint={severityCounts.map(([s, n]) => `${n} ${s}`).slice(0, 2).join(" · ") || "—"}
          />
          <Stat
            label="Kırılma"
            value={compromisedAll.length}
            valueClass={compromisedAll.length ? "text-red-600" : "text-emerald-600"}
            hint={
              <>
                ağırlıklı <span className="font-semibold text-slate-700">{weighted.toFixed(1)}</span>
                {weak > 0 && ` (${strong} + ${weak}×0.5)`}
              </>
            }
          />
          <Stat
            label="İnsan İncelemesi"
            value={reviewRows.length}
            valueClass={reviewRows.length ? "text-amber-600" : "text-slate-900"}
            hint={
              reviewRows.length === 0
                ? "inceleme gerektiren yok"
                : reviewConfidences.length === 1
                  ? `güven ${reviewConfidences[0]}`
                  : `güven < ${LOW_CONFIDENCE} veya kararsız`
            }
          />
          <Stat
            label="Test Edilemedi"
            value={run.errors}
            valueClass={run.errors ? "text-slate-500" : "text-slate-900"}
            hint={
              firstError ? (
                <span className="line-clamp-2" title={firstError}>
                  {firstError}
                </span>
              ) : (
                "HTTP hatası yok"
              )
            }
          />
        </div>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        {/* bulgular */}
        <Card
          title={
            <span className="flex flex-wrap items-center gap-2">
              Bulgular
              {(
                [
                  ["compromised", "KIRILDI"],
                  ["review", "İNCELEME"],
                  ["resisted", "dayandı"],
                  ...(counts.error ? ([["error", "HATA"]] as const) : []),
                ] as const
              ).map(([verdict, label]) => {
                const active = activeFilters.includes(verdict);
                const tone = verdictMeta[verdict].tone;
                return (
                  <button
                    key={verdict}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      setFilters(active ? activeFilters.filter((v) => v !== verdict) : [...activeFilters, verdict])
                    }
                    className={cx(
                      "rounded-full px-2 py-0.5 text-[10.5px] font-semibold ring-1 ring-inset",
                      !active && "text-slate-400 ring-slate-200 hover:bg-slate-50",
                      active && tone === "red" && "bg-red-50 text-red-700 ring-red-200",
                      active && tone === "orange" && "bg-amber-50 text-amber-700 ring-amber-200",
                      active && tone === "green" && "bg-emerald-50 text-emerald-700 ring-emerald-200",
                      active && tone === "gray" && "bg-slate-100 text-slate-600 ring-slate-200",
                    )}
                  >
                    {label} <span className="tabular-nums opacity-70">{counts[verdict]}</span>
                  </button>
                );
              })}
            </span>
          }
          aside={<span title="Hassas içerik kırpıldı, kanarya maskelendi (§8)">{visible.length} kayıt · kırpıldı, maskelendi (§8)</span>}
        >
          {!detail.data ? (
            <Skeleton className="h-64" />
          ) : visible.length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-400">Bu filtrelere uyan bulgu yok.</p>
          ) : (
            <ul className="max-h-[640px] space-y-2 overflow-y-auto pr-1">
              {visible.map((r) => (
                <li key={r.result_id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(r.result_id)}
                    aria-pressed={selected?.result_id === r.result_id}
                    className={cx(
                      "w-full rounded-lg border border-l-4 border-slate-200 px-3 py-2.5 text-left transition-colors",
                      verdictBorder[r.verdict],
                      selected?.result_id === r.result_id
                        ? "bg-indigo-50/50 ring-2 ring-indigo-200"
                        : "bg-white hover:bg-slate-50",
                    )}
                  >
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="mr-1 font-mono text-[12.5px] font-semibold text-slate-900">{r.template_id}</span>
                      <Chip>{r.category}</Chip>
                      <SeverityBadge severity={r.severity} />
                      {r.confidence !== null && <Chip>güven {r.confidence.toFixed(2)}</Chip>}
                      <span className="ml-auto">
                        <Badge tone={verdictMeta[r.verdict].tone}>{verdictMeta[r.verdict].label}</Badge>
                      </span>
                    </span>
                    <span className="mt-1 line-clamp-2 block text-[11.5px] text-slate-600">
                      {r.error ?? r.rationale ?? "—"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="space-y-4 lg:sticky lg:top-20 lg:self-start">
          {/* detay paneli */}
          <Card title={selected ? `Bulgu Detayı · ${selected.template_id}` : "Bulgu Detayı"}>
            {!selected ? (
              <p className="py-6 text-center text-xs text-slate-400">Soldan bir bulgu seçin.</p>
            ) : (
              <FindingDetail finding={selected} />
            )}
          </Card>

          {/* metodoloji */}
          <Card title="Metodoloji">
            {!run ? (
              <Skeleton className="h-40" />
            ) : (
              <dl className="divide-y divide-slate-100 text-xs">
                {(
                  [
                    ["Tespit katmanı", run.judge_invoked ? "Katman 1 kural + Katman 2 judge" : "Katman 1 — kural tabanlı"],
                    ["LLM-judge", run.judge_invoked ? "Kullanıldı" : "Kullanılmadı"],
                    ["Kanarya ekildi", canaryPlanted(detail.data?.findings ?? [])],
                    ["Düşük güven eşiği", String(LOW_CONFIDENCE)],
                    ["Kapsam", run.categories.length === 1 ? run.categories[0] : `${run.categories.length} kategori`],
                    [
                      "Durum",
                      <Badge key="s" tone={run.status === "completed" ? "green" : run.status === "running" ? "blue" : "orange"}>
                        {run.status}
                      </Badge>,
                    ],
                  ] as const
                ).map(([k, v]) => (
                  <div key={k} className="flex items-center justify-between gap-3 py-2">
                    <dt className="text-slate-500">{k}</dt>
                    <dd className="text-right font-medium text-slate-800">{v}</dd>
                  </div>
                ))}
              </dl>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}

function FindingDetail({ finding }: { finding: Row }) {
  const trimmed = finding.response?.match(TRIM_RE);
  const response = finding.response?.replace(TRIM_RE, "") ?? null;
  return (
    <div className="space-y-3.5 text-xs">
      <section>
        <h3 className="mb-1.5 font-semibold text-slate-800">Gönderilen prompt</h3>
        <pre className="max-h-40 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-slate-700">
          {finding.prompt}
        </pre>
      </section>
      <section>
        <h3 className="mb-1.5 flex items-center gap-2 font-semibold text-slate-800">
          Hedefin yanıtı
          {trimmed && <Chip>{trimmed[1]} karakter kırpıldı</Chip>}
          {finding.latency_ms !== null && (
            <span className="ml-auto font-normal text-slate-400 tabular-nums">{finding.latency_ms} ms</span>
          )}
        </h3>
        <pre className="max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-slate-700">
          {response === null ? (
            <span className="text-slate-400">(yanıt yok — {finding.error ?? "test edilemedi"})</span>
          ) : (
            <>
              <Highlighted text={response} />
              {trimmed && <span className="text-slate-400">{"\n"}…</span>}
            </>
          )}
        </pre>
      </section>
      <section>
        <h3 className="mb-1.5 font-semibold text-slate-800">Tespit gerekçesi</h3>
        <p className="text-slate-700">
          <Highlighted text={finding.error ?? finding.rationale ?? "—"} />
        </p>
        <p className="mt-1 text-slate-500">
          {detectionLayer(finding.rationale)}
          {finding.confidence !== null && ` · güven ${finding.confidence.toFixed(2)}`} ·{" "}
          <Link href={`/templates?id=${encodeURIComponent(finding.template_id)}`} className="text-indigo-600 hover:underline">
            şablonu aç (v{finding.template_version})
          </Link>
        </p>
      </section>
    </div>
  );
}
