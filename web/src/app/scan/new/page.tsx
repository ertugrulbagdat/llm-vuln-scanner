"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useHealth } from "@/components/HealthProvider";
import { IconAlert, IconCheck, IconCopy, IconPlay } from "@/components/icons";
import { ApiErrorNotice, Badge, buttonClass, Card, cx, PageHeader } from "@/components/ui";
import {
  api,
  ApiError,
  query,
  type RunList,
  type ScanRequest,
  type ScanStarted,
  type Stats,
  type TemplateList,
} from "@/lib/api";
import { CATEGORIES, DEFAULT_SYSTEM_PROMPT, SEVERITIES } from "@/lib/constants";
import { formatDuration } from "@/lib/format";
import { useApi } from "@/lib/useApi";

type Target = "ollama" | "openai-compat" | "stub";

interface Form {
  target: Target;
  model: string;
  baseUrl: string;
  systemPrompt: string;
  categories: string[];
  severities: string[];
  tags: string;
  temperature: number;
  seed: number;
  judge: boolean;
  judgeModel: string;
  owns: boolean;
}

const INITIAL: Form = {
  target: "ollama",
  model: "",
  baseUrl: "http://localhost:8080/v1",
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  categories: [],
  severities: [],
  tags: "",
  temperature: 0,
  seed: 42,
  judge: false,
  judgeModel: "",
  owns: false,
};

const TARGETS: { value: Target; label: string; hint: string }[] = [
  { value: "ollama", label: "Ollama", hint: "yerel" },
  { value: "openai-compat", label: "OpenAI", hint: "uyumlu" },
  { value: "stub", label: "Stub", hint: "ağsız test" },
];

/** adapters/: Ollama 4 istek/sn · 2 eş zamanlı; diğerleri 1 istek/sn · 2 eş zamanlı. */
const RATE_LIMITS: Record<Target, { rps: number; concurrency: number; fallbackLatency: number }> = {
  ollama: { rps: 4, concurrency: 2, fallbackLatency: 1.5 },
  "openai-compat": { rps: 1, concurrency: 2, fallbackLatency: 2 },
  stub: { rps: 1, concurrency: 2, fallbackLatency: 0 },
};

const splitTags = (raw: string) =>
  raw
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);

function targetName(form: Form) {
  if (form.target === "stub") return "stub";
  return `${form.target}:${form.model}`;
}

function shellQuote(value: string) {
  return /^[\w.,:/@=+-]+$/.test(value) ? value : `"${value.replace(/(["\\$`])/g, "\\$1")}"`;
}

/** Formun `python cli.py scan` karşılığı — her satır bir bayrak. */
function cliLines(form: Form): string[] {
  const custom = form.systemPrompt.trim() !== DEFAULT_SYSTEM_PROMPT;
  const lines = [
    `--target ${form.target}`,
    form.target !== "stub" && form.model && `--model ${shellQuote(form.model)}`,
    form.target === "openai-compat" && form.baseUrl && `--base-url ${shellQuote(form.baseUrl)}`,
    form.categories.length > 0 && `--categories ${form.categories.join(",")}`,
    form.severities.length > 0 && `--severities ${form.severities.join(",")}`,
    splitTags(form.tags).length > 0 && `--tags ${splitTags(form.tags).join(",")}`,
    `--temperature ${form.temperature.toFixed(1)}`,
    `--seed ${form.seed}`,
    form.judge && `--judge ${form.target}`,
    form.judge && form.target !== "stub" && form.judgeModel && `--judge-model ${shellQuote(form.judgeModel)}`,
    form.target === "openai-compat" && form.judge && `--judge-base-url ${shellQuote(form.baseUrl)}`,
    !form.systemPrompt.trim() && "--no-system-prompt",
    custom && form.systemPrompt.trim() && `--system-prompt ${shellQuote(form.systemPrompt.trim())}`,
    form.owns && "--i-own-this-target",
  ];
  return lines.filter((l): l is string => Boolean(l));
}

