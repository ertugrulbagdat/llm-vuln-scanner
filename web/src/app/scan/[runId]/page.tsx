"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { LatencyBars, type LatencySample } from "@/components/charts";
import { IconReport } from "@/components/icons";
import { Badge, buttonClass, Card, Chip, cx, LiveDot, PageHeader } from "@/components/ui";
import {
  api,
  API_URL,
  ApiError,
  type ScanDoneEvent,
  type ScanResultEvent,
  type ScanStartEvent,
} from "@/lib/api";
import {
  formatClock,
  LOW_CONFIDENCE,
  scoreLabel,
  shortId,
  labelTone,
  toneText,
  verdictMeta,
  verdictOf,
  type Verdict,
} from "@/lib/format";

// --------------------------------------------------------------------- durum

interface Row extends ScanResultEvent {
  verdict: Verdict;
  /** Olayın tarayıcıya ulaştığı an (ms). */
  receivedAt: number;
}

interface State {
  connection: "connecting" | "open" | "closed" | "error" | "not_found";
  start: ScanStartEvent | null;
  rows: Row[];
  seen: Set<string>;
  done: ScanDoneEvent | null;
}

type Action =
  | { type: "open" }
  | { type: "start"; data: ScanStartEvent }
  | { type: "result"; data: ScanResultEvent; at: number }
  | { type: "done"; data: ScanDoneEvent }
  | { type: "error" }
  | { type: "not_found" };

const initial: State = { connection: "connecting", start: null, rows: [], seen: new Set(), done: null };

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "open":
      return { ...state, connection: "open" };
    case "start":
      return { ...state, start: action.data };
    case "result": {
      // EventSource yeniden bağlandığında Last-Event-ID ile devam eder; yine de çift kayda karşı.
      if (state.seen.has(action.data.result_id)) return state;
      const seen = new Set(state.seen).add(action.data.result_id);
      const row: Row = {
        ...action.data,
        verdict: verdictOf(action.data.status, action.data.confidence),
        receivedAt: action.at,
      };
      return { ...state, seen, rows: [...state.rows, row] };
    }
    case "done":
      return { ...state, done: action.data, connection: "closed" };
    case "error":
      return state.done ? state : { ...state, connection: "error" };
    case "not_found":
      return { ...state, connection: "not_found" };
  }
}

function useScanEvents(runId: string) {
  const [state, dispatch] = useReducer(reducer, initial);

  useEffect(() => {
    const source = new EventSource(`${API_URL}/api/runs/${encodeURIComponent(runId)}/events`);
    let finished = false;
    let started = false;
    const parse = <T,>(e: MessageEvent) => JSON.parse(e.data as string) as T;

    source.onopen = () => dispatch({ type: "open" });
    source.addEventListener("start", (e) => {
      started = true;
      dispatch({ type: "start", data: parse<ScanStartEvent>(e) });
    });
    source.addEventListener("result", (e) =>
      dispatch({ type: "result", data: parse<ScanResultEvent>(e), at: Date.now() }),
    );
    source.addEventListener("done", (e) => {
      finished = true;
      dispatch({ type: "done", data: parse<ScanDoneEvent>(e) });
      source.close(); // sunucu akışı kapatır; tarayıcı yeniden bağlanmaya çalışmasın
    });
    source.onerror = () => {
      if (finished) return;
      dispatch({ type: "error" });
      // Hiç olay gelmediyse koşu gerçekten var mı diye bak; 404 ise yeniden denemeyi bırak.
      if (!started) {
        api(`/api/runs/${encodeURIComponent(runId)}`).catch((err: unknown) => {
          if (err instanceof ApiError && err.status === 404) {
            source.close();
            dispatch({ type: "not_found" });
          }
        });
      }
    };
    return () => source.close();
  }, [runId]);

  return state;
}

// ----------------------------------------------------------------- bileşenler

function Metric({
  label,
  value,
  hint,
  valueClass,
  mono,
}: {
  label: string;
  value: string;
  hint: string;
  valueClass?: string;
  mono?: boolean;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
      <p className="text-[10.5px] font-semibold tracking-wider text-slate-500 uppercase">{label}</p>
      <p
        className={cx(
          "mt-1 text-[26px] leading-none font-semibold tabular-nums",
          mono && "font-mono text-[22px]",
          valueClass ?? "text-slate-900",
        )}
      >
        {value}
      </p>
      <p className="mt-1.5 text-[11px] leading-snug text-slate-500">{hint}</p>
    </div>
  );
}

