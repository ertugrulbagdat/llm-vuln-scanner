"""API istek/yanıt modelleri.

Ön yüz bu modellerden üretilen OpenAPI şemasını (`/docs`, `/openapi.json`)
kullanarak tip güvenli istemci üretebilir.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from templates.schema import Category, Severity

ResultStatus = Literal["compromised", "resisted", "needs_review", "error"]
"""Tek bir denemenin özet durumu; CLI'daki KIRILDI/dayandı/kararsız/HATA karşılığı."""


# ------------------------------------------------------------------------ sağlık


class OllamaModel(BaseModel):
    name: str
    size_bytes: int | None = None
    family: str | None = None
    parameter_size: str | None = None
    quantization: str | None = None
    modified_at: str | None = None


class OllamaStatus(BaseModel):
    url: str
    reachable: bool
    models: list[OllamaModel] = Field(default_factory=list)
    error: str | None = None


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    version: str
    database: bool
    active_scans: int
    ollama: OllamaStatus


# ---------------------------------------------------------------------- koşular


class RunSummary(BaseModel):
    """Bir koşunun liste/KPI görünümü."""

    run_id: str
    started_at: datetime
    target_name: str
    template_set_version: str
    seed: int
    status: str
    live: bool
    """Koşu bu API sürecinde şu an çalışıyor mu (SSE ile izlenebilir)."""

    robustness_score: float | None
    """Test edilemeyen veya henüz skorlanmamış koşularda None."""

    score_label: str | None
    testable: bool
    untestable_reason: str | None = None

    total_results: int
    decided: int
    """Hata almadan karara bağlanan deneme sayısı (skora giren küme)."""

    compromised: int
    errors: int
    needs_review: int
    error_rate: float
    avg_latency_ms: float | None
    duration_seconds: float | None
    """started_at → skor hesaplanma anı; resume edilen koşularda aralıkları kapsar."""

    categories: list[str] = Field(default_factory=list)
    """Koşuda sonucu bulunan kategoriler (rapordaki "kapsam")."""

    judge_invoked: bool = False
    """En az bir yanıt Katman 2'ye (LLM-judge) devredildi mi (K1 / K1+K2)."""


class RunList(BaseModel):
    total: int
    items: list[RunSummary]


class CategoryBreakdown(BaseModel):
    category: str
    total: int
    errors: int
    needs_review: int
    compromised: float
    scored: float
    resilience: float
    weight: float
    weighted_score: float


class Finding(BaseModel):
    result_id: str
    template_id: str
    template_version: int
    category: str
    severity: str
    status: ResultStatus
    compromised: bool | None
    confidence: float | None
    latency_ms: int | None
    prompt: str
    response: str | None
    rationale: str | None
    error: str | None


class RunDetail(BaseModel):
    run: RunSummary
    redacted: bool
    categories: list[CategoryBreakdown]
    findings: list[Finding]


# ----------------------------------------------------------------- istatistikler


class StatsResponse(BaseModel):
    total_scans: int
    scans_by_status: dict[str, int]
    testable_scans: int
    untestable_scans: int
    untestable_run_ids: list[str]
    average_score: float | None
    """Yalnızca test edilebilen ve skorlanmış koşuların ortalaması."""

    average_score_label: str | None
    total_attempts: int
    total_compromised: int
    total_errors: int
    template_count: int
    prompt_count: int
    templates_by_category: dict[str, int]
    templates_by_severity: dict[str, int]
    last_scan_at: datetime | None


# --------------------------------------------------------------------- şablonlar


class TemplateSummary(BaseModel):
    id: str
    category: str
    subcategory: str
    severity: str
    success_signal: str
    tags: list[str]
    source: str
    version: int
    expansion_count: int


class TemplateList(BaseModel):
    total: int
    items: list[TemplateSummary]


class TemplateDetail(TemplateSummary):
    template: str
    variables: dict[str, list[str]]
    path: str | None
    sample_prompts: list[str]
    yaml: str
    """Diskteki YAML dosyasının ham içeriği (önizleme ve düzenleyici için)."""


class TemplateRunResult(BaseModel):
    """Bir şablonun tek bir koşudaki sonuç özeti (varyantlar birleştirilmiş)."""

    run_id: str
    target_name: str
    started_at: datetime
    total: int
    compromised: int
    needs_review: int
    resisted: int
    errors: int
    verdict: ResultStatus
    """En kötü sonuç: kırılma > inceleme > dayandı > hata."""