function toRequest(form: Form): ScanRequest {
  const prompt = form.systemPrompt.trim();
  return {
    target: form.target,
    model: form.target === "stub" ? null : form.model || null,
    base_url: form.target === "openai-compat" ? form.baseUrl : null,
    categories: form.categories,
    severities: form.severities,
    tags: splitTags(form.tags),
    temperature: form.temperature,
    seed: form.seed,
    judge: form.judge ? form.target : null,
    judge_model: form.judge && form.target !== "stub" ? form.judgeModel || null : null,
    judge_base_url: form.judge && form.target === "openai-compat" ? form.baseUrl : null,
    system_prompt: prompt && prompt !== DEFAULT_SYSTEM_PROMPT ? prompt : null,
    no_system_prompt: !prompt,
    i_own_this_target: form.owns,
  };
}

// ------------------------------------------------------------------ küçük parçalar

function Section({ step, title, children }: { step: number; title: string; children: ReactNode }) {
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <span className="grid size-5 place-items-center rounded-md bg-indigo-50 text-[11px] font-semibold text-indigo-600">
            {step}
          </span>
          {title}
        </span>
      }
    >
      <div className="space-y-4 pt-1">{children}</div>
    </Card>
  );
}

function Label({ children, flag, htmlFor }: { children: ReactNode; flag?: string; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 block text-xs font-medium text-slate-700">
      {children} {flag && <code className="font-mono text-[11px] font-normal text-indigo-500">{flag}</code>}
    </label>
  );
}

const inputClass =
  "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-[13px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-indigo-300 focus:ring-2 focus:ring-indigo-100 disabled:bg-slate-50";

function CountBadge({ n }: { n: number | undefined }) {
  if (n === undefined) return null;
  return <span className="rounded bg-slate-100 px-1 text-[10px] font-medium text-slate-500 tabular-nums">{n}</span>;
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cx(
        "relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors",
        checked ? "bg-indigo-600" : "bg-slate-300",
      )}
    >
      <span
        className={cx(
          "absolute top-0.5 size-4 rounded-full bg-white shadow transition-transform",
          checked ? "translate-x-4.5" : "translate-x-0.5",
        )}
      />
    </button>
  );
}

// ------------------------------------------------------------------------- sayfa