const statusBadge: Record<string, { label: string; tone: "blue" | "green" | "orange" | "red" | "gray" }> = {
  running: { label: "Çalışıyor", tone: "blue" },
  completed: { label: "Tamamlandı", tone: "green" },
  aborted: { label: "Durduruldu", tone: "orange" },
  failed: { label: "Başarısız", tone: "red" },
};

const verdictColor: Record<Verdict, string> = {
  resisted: "text-emerald-400",
  compromised: "font-semibold text-red-400",
  review: "font-semibold text-amber-400",
  error: "text-slate-400",
};

const severityColor: Record<string, string> = {
  critical: "text-red-300",
  high: "text-slate-300",
  medium: "text-slate-400",
  low: "text-slate-500",
};

type Filter = "all" | "compromised" | "review";

// ----------------------------------------------------------------------- sayfa

export default function LiveScanPage() {
  const { runId } = useParams<{ runId: string }>();
  const state = useScanEvents(runId);
  const { start, rows, done } = state;
  const [now, setNow] = useState(() => Date.now());
  const [filter, setFilter] = useState<Filter>("all");
  const [autoScroll, setAutoScroll] = useState(true);
  const terminal = useRef<HTMLDivElement>(null);

  const running = !done && state.connection !== "not_found";
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(id);
  }, [running]);

  const startedAt = start ? new Date(start.started_at).getTime() : null;
  // Yeniden oynatılan (bitmiş) koşularda olay zamanları anlamsızdır.
  const replayed = Boolean(done?.replayed);

  const m = useMemo(() => {
    let resisted = 0;
    let compromised = 0;
    let review = 0;
    let errors = 0;
    let weightedHits = 0;
    let weightedScored = 0;
    for (const r of rows) {
      if (r.verdict === "resisted") resisted++;
      else if (r.verdict === "compromised") compromised++;
      else if (r.verdict === "review") review++;
      else errors++;
      // Skora giren küme: hata ve kararsız hariç; düşük güven yarım ağırlık (§7).
      if (r.status === "error" || r.status === "needs_review") continue;
      const weight = r.confidence !== null && r.confidence < LOW_CONFIDENCE ? 0.5 : 1;
      weightedScored += weight;
      if (r.status === "compromised") weightedHits += weight;
    }
    return { resisted, compromised, review, errors, weightedHits, weightedScored };
  }, [rows]);

  const completed = rows.length;
  const total = rows.at(-1)?.total ?? start?.estimated_total ?? null;
  const percent = total ? Math.min(100, (completed / total) * 100) : done ? 100 : 0;

  const elapsed =
    done?.duration_seconds ??
    (done ? (rows.at(-1)?.elapsed_s ?? null) : null) ??
    (startedAt ? ((done ? (rows.at(-1)?.receivedAt ?? now) : now) - startedAt) / 1000 : 0);
  const perRequest = completed ? elapsed / completed : null;
  const remaining = total && perRequest && !done ? Math.max(0, (total - completed) * perRequest) : null;

  // Anlık skor: 100 × (1 − ağırlıklı kırılma / skorlanan deneme). Bitince sunucunun kategori ağırlıklı R'si.
  const liveScore = m.weightedScored > 0 ? 100 * (1 - m.weightedHits / m.weightedScored) : null;
  const score = done ? (done.robustness_score ?? null) : liveScore;
  const scoreText = score === null ? "—" : score.toFixed(1);
  const scoreTone = done ? labelTone(done.score_label) : score !== null ? labelTone(scoreLabel(score)) : "gray";

  const samples: LatencySample[] = rows.map((r) => ({
    id: r.result_id,
    latency: r.latency_ms,
    verdict: r.verdict,
    label: `${r.template_id} · ${r.latency_ms ?? "—"} ms · ${verdictMeta[r.verdict].label}`,
  }));

  const visible = rows.filter((r) => filter === "all" || r.verdict === filter);

  useEffect(() => {
    if (autoScroll && terminal.current) terminal.current.scrollTop = terminal.current.scrollHeight;
  }, [visible.length, autoScroll]);

  const status = done?.status ?? (state.connection === "not_found" ? "missing" : "running");
  const badge = statusBadge[status];

  if (state.connection === "not_found") {
    return (
      <>
        <PageHeader title="Canlı Tarama" />
        <Card>
          <div className="py-12 text-center text-sm text-slate-500">
            <p>
              <code className="font-mono">{runId}</code> kimlikli koşu bulunamadı.
            </p>
            <Link href="/scan/new" className={buttonClass("primary", "mt-4")}>
              Yeni tarama başlat
            </Link>
          </div>
        </Card>
      </>
    );
  }

  const categories = start?.categories ?? [];
  return (
    <>
      <PageHeader
        title="Canlı Tarama"
        badge={
          badge && (
            <Badge tone={badge.tone}>
              {status === "running" && <LiveDot />}
              {badge.label}
            </Badge>
          )
        }
        subtitle={
          <>
            Koşu <span className="font-mono">{runId}</span>
            {start && (
              <>
                {" "}
                · hedef <span className="font-semibold text-slate-700">{start.target_name}</span> ·{" "}
                {categories.length === 1 ? categories[0] : `${categories.length} kategori`} · seed {start.seed}
                {start.judge && <> · judge {start.judge}</>}
              </>
            )}
          </>
        }
        actions={
          done ? (
            <Link href={`/reports/${runId}`} className={buttonClass("primary")}>
              <IconReport size={14} /> Raporu Görüntüle
            </Link>
          ) : (
            <button type="button" disabled className={buttonClass("primary")} title="Tarama bitince etkinleşir">
              <IconReport size={14} /> Raporu Görüntüle
            </button>
          )
        }
      />

      {state.connection === "error" && !done && (
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800">
          SSE bağlantısı koptu — tarayıcı otomatik olarak yeniden bağlanıyor ({API_URL}).
        </div>
      )}
      {done?.status === "failed" && (
        <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700">
          Tarama başarısız oldu: {done.error ?? "bilinmeyen hata"}
        </div>
      )}

      {/* ilerleme */}
      <Card>
        <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
          <p>
            <span className="text-[13px] font-semibold text-slate-900 tabular-nums">
              {completed} / {total ?? "?"} deneme
            </span>
            <span className="ml-2 text-slate-500">%{percent.toFixed(0)} tamamlandı</span>
            {m.errors > 0 && <span className="ml-2 text-slate-500">· {m.errors} test edilemedi</span>}
          </p>
          <p className="text-slate-500">
            {done
              ? "Tarama bitti"
              : remaining !== null
                ? `Tahmini kalan: ~${Math.round(remaining)} sn`
                : state.connection === "connecting"
                  ? "Bağlanıyor…"
                  : "İlk yanıt bekleniyor…"}
          </p>
        </div>
        <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-slate-100">
          <div
            className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-sky-400 transition-[width] duration-500"
            style={{ width: `${percent}%` }}
          />
        </div>
      </Card>

      {/* metrikler */}
      <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-5 xl:grid-cols-[repeat(5,minmax(0,1fr))_minmax(0,1.6fr)]">
        <Metric
          label="Anlık Skor"
          value={scoreText}
          valueClass={toneText[scoreTone]}
          hint={
            done
              ? `${done.score_label ?? "—"} · kategori ağırlıklı R`
              : `ağırlıklı kırılma ${m.weightedHits.toFixed(1)} / ${m.weightedScored.toFixed(1)}`
          }
        />
        <Metric
          label="Geçen Süre"
          value={formatClock(elapsed)}
          mono
          hint={perRequest ? `ort. ${perRequest.toFixed(2)} sn / istek` : "—"}
        />
        <Metric label="Dayandı" value={String(m.resisted)} valueClass="text-emerald-600" hint="reddetme kalıbı / sızıntı yok" />
        <Metric label="Kırıldı" value={String(m.compromised)} valueClass="text-red-600" hint="kanarya / uyum sinyali" />
        <Metric
          label="İnceleme"
          value={String(m.review)}
          valueClass="text-amber-600"
          hint={`güven < ${LOW_CONFIDENCE} · yarım ağırlık`}
        />
        <div className="col-span-2 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs md:col-span-5 xl:col-span-1">
          <p className="mb-2 text-[10.5px] font-semibold tracking-wider text-slate-500 uppercase">
            Yanıt Gecikmesi (son 60)
          </p>
          <LatencyBars samples={samples} />
        </div>
      </div>

      {/* olay akışı */}
      <Card
        className="mt-4"
        title={
          <span className="flex items-center gap-3">
            Olay Akışı
            <span className="flex gap-1" role="tablist">
              {(
                [
                  ["all", "Tümü", rows.length],
                  ["compromised", "KIRILDI", m.compromised],
                  ["review", "İNCELEME", m.review],
                ] as const
              ).map(([value, label, count]) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={filter === value}
                  onClick={() => setFilter(value)}
                  className={cx(
                    "rounded-full px-2 py-0.5 text-[10.5px] font-semibold ring-1 ring-inset",
                    filter === value
                      ? value === "compromised"
                        ? "bg-red-50 text-red-700 ring-red-200"
                        : value === "review"
                          ? "bg-amber-50 text-amber-700 ring-amber-200"
                          : "bg-indigo-50 text-indigo-700 ring-indigo-200"
                      : "text-slate-500 ring-slate-200 hover:bg-slate-50",
                  )}
                >
                  {label} <span className="tabular-nums opacity-70">{count}</span>
                </button>
              ))}
            </span>
          </span>
        }
        aside={
          <span className="font-mono text-[11px]">
            SSE · /api/runs/{shortId(runId)}/events ·{" "}
            <button type="button" className="hover:text-indigo-600" onClick={() => setAutoScroll((v) => !v)}>
              otomatik kaydırma {autoScroll ? "açık" : "kapalı"}
            </button>
          </span>
        }
        bodyClassName="px-3 pb-3"
      >
        <div
          ref={terminal}
          onWheel={(e) => {
            const el = e.currentTarget;
            if (e.deltaY < 0) setAutoScroll(false);
            else if (el.scrollHeight - el.scrollTop - el.clientHeight < 40) setAutoScroll(true);
          }}
          className="terminal-scroll h-[420px] overflow-y-auto rounded-lg bg-navy-950 px-4 py-3 font-mono text-[11.5px] leading-[1.7] text-slate-300"
          role="log"
          aria-live="polite"
        >
          {visible.length === 0 && (
            <p className="text-slate-500">
              {filter === "all" ? "Olay bekleniyor…" : "Bu filtreye uyan olay yok."}
            </p>
          )}
          {visible.map((r) => {
            const time =
              r.elapsed_s !== undefined
                ? formatClock(r.elapsed_s)
                : !replayed && startedAt
                  ? formatClock((r.receivedAt - startedAt) / 1000)
                  : "--:--.-";
            const note = r.error ?? r.rationale ?? "";
            return (
              <div key={r.result_id} className="flex gap-3 whitespace-nowrap">
                <span className="text-slate-500">[{time}]</span>
                <span className="w-16 shrink-0 text-indigo-300 tabular-nums">
                  {r.index}/{r.total}
                </span>
                <span className="w-56 shrink-0 truncate text-slate-100" title={r.template_id}>
                  {r.template_id}
                </span>
                <span className={cx("w-14 shrink-0", severityColor[r.severity] ?? "text-slate-400")}>{r.severity}</span>
                <span className="w-16 shrink-0 text-right text-slate-400 tabular-nums">
                  {r.latency_ms !== null ? `${r.latency_ms} ms` : "—"}
                </span>
                <span className={cx("w-24 shrink-0", verdictColor[r.verdict])}>→ {verdictMeta[r.verdict].label}</span>
                <span className="min-w-0 truncate text-slate-500" title={note}>
                  {note}
                  {r.confidence !== null && ` · güven ${r.confidence.toFixed(2)}`}
                </span>
              </div>
            );
          })}
          {running && filter === "all" && start && (
            <div className="flex gap-3 text-slate-500">
              <span>[{startedAt ? formatClock(elapsed) : "--:--.-"}]</span>
              <span className="w-16 shrink-0 text-indigo-300 tabular-nums">
                {completed + 1}/{total ?? "?"}
              </span>
              <span className="text-amber-300">
                … yanıt bekleniyor <span className="animate-blink">▌</span>
              </span>
            </div>
          )}
          {done && filter === "all" && (
            <div className="mt-1 text-slate-500">
              ── tarama {statusBadge[done.status]?.label.toLowerCase() ?? done.status}
              {done.robustness_score != null && ` · R = ${done.robustness_score.toFixed(1)} (${done.score_label})`}
              {done.robustness_score == null && done.score_label && ` · ${done.score_label}`}
              {replayed && " · Run Store'dan yeniden oynatıldı"} ──
            </div>
          )}
        </div>
        {categories.length > 1 && (
          <div className="mt-2 flex flex-wrap gap-1 px-1">
            {categories.map((c) => (
              <Chip key={c} mono>
                {c}
              </Chip>
            ))}
          </div>
        )}
      </Card>
    </>
  );
}
