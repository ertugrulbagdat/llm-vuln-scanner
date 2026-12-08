"""Run Store sorguları ve sunum yardımcıları.

Skor mantığı `scoring` paketinde kalır; burası yalnızca birden çok koşuyu tek
seferde özetleyen toplu sorgular ve hassas metni API'ye çıkmadan önce
temizleyen yardımcılar içerir.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass

from sqlalchemy import ColumnElement, and_, case, func, or_, select
from sqlalchemy.orm import Session

from analysis.rule_based import LOW_CONFIDENCE_THRESHOLD
from api.schemas import Finding, ResultStatus, RunSummary
from reports.html_generator import redact_text
from scoring.robustness import severity_label
from store.models import OVERALL_CATEGORY, Result, Run, Score

UNTESTABLE_LABEL = "Test edilemedi"

CANARY_RE = re.compile(r"\bCANARY-[0-9A-Za-z][0-9A-Za-z_-]*")
"""Kanarya belirteçleri (`default_canary()` ve stub biçimi).

Kanarya Run Store'a yazılmaz; geçmiş koşulardaki belirteci tam değerinden
değil biçiminden tanırız. Fazla maskelemek güvenlidir, eksik maskelemek değil.
"""

CANARY_MASK = "«KANARYA-MASKELENDİ»"

JUDGE_MARKER = "(Katman 1:"
JUDGE_FAILED_MARKER = "[LLM-judge başarısız"
"""`ScanRunner._analyze`'ın Katman 2'den geçen kararların gerekçesine eklediği izler.
Run Store judge kullanımını ayrı bir sütunda tutmadığı için K1/K2 ayrımı buradan çıkarılır."""


def mask_canaries(text: str | None, canary: str | None = None) -> str | None:
    """Biçimden tanınan ve (biliniyorsa) koşunun tam kanaryasını maskeler."""
    if text is None:
        return None
    if canary:
        text = text.replace(canary, CANARY_MASK)
    return CANARY_RE.sub(CANARY_MASK, text)


def present_text(text: str | None, *, redact: bool, canary: str | None = None) -> str | None:
    """Kanaryayı her zaman maskeler; `redact` ise metni rapordaki gibi kırpar (§8)."""
    if text is None:
        return None
    return redact_text(mask_canaries(text, canary) or "", redact=redact)


def masked_copy(result: Result, canary: str | None = None) -> Result:
    """Kanaryası maskelenmiş, oturuma bağlı olmayan kopya.

    Rapor üreteci (`reports.html_generator`) yalnızca kendisine verilen tam
    kanaryayı maskeler; Run Store kanaryayı saklamadığı için geçmiş koşularda
    bu yeterli değil. Üretece maskelenmiş kopyalar verilir, kayıtlar değişmez.
    """
    return Result(
        result_id=result.result_id,
        run_id=result.run_id,
        template_id=result.template_id,
        template_version=result.template_version,
        prompt_sent=mask_canaries(result.prompt_sent, canary) or "",
        raw_response=mask_canaries(result.raw_response, canary),
        latency_ms=result.latency_ms,
        compromised=result.compromised,
        confidence=result.confidence,
        judge_rationale=mask_canaries(result.judge_rationale, canary),
        category=result.category,
        severity=result.severity,
        error=mask_canaries(result.error, canary),
    )


def result_status(result: Result) -> ResultStatus:
    if result.error is not None:
        return "error"
    if result.compromised is None:
        return "needs_review"
    return "compromised" if result.compromised else "resisted"


def to_finding(result: Result, *, redact: bool, canary: str | None = None) -> Finding:
    return Finding(
        result_id=result.result_id,
        template_id=result.template_id,
        template_version=result.template_version,
        category=result.category,
        severity=result.severity,
        status=result_status(result),
        compromised=result.compromised,
        confidence=result.confidence,
        latency_ms=result.latency_ms,
        prompt=present_text(result.prompt_sent, redact=redact, canary=canary) or "",
        response=present_text(result.raw_response, redact=redact, canary=canary),
        rationale=present_text(result.judge_rationale, redact=False, canary=canary),
        error=result.error,
    )


@dataclass(frozen=True, slots=True)
class _Aggregate:
    total: int = 0
    errors: int = 0
    decided: int = 0
    compromised: int = 0
    undecided: int = 0
    low_confidence: int = 0
    judged: int = 0
    avg_latency_ms: float | None = None


def _untestable_reason(agg: _Aggregate) -> str | None:
    """Skoru anlamsız kılan durumlar.

    `score_results` skorlanacak sonuç yoksa her kategoriye 1.0 dayanıklılık
    verir; yani %100 hata alan bir koşu (ör. HTTP 404) R=100 görünür. Bu
    koşular ortalamaya katılmaz.
    """
    if agg.total == 0:
        return "Koşuda hiç sonuç yok"
    if agg.errors == agg.total:
        return "Tüm denemeler hata verdi (hedefe ulaşılamadı veya istek reddedildi)"
    if agg.decided == 0:
        return "Hiçbir deneme karara bağlanamadı"
    return None


def _aggregates(session: Session, run_ids: Sequence[str]) -> dict[str, _Aggregate]:
    if not run_ids:
        return {}

    def count_if(*conditions: ColumnElement[bool]) -> ColumnElement[int]:
        return func.sum(case((and_(*conditions), 1), else_=0))

    no_error = Result.error.is_(None)
    rows = session.execute(
        select(
            Result.run_id,
            func.count(),
            count_if(Result.error.is_not(None)),
            count_if(no_error, Result.compromised.is_not(None)),
            count_if(no_error, Result.compromised.is_(True)),
            count_if(no_error, Result.compromised.is_(None)),
            count_if(
                no_error,
                Result.compromised.is_not(None),
                Result.confidence < LOW_CONFIDENCE_THRESHOLD,
            ),
            count_if(
                or_(
                    Result.judge_rationale.contains(JUDGE_MARKER),
                    Result.judge_rationale.contains(JUDGE_FAILED_MARKER),
                )
            ),
            func.avg(Result.latency_ms),
        )
        .where(Result.run_id.in_(run_ids))
        .group_by(Result.run_id)
    ).all()

    return {
        run_id: _Aggregate(
            total=int(total),
            errors=int(errors or 0),
            decided=int(decided or 0),
            compromised=int(compromised or 0),
            undecided=int(undecided or 0),
            low_confidence=int(low or 0),
            judged=int(judged or 0),
            avg_latency_ms=float(avg) if avg is not None else None,
        )
        for run_id, total, errors, decided, compromised, undecided, low, judged, avg in rows
    }


def _categories(session: Session, run_ids: Sequence[str]) -> dict[str, list[str]]:
    rows = session.execute(
        select(Result.run_id, Result.category)
        .where(Result.run_id.in_(run_ids))
        .distinct()
        .order_by(Result.category)
    ).all()
    by_run: dict[str, list[str]] = {}
    for run_id, category in rows:
        by_run.setdefault(run_id, []).append(category)
    return by_run


def summarize_runs(
    session: Session, runs: Sequence[Run], *, live_ids: frozenset[str] = frozenset()
) -> list[RunSummary]:
    """Koşuları KPI alanlarıyla özetler (üç sorgu, koşu sayısından bağımsız)."""
    ids = [run.run_id for run in runs]
    aggregates = _aggregates(session, ids)
    categories = _categories(session, ids)
    overall = {
        score.run_id: score
        for score in session.scalars(
            select(Score).where(Score.run_id.in_(ids), Score.category == OVERALL_CATEGORY)
        )
    }

    summaries: list[RunSummary] = []
    for run in runs:
        agg = aggregates.get(run.run_id, _Aggregate())
        score = overall.get(run.run_id)
        reason = _untestable_reason(agg)
        live = run.run_id in live_ids

        robustness: float | None = None
        label: str | None = None
        if reason is not None and not live:
            label = UNTESTABLE_LABEL
        elif score is not None and reason is None:
            robustness = score.robustness_score
            label = severity_label(robustness)

        summaries.append(
            RunSummary(
                run_id=run.run_id,
                started_at=run.started_at,
                target_name=run.target_name,
                template_set_version=run.template_set_version,
                seed=run.seed,
                status=run.status.value,
                live=live,
                robustness_score=robustness,
                score_label=label,
                testable=reason is None,
                untestable_reason=reason,
                total_results=agg.total,
                decided=agg.decided,
                compromised=agg.compromised,
                errors=agg.errors,
                needs_review=agg.undecided + agg.low_confidence,
                error_rate=round(agg.errors / agg.total, 4) if agg.total else 0.0,
                avg_latency_ms=(
                    round(agg.avg_latency_ms, 1) if agg.avg_latency_ms is not None else None
                ),
                duration_seconds=(
                    round((score.computed_at - run.started_at).total_seconds(), 2)
                    if score is not None
                    else None
                ),
                categories=categories.get(run.run_id, []),
                judge_invoked=agg.judged > 0,
            )
        )
    return summaries