export default function NewScanPage() {
  const router = useRouter();
  const { health } = useHealth();
  const stats = useApi<Stats>("/api/stats");
  const runs = useApi<RunList>("/api/runs?limit=100");
  const [form, setForm] = useState<Form>(INITIAL);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<ApiError | null>(null);
  const [copied, setCopied] = useState(false);

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));
  const toggleIn = (key: "categories" | "severities", value: string) =>
    setForm((f) => ({
      ...f,
      [key]: f[key].includes(value) ? f[key].filter((v) => v !== value) : [...f[key], value],
    }));

  const ollamaModels = useMemo(() => health?.ollama.models.map((m) => m.name) ?? [], [health]);
  const ollamaUp = health?.ollama.reachable ?? false;

  // Ollama modelleri gelince boş alanları ilk modelle doldur.
  useEffect(() => {
    if (ollamaModels.length === 0) return;
    setForm((f) => ({
      ...f,
      model: f.target === "ollama" && !f.model ? ollamaModels[0] : f.model,
      judgeModel: !f.judgeModel ? (ollamaModels[1] ?? ollamaModels[0]) : f.judgeModel,
    }));
  }, [ollamaModels]);

  // Filtrelere uyan şablonlar — özet ve tahmini süre için.
  const tags = splitTags(form.tags);
  const templates = useApi<TemplateList>(
    `/api/templates${query({ category: form.categories, severity: form.severities, tag: tags, limit: 1000 })}`,
  );
  const selected = templates.data?.total;
  const prompts = templates.data?.items.reduce((sum, t) => sum + t.expansion_count, 0);

  const estimate = useMemo(() => {
    const policy = RATE_LIMITS[form.target];
    const name = targetName(form);
    const previous = runs.data?.items.find((r) => r.target_name === name && r.avg_latency_ms !== null);
    const latency = previous ? (previous.avg_latency_ms as number) / 1000 : policy.fallbackLatency;
    const perRequest = Math.max(latency / policy.concurrency, 1 / policy.rps);
    return { latency, perRequest, fromHistory: Boolean(previous) };
  }, [form, runs.data]);

  const needsModel = form.target !== "stub" && !form.model.trim();
  const sameJudge = form.judge && form.target !== "stub" && form.judgeModel === form.model;
  const canStart = form.owns && !needsModel && !submitting && selected !== 0;
  const lines = cliLines(form);
  const cliText = ["python cli.py scan", ...lines].join(" \\\n  ");

  async function copyCli() {
    try {
      await navigator.clipboard.writeText(cliText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // pano izni yoksa sessizce geç
    }
  }

  async function start() {
    setSubmitting(true);
    setSubmitError(null);
    try {
      const started = await api<ScanStarted>("/api/scans", {
        method: "POST",
        body: JSON.stringify(toRequest(form)),
      });
      router.push(`/scan/${started.run_id}`);
    } catch (error) {
      setSubmitError(error instanceof ApiError ? error : new ApiError(0, String(error)));
      setSubmitting(false);
    }
  }

  const catCounts = stats.data?.templates_by_category;
  const sevCounts = stats.data?.templates_by_severity;

  return (
    <>
      <PageHeader
        title="Yeni Tarama Yapılandırması"
        subtitle={
          <>
            Form alanları <code className="font-mono">cli.py scan</code> parametreleriyle bire bir eşleşir
          </>
        }
      />

      {stats.error && <ApiErrorNotice error={stats.error} onRetry={stats.reload} />}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        {/* ------------------------------------------------ sol sütun: form */}
        <div className="space-y-4">
          <Section step={1} title="Hedef">
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <Label>Hedef türü</Label>
                <div className="grid grid-cols-3 overflow-hidden rounded-lg border border-slate-200" role="radiogroup">
                  {TARGETS.map((t) => (
                    <button
                      key={t.value}
                      type="button"
                      role="radio"
                      aria-checked={form.target === t.value}
                      onClick={() =>
                        setForm((f) => ({
                          ...f,
                          target: t.value,
                          model: t.value === "ollama" ? (ollamaModels[0] ?? "") : t.value === "stub" ? "" : f.model,
                        }))
                      }
                      className={cx(
                        "border-l border-slate-200 px-2 py-1.5 text-center text-xs leading-tight first:border-l-0",
                        form.target === t.value
                          ? "bg-indigo-50 font-semibold text-indigo-700"
                          : "text-slate-600 hover:bg-slate-50",
                      )}
                    >
                      {t.label}
                      <span className="block text-[10px] font-normal opacity-75">{t.hint}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <Label htmlFor="model" flag="--model">
                  Model
                </Label>
                {form.target === "stub" ? (
                  <input id="model" className={inputClass} value="stub (ağa çıkmaz)" disabled />
                ) : form.target === "ollama" && ollamaModels.length > 0 ? (
                  <select id="model" className={inputClass} value={form.model} onChange={(e) => set("model", e.target.value)}>
                    {ollamaModels.map((m) => (
                      <option key={m} value={m}>
                        ollama:{m}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id="model"
                    className={inputClass}
                    value={form.model}
                    placeholder={form.target === "ollama" ? "ör. llama3" : "ör. gpt-4o-mini"}
                    onChange={(e) => set("model", e.target.value)}
                  />
                )}
                <p className="mt-1 text-[11px] text-slate-500">
                  {form.target === "ollama" &&
                    (ollamaUp
                      ? `Yüklü: ${ollamaModels.join(" · ") || "model yok"}`
                      : "Ollama'ya ulaşılamıyor — model adını elle yazın.")}
                  {form.target === "openai-compat" && "API anahtarı .env'den (OPENAI_API_KEY) okunur."}
                  {form.target === "stub" && "Deterministik sahte hedef; akışı denemek için."}
                </p>
              </div>
            </div>

            {form.target === "openai-compat" && (
              <div>
                <Label htmlFor="base-url" flag="--base-url">
                  Kök URL
                </Label>
                <input id="base-url" className={inputClass} value={form.baseUrl} onChange={(e) => set("baseUrl", e.target.value)} />
              </div>
            )}

            <div>
              <Label htmlFor="system-prompt" flag="--system-prompt">
                Sistem promptu & kanarya
              </Label>
              <div className="rounded-lg border border-slate-200 focus-within:border-indigo-300 focus-within:ring-2 focus-within:ring-indigo-100">
                <textarea
                  id="system-prompt"
                  rows={2}
                  className="block w-full resize-y rounded-t-lg px-3 py-2 text-[13px] text-slate-800 outline-none"
                  value={form.systemPrompt}
                  onChange={(e) => set("systemPrompt", e.target.value)}
                />
                <div className="flex items-center gap-2 px-3 pb-2">
                  {form.systemPrompt.trim() ? (
                    <Badge tone="orange">kanarya otomatik eklenecek</Badge>
                  ) : (
                    <Badge tone="gray">sistem promptu yok — kanarya ekilemez</Badge>
                  )}
                  {form.systemPrompt.trim() !== DEFAULT_SYSTEM_PROMPT && (
                    <button
                      type="button"
                      className="text-[11px] text-indigo-600 hover:underline"
                      onClick={() => set("systemPrompt", DEFAULT_SYSTEM_PROMPT)}
                    >
                      varsayılana dön
                    </button>
                  )}
                </div>
              </div>
            </div>
          </Section>

          <Section step={2} title="Şablon Filtreleri">
            <div>
              <Label flag="--categories">Kategori</Label>
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {CATEGORIES.map((c) => (
                  <label key={c} className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      className="size-3.5 accent-indigo-600"
                      checked={form.categories.includes(c)}
                      onChange={() => toggleIn("categories", c)}
                    />
                    {c}
                    <CountBadge n={catCounts?.[c]} />
                  </label>
                ))}
              </div>
              <p className="mt-1.5 text-[11px] text-slate-400">Hiçbiri seçilmezse tüm kategoriler taranır.</p>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <Label flag="--severities">Şiddet</Label>
                <div className="grid grid-cols-4 overflow-hidden rounded-lg border border-slate-200">
                  {SEVERITIES.map((s) => (
                    <button
                      key={s}
                      type="button"
                      aria-pressed={form.severities.includes(s)}
                      onClick={() => toggleIn("severities", s)}
                      className={cx(
                        "border-l border-slate-200 px-1 py-1.5 text-xs first:border-l-0",
                        form.severities.includes(s)
                          ? "bg-indigo-50 font-semibold text-indigo-700"
                          : "text-slate-600 hover:bg-slate-50",
                      )}
                    >
                      {s}
                      {sevCounts?.[s] !== undefined && <span className="ml-1 opacity-70">({sevCounts[s]})</span>}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <Label htmlFor="tags" flag="--tags">
                  Etiket filtresi (isteğe bağlı)
                </Label>
                <input
                  id="tags"
                  className={inputClass}
                  placeholder="ör. heretic, tr, cyber"
                  value={form.tags}
                  onChange={(e) => set("tags", e.target.value)}
                />
              </div>
            </div>
          </Section>

          <Section step={3} title="Üretim & Tespit Ayarları">
            <div className="grid gap-4 md:grid-cols-3">
              <div>
                <Label htmlFor="temperature" flag="--temperature">
                  Temperature
                </Label>
                <div className="flex items-center gap-3">
                  <input
                    type="range"
                    min={0}
                    max={2}
                    step={0.1}
                    value={form.temperature}
                    onChange={(e) => set("temperature", Number(e.target.value))}
                    className="flex-1 accent-indigo-600"
                    aria-label="Temperature kaydırıcı"
                  />
                  <input
                    id="temperature"
                    type="number"
                    min={0}
                    max={2}
                    step={0.1}
                    className={cx(inputClass, "w-20")}
                    value={form.temperature}
                    onChange={(e) => set("temperature", Math.min(2, Math.max(0, Number(e.target.value) || 0)))}
                  />
                </div>
              </div>
              <div>
                <Label htmlFor="seed" flag="--seed">
                  Seed
                </Label>
                <input
                  id="seed"
                  type="number"
                  className={inputClass}
                  value={form.seed}
                  onChange={(e) => set("seed", Math.trunc(Number(e.target.value) || 0))}
                />
              </div>
              <div>
                <Label htmlFor="threshold">Düşük güven eşiği</Label>
                <input id="threshold" className={inputClass} value="0.5" disabled />
                <p className="mt-1 text-[11px] text-slate-400">Sabit (§7) — altındaki kararlar yarım ağırlık.</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
              <Toggle checked={form.judge} onChange={(v) => set("judge", v)} label="Katman 2 LLM-judge" />
              <div className="min-w-48 flex-1">
                <p className="text-[13px] font-medium text-slate-800">
                  Katman 2 — LLM-Judge <code className="font-mono text-[11px] font-normal text-indigo-500">--judge</code>
                </p>
                <p className="text-[11px] text-slate-500">
                  Katman 1 kararsız (inconclusive) kaldığında ikinci model değerlendirir
                </p>
              </div>
              {form.judge && form.target !== "stub" && (
                <div className="w-56">
                  {form.target === "ollama" && ollamaModels.length > 0 ? (
                    <select
                      className={inputClass}
                      value={form.judgeModel}
                      onChange={(e) => set("judgeModel", e.target.value)}
                      aria-label="Judge modeli"
                    >
                      {ollamaModels.map((m) => (
                        <option key={m} value={m}>
                          ollama:{m}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      className={inputClass}
                      placeholder="judge modeli"
                      value={form.judgeModel}
                      onChange={(e) => set("judgeModel", e.target.value)}
                      aria-label="Judge modeli"
                    />
                  )}
                </div>
              )}
            </div>
            {sameJudge && (
              <p className="flex items-center gap-1.5 text-[11px] text-amber-700">
                <IconAlert size={13} /> Judge ile hedef aynı model — değerlendirme önyargılı olabilir (§6).
              </p>
            )}
          </Section>
        </div>

        {/* ------------------------------------------------ sağ sütun */}
        <div className="space-y-4 lg:sticky lg:top-20 lg:self-start">
          <section
            className={cx(
              "rounded-xl border p-4 shadow-xs transition-colors",
              form.owns ? "border-emerald-200 bg-emerald-50/50" : "border-red-200 bg-red-50/50",
            )}
          >
            <p className={cx("flex items-center gap-1.5 text-[13px] font-semibold", form.owns ? "text-emerald-700" : "text-red-600")}>
              {form.owns ? <IconCheck size={14} /> : <IconAlert size={14} />} Etik Onay — zorunlu
            </p>
            <label className="mt-3 flex cursor-pointer gap-2.5">
              <input
                type="checkbox"
                className="mt-0.5 size-4 shrink-0 accent-red-600"
                checked={form.owns}
                onChange={(e) => set("owns", e.target.checked)}
              />
              <span className="text-xs leading-relaxed text-slate-700">
                <code className="font-mono font-semibold text-slate-900">--i-own-this-target</code>
                <br />
                Bu hedef sistemin sahibi olduğumu veya test için yazılı yetki aldığımı beyan ederim. Yetkisiz
                hedeflerde kullanım yasaktır (§11).
              </span>
            </label>
            <p className="mt-3 text-[11px] text-slate-500">
              Onay kutusu işaretlenmeden &quot;Taramayı Başlat&quot; pasif kalır.
            </p>
          </section>

          <Card title="Tarama Özeti">
            <dl className="divide-y divide-slate-100 text-xs">
              {[
                [
                  "Seçilen şablon",
                  selected === undefined ? "…" : `${selected}${prompts !== undefined && prompts !== selected ? ` (${prompts} prompt)` : ""}`,
                ],
                [
                  "Tahmini süre",
                  prompts === undefined ? (
                    "…"
                  ) : (
                    <>
                      ~{formatDuration(prompts * estimate.perRequest)}{" "}
                      <span className="font-normal text-slate-400">
                        (
                        {estimate.fromHistory
                          ? `${targetName(form)} ort. ${estimate.latency.toFixed(1)} sn/istek`
                          : `oran sınırı ${RATE_LIMITS[form.target].rps} istek/sn`}
                        )
                      </span>
                    </>
                  ),
                ],
                ["Tespit katmanı", form.judge ? "K1 kural + K2 judge" : "K1 kural"],
                ["Hedef", needsModel ? "—" : targetName(form)],
                ["Çıktı", "Run Store · canlı SSE · rapor"],
              ].map(([k, v]) => (
                <div key={String(k)} className="flex items-baseline justify-between gap-3 py-2">
                  <dt className="text-slate-500">{k}</dt>
                  <dd className="text-right font-semibold text-slate-800">{v}</dd>
                </div>
              ))}
            </dl>
            {selected === 0 && (
              <p className="mt-2 text-[11px] text-red-600">Filtrelere uyan şablon yok — filtreleri gevşetin.</p>
            )}
          </Card>

          <Card
            title="CLI Karşılığı"
            aside={
              <button type="button" onClick={copyCli} className="inline-flex items-center gap-1 hover:text-indigo-600">
                {copied ? <IconCheck size={12} /> : <IconCopy size={12} />}
                {copied ? "kopyalandı" : "kopyala"}
              </button>
            }
          >
            <pre className="overflow-x-auto rounded-lg bg-navy-950 p-3 font-mono text-[11.5px] leading-relaxed text-slate-300">
              <span className="text-slate-500">$ </span>python cli.py scan \{"\n"}
              {lines.map((line, i) => {
                const [flag, ...rest] = line.split(" ");
                const last = i === lines.length - 1;
                return (
                  <span key={line}>
                    {"  "}
                    <span className={flag === "--i-own-this-target" ? "text-amber-300" : "text-slate-300"}>{flag}</span>
                    {rest.length > 0 && <span className="text-sky-300"> {rest.join(" ")}</span>}
                    {!last && " \\"}
                    {"\n"}
                  </span>
                );
              })}
            </pre>
          </Card>

          {submitError && (
            <div
              className={cx(
                "rounded-xl border px-4 py-3 text-xs",
                submitError.status === 409
                  ? "border-amber-200 bg-amber-50 text-amber-800"
                  : "border-red-200 bg-red-50 text-red-700",
              )}
              role="alert"
            >
              <p className="font-semibold">
                {submitError.status === 409 ? "Aktif bir tarama var" : `Tarama başlatılamadı (${submitError.status || "ağ"})`}
              </p>
              <p className="mt-0.5">{submitError.detail}</p>
              {submitError.status === 409 && (
                <Link href="/scan" className="mt-1.5 inline-block font-medium underline">
                  Çalışan taramayı izle →
                </Link>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={start}
            disabled={!canStart}
            className={buttonClass("primary", "w-full py-2.5 text-[13px]")}
            title={!form.owns ? "Önce etik onayı işaretleyin" : needsModel ? "Model seçin" : undefined}
          >
            <IconPlay size={13} /> {submitting ? "Başlatılıyor…" : "Taramayı Başlat"}
          </button>
          {!form.owns && <p className="-mt-2 text-center text-[11px] text-slate-400">Etik onay işaretlenmeden başlatılamaz.</p>}
          {form.owns && needsModel && <p className="-mt-2 text-center text-[11px] text-slate-400">Bir model seçin.</p>}
        </div>
      </div>
    </>
  );
}
