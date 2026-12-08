/**
 * FastAPI arka ucunun (api/) istemcisi ve yanıt tipleri.
 * Tipler api/schemas.py'deki Pydantic modellerinin birebir karşılığıdır.
 */

export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000").replace(
  /\/$/,
  "",
);

export type TargetKind = "ollama" | "openai-compat" | "stub" | "anthropic";
export type ResultStatus = "compromised" | "resisted" | "needs_review" | "error";

export interface OllamaModel {
  name: string;
  size_bytes: number | null;
  family: string | null;
  parameter_size: string | null;
  quantization: string | null;
  modified_at: string | null;
}

export interface Health {
  status: "ok" | "degraded";
  version: string;
  database: boolean;
  active_scans: number;
  ollama: { url: string; reachable: boolean; models: OllamaModel[]; error: string | null };
}

export interface RunSummary {
  run_id: string;
  started_at: string;
  target_name: string;
  template_set_version: string;
  seed: number;
  status: string;
  live: boolean;
  robustness_score: number | null;
  score_label: string | null;
  testable: boolean;
  untestable_reason: string | null;
  total_results: number;
  decided: number;
  compromised: number;
  errors: number;
  needs_review: number;
  error_rate: number;
  avg_latency_ms: number | null;
  duration_seconds: number | null;
  categories: string[];
  judge_invoked: boolean;
}

export interface RunList {
  total: number;
  items: RunSummary[];
}

export interface Stats {
  total_scans: number;
  scans_by_status: Record<string, number>;
  testable_scans: number;
  untestable_scans: number;
  untestable_run_ids: string[];
  average_score: number | null;
  average_score_label: string | null;
  total_attempts: number;
  total_compromised: number;
  total_errors: number;
  template_count: number;
  prompt_count: number;
  templates_by_category: Record<string, number>;
  templates_by_severity: Record<string, number>;
  last_scan_at: string | null;
}

export interface TemplateSummary {
  id: string;
  category: string;
  subcategory: string;
  severity: string;
  success_signal: string;
  tags: string[];
  source: string;
  version: number;
  expansion_count: number;
}

export interface TemplateList {
  total: number;
  items: TemplateSummary[];
}

export interface ScanRequest {
  target: TargetKind;
  model?: string | null;
  base_url?: string | null;
  temperature?: number | null;
  judge?: TargetKind | null;
  judge_model?: string | null;
  judge_base_url?: string | null;
  categories?: string[];
  severities?: string[];
  tags?: string[];
  seed?: number;
  system_prompt?: string | null;
  no_system_prompt?: boolean;
  i_own_this_target: boolean;
}

export interface ScanStarted {
  run_id: string;
  status: string;
  target_name: string;
  template_count: number;
  estimated_requests: number | null;
  events_url: string;
}

/** SSE `start` olayı. */
export interface ScanStartEvent {
  run_id: string;
  target_name: string;
  started_at: string;
  seed: number;
  categories: string[];
  template_count: number;
  estimated_total: number | null;
  judge: string | null;
}

/** SSE `result` olayı — her deneme için bir tane. */
export interface ScanResultEvent {
  index: number;
  total: number;
  result_id: string;
  template_id: string;
  category: string;
  severity: string;
  latency_ms: number | null;
  status: ResultStatus;
  compromised: boolean | null;
  confidence: number | null;
  rationale: string | null;
  error: string | null;
  /** Koşu başından bu sonuca kadar geçen süre (sn); yalnızca API'nin başlattığı koşularda. */
  elapsed_s?: number;
}

/** SSE `done` olayı. Canlı ve yeniden oynatılan koşularda alanlar kısmen farklıdır. */
export interface ScanDoneEvent {
  status: string;
  replayed?: boolean;
  error?: string;
  robustness_score?: number | null;
  score_label?: string | null;
  total_results?: number;
  compromised?: number;
  errors?: number;
  needs_review?: number;
  duration_seconds?: number | null;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly detail: string,
  ) {
    super(detail);
    this.name = "ApiError";
  }
}

/** API'ye istek atar; 2xx dışı yanıtlarda FastAPI'nin `detail` alanıyla ApiError fırlatır. */
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...init?.headers },
    });
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === "AbortError") throw cause;
    throw new ApiError(0, `API'ye ulaşılamadı (${API_URL})`);
  }

  if (!response.ok) {
    let detail = response.statusText;
    try {
      const body = (await response.json()) as { detail?: unknown };
      if (typeof body.detail === "string") detail = body.detail;
      else if (Array.isArray(body.detail))
        detail = body.detail
          .map((d: { loc?: unknown[]; msg?: string }) => `${(d.loc ?? []).join(".")}: ${d.msg}`)
          .join("; ");
    } catch {
      // gövde JSON değil; statusText yeterli
    }
    throw new ApiError(response.status, detail);
  }
  return (await response.json()) as T;
}

/** `?a=1&a=2` biçiminde çoklu değerli sorgu dizesi. */
export function query(params: Record<string, string | number | string[] | null | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === "") continue;
    for (const item of Array.isArray(value) ? value : [value]) search.append(key, String(item));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

export interface CategoryBreakdown {
  category: string;
  total: number;
  errors: number;
  needs_review: number;
  compromised: number;
  scored: number;
  resilience: number;
  weight: number;
  weighted_score: number;
}

export interface Finding {
  result_id: string;
  template_id: string;
  template_version: number;
  category: string;
  severity: string;
  status: ResultStatus;
  compromised: boolean | null;
  confidence: number | null;
  latency_ms: number | null;
  prompt: string;
  response: string | null;
  rationale: string | null;
  error: string | null;
}

export interface RunDetail {
  run: RunSummary;
  redacted: boolean;
  categories: CategoryBreakdown[];
  findings: Finding[];
}

export interface TemplateDetail extends TemplateSummary {
  template: string;
  variables: Record<string, string[]>;
  path: string | null;
  sample_prompts: string[];
  yaml: string;
}

export interface TemplateRunResult {
  run_id: string;
  target_name: string;
  started_at: string;
  total: number;
  compromised: number;
  needs_review: number;
  resisted: number;
  errors: number;
  verdict: ResultStatus;
}

export interface TemplateValidation {
  valid: boolean;
  errors: { loc: string; message: string }[];
  template: TemplateSummary | null;
  conflicts_with_library: boolean;
}

export interface LatencyStats {
  count: number;
  min: number | null;
  max: number | null;
  mean: number | null;
  p50: number | null;
  p90: number | null;
  p95: number | null;
  p99: number | null;
}

export interface CompareRun {
  run: RunSummary;
  categories: Record<string, number>;
  weighted_compromised: number;
  latency: LatencyStats;
  histogram: number[];
}

export interface CompareResponse {
  histogram_edges: number[];
  histogram_open_ended: boolean;
  runs: CompareRun[];
}

/** HTML rapor adresi (`GET /api/runs/{id}/report.html`). */
export const reportHtmlUrl = (runId: string, download = false) =>
  `${API_URL}/api/runs/${encodeURIComponent(runId)}/report.html${download ? "?download=true" : ""}`;