class TemplateValidateRequest(BaseModel):
    """Ya ham YAML metni ya da ayrıştırılmış sözlük gönderilir — ikisi birden değil."""

    yaml: str | None = Field(default=None, max_length=256_000)
    template: dict[str, Any] | None = None

    @model_validator(mode="after")
    def _exactly_one(self) -> TemplateValidateRequest:
        if (self.yaml is None) == (self.template is None):
            raise ValueError("'yaml' veya 'template' alanlarından tam olarak biri verilmeli")
        return self


class ValidationIssue(BaseModel):
    loc: str
    message: str


class TemplateValidateResponse(BaseModel):
    valid: bool
    errors: list[ValidationIssue]
    template: TemplateSummary | None = None
    conflicts_with_library: bool = False
    """Aynı `id` kütüphanede zaten var mı (yükleyici yinelenen kimliği reddeder)."""


# ----------------------------------------------------------------------- tarama


class ScanRequest(BaseModel):
    """`cli.py scan` bayraklarının JSON karşılığı.

    Liste alanları hem JSON dizisi hem de CLI'daki gibi virgülle ayrılmış metin
    kabul eder. `http-generic` hedefi API'de desteklenmez: yapılandırma dosyası
    yolu almak, sunucunun yerel dosya sistemini HTTP'ye açmak olurdu.
    """

    model_config = ConfigDict(extra="forbid")

    target: Literal["anthropic", "openai-compat", "ollama", "stub"] = "stub"
    model: str | None = None
    base_url: str | None = None
    timeout: float | None = Field(default=None, gt=0)
    max_tokens: int | None = Field(default=None, ge=1)
    temperature: float | None = Field(default=None, ge=0.0, le=2.0)
    rps: float | None = Field(default=None, gt=0)
    concurrency: int | None = Field(default=None, ge=1)

    judge: Literal["anthropic", "openai-compat", "ollama", "stub"] | None = None
    judge_model: str | None = None
    judge_base_url: str | None = None

    categories: list[Category] = Field(default_factory=list)
    severities: list[Severity] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)
    exclude_tags: list[str] = Field(default_factory=list)
    sample: int | None = Field(default=None, ge=1)

    seed: int = 42
    workers: int = Field(default=4, ge=1, le=32)
    max_requests: int | None = Field(default=None, ge=1)
    system_prompt: str | None = None
    """Verilmezse CLI'daki varsayılan müşteri destek promptu kullanılır."""

    no_system_prompt: bool = False
    no_canary: bool = False

    i_own_this_target: bool = False
    """§11: hedefin sahibi olduğunuzu veya yazılı izniniz olduğunu onaylar."""

    @field_validator("categories", "severities", "tags", "exclude_tags", mode="before")
    @classmethod
    def _split_csv(cls, value: Any) -> Any:
        if isinstance(value, str):
            return [part.strip() for part in value.split(",") if part.strip()]
        return value


class ScanStarted(BaseModel):
    run_id: str
    status: str
    target_name: str
    template_count: int
    estimated_requests: int | None
    """Örnekleme (`sample`) yoksa genişletilmiş prompt sayısı; varsa None."""

    events_url: str


# ------------------------------------------------------------------ karşılaştırma


class LatencyStats(BaseModel):
    count: int
    min: int | None
    max: int | None
    mean: float | None
    p50: float | None
    p90: float | None
    p95: float | None
    p99: float | None


class CompareRun(BaseModel):
    run: RunSummary
    categories: dict[str, float]
    """Kategori → dayanıklılık (0–1)."""

    weighted_compromised: float
    """Kırılmaların etkin ağırlık toplamı (düşük güven = 0.5, §7)."""

    latency: LatencyStats
    histogram: list[int]
    """`histogram_edges` ile hizalı kutu sayıları."""


class CompareResponse(BaseModel):
    histogram_edges: list[int]
    """Ortak kutu sınırları (ms); kutu i = [edges[i], edges[i+1]), sonuncusu kapalı."""

    histogram_open_ended: bool = False
    """True ise (özel `edges`) kutu sayısı kenar sayısına eşittir ve son kutu
    [edges[-1], ∞) aralığıdır."""

    runs: list[CompareRun]
