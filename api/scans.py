"""Arka plan taramaları ve canlı olay günlüğü.

`ScanRunner.run` eşzamanlıdır (kendi thread havuzunu kurar); API onu ayrı bir
thread'de çalıştırır ve her sonucu bir olay günlüğüne ekler. SSE uç noktası bu
günlüğü baştan (veya `Last-Event-ID`'den) okur; böylece geç bağlanan ya da
kopup yeniden bağlanan istemci hiçbir sonucu kaçırmaz.
"""

from __future__ import annotations

import logging
import threading
import time
import uuid
from collections import Counter, OrderedDict
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy.orm import Session, sessionmaker

from adapters.base import TargetAdapter
from adapters.factory import TargetOptions, build_adapter
from analysis.judge import LLMJudgeAnalyzer
from api.queries import present_text, result_status
from api.schemas import ScanRequest
from cli import DEFAULT_SYSTEM_PROMPT
from engine.runner import ScanConfig, ScanResult, ScanRunner, default_canary
from store.db import session_scope
from store.models import Result, Run, RunStatus, utcnow
from templates.loader import filter_templates, load_library
from templates.schema import Template

logger = logging.getLogger(__name__)

MAX_ACTIVE_SCANS = 1
"""Aynı anda çalışan tarama sayısı. Araç bir yük üreteci değildir (§11) ve tipik
hedef tek bir yerel Ollama'dır; ikinci bir koşu ilkinin oran sınırını delerdi."""

MAX_FINISHED_JOBS = 20
"""Biten koşuların olay günlükleri bellekte bu kadar tutulur; daha eskiler için
SSE uç noktası sonuçları Run Store'dan yeniden oynatır."""


class ScanStartError(Exception):
    """Tarama başlatılamadı; `status_code` HTTP yanıtına aynen yansır."""

    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


@dataclass(frozen=True, slots=True)
class ScanEvent:
    id: int
    event: str
    data: dict[str, Any]


@dataclass(slots=True)
class ScanJob:
    """Tek bir API koşusunun durumu ve yalnızca eklenen olay günlüğü."""

    run_id: str
    target_name: str
    canary: str | None
    status: str = RunStatus.RUNNING.value
    finished: bool = False
    _events: list[ScanEvent] = field(default_factory=list)
    _lock: threading.Lock = field(default_factory=threading.Lock)
    _t0: float = field(default_factory=time.monotonic)

    def publish(self, event: str, data: dict[str, Any]) -> None:
        with self._lock:
            self._events.append(ScanEvent(len(self._events), event, data))

    def finish(self, status: str, data: dict[str, Any]) -> None:
        with self._lock:
            self._events.append(ScanEvent(len(self._events), "done", {"status": status, **data}))
            self.status = status
            self.finished = True

    def read_from(self, index: int) -> tuple[list[ScanEvent], bool]:
        """`index`'ten itibaren olaylar ve koşunun bitip bitmediği (atomik)."""
        with self._lock:
            return self._events[index:], self.finished

    def on_progress(self, done: int, total: int, result: Result) -> None:
        event = result_event(result, done=done, total=total, canary=self.canary)
        # Sonradan bağlanan istemci de olayların gerçek zamanlamasını görebilsin.
        event["elapsed_s"] = round(time.monotonic() - self._t0, 2)
        self.publish("result", event)


def result_event(
    result: Result, *, done: int, total: int, canary: str | None = None
) -> dict[str, Any]:
    return {
        "index": done,
        "total": total,
        "result_id": result.result_id,
        "template_id": result.template_id,
        "category": result.category,
        "severity": result.severity,
        "latency_ms": result.latency_ms,
        "status": result_status(result),
        "compromised": result.compromised,
        "confidence": result.confidence,
        "rationale": present_text(result.judge_rationale, redact=False, canary=canary),
        "error": result.error,
    }


@dataclass(slots=True)
class _Prepared:
    templates: list[Template]
    adapter: TargetAdapter
    judge: TargetAdapter | None
    config: ScanConfig

    def template_count(self) -> int:
        """Gerçekten koşulacak şablon sayısı (örnekleme sonrası)."""
        sample = self.config.sample_per_category
        if sample is None:
            return len(self.templates)
        per_category = Counter(t.category for t in self.templates)
        return sum(min(sample, n) for n in per_category.values())

    def estimated_requests(self) -> int | None:
        """Genişletilmiş prompt sayısı; örneklemede hangi şablonların seçileceği
        bilinmediğinden None."""
        if self.config.sample_per_category is not None:
            return None
        total = sum(t.expansion_count() for t in self.templates)
        if self.config.max_requests is not None:
            total = min(total, self.config.max_requests)
        return total


class ScanManager:
    """API sürecindeki koşuları başlatır ve olay günlüklerini tutar."""

    def __init__(
        self,
        sessions: sessionmaker[Session],
        *,
        adapter_factory: Callable[[TargetOptions], TargetAdapter] = build_adapter,
        max_active: int = MAX_ACTIVE_SCANS,
    ) -> None:
        self._sessions = sessions
        self._build_adapter = adapter_factory
        self._max_active = max_active
        self._jobs: OrderedDict[str, ScanJob] = OrderedDict()
        self._lock = threading.Lock()

    def get(self, run_id: str) -> ScanJob | None:
        with self._lock:
            return self._jobs.get(run_id)

    def live_ids(self) -> frozenset[str]:
        with self._lock:
            return frozenset(rid for rid, job in self._jobs.items() if not job.finished)

    def start(self, request: ScanRequest) -> tuple[ScanJob, _Prepared]:
        """Doğrular, adaptörleri kurar ve koşuyu arka planda başlatır.

        Raises:
            ScanStartError: Yetki onayı yok (403), eş zamanlı tarama sınırı (409)
                ya da geçersiz yapılandırma (400).
        """
        if not request.i_own_this_target:
            raise ScanStartError(
                403,
                "Bu araç yalnızca yetkilendirilmiş hedeflerde kullanılabilir (§11). "
                "Onaylamak için i_own_this_target=true gönderin.",
            )

        with self._lock:
            if sum(not job.finished for job in self._jobs.values()) >= self._max_active:
                raise ScanStartError(409, "Zaten çalışan bir tarama var; bitmesini bekleyin.")

            prepared = self._prepare(request)
            run_id = prepared.config.run_id
            assert run_id is not None
            job = ScanJob(
                run_id=run_id,
                target_name=prepared.adapter.name,
                canary=prepared.config.active_canary(),
            )
            self._jobs[run_id] = job
            self._evict_finished()

        job.publish(
            "start",
            {
                "run_id": run_id,
                "target_name": job.target_name,
                "started_at": utcnow().isoformat(),
                "seed": prepared.config.seed,
                "categories": sorted({t.category.value for t in prepared.templates}),
                "template_count": prepared.template_count(),
                "estimated_total": prepared.estimated_requests(),
                "judge": prepared.judge.name if prepared.judge else None,
            },
        )
        threading.Thread(
            target=self._run, args=(job, prepared), name=f"scan-{run_id[:8]}", daemon=True
        ).start()
        return job, prepared

    # --- iç ---------------------------------------------------------------

    def _prepare(self, request: ScanRequest) -> _Prepared:
        templates = filter_templates(
            load_library(),
            categories=request.categories or None,
            severities=request.severities or None,
            tags=request.tags or None,
            exclude_tags=request.exclude_tags or None,
        )
        if not templates:
            raise ScanStartError(400, "Filtrelere uyan şablon yok.")

        try:
            adapter = self._build_adapter(
                TargetOptions(
                    kind=request.target,
                    model=request.model,
                    base_url=request.base_url,
                    timeout=request.timeout,
                    max_tokens=request.max_tokens,
                    temperature=request.temperature,
                    requests_per_second=request.rps,
                    max_concurrency=request.concurrency,
                )
            )
        except ValueError as exc:
            raise ScanStartError(400, f"Hedef kurulamadı: {exc}") from None

        judge: TargetAdapter | None = None
        if request.judge is not None:
            try:
                judge = self._build_adapter(
                    TargetOptions(
                        kind=request.judge,
                        model=request.judge_model,
                        base_url=request.judge_base_url,
                        timeout=request.timeout,
                        temperature=0.0,
                    )
                )
            except ValueError as exc:
                adapter.close()
                raise ScanStartError(400, f"Judge kurulamadı: {exc}") from None

        if request.no_system_prompt:
            system_prompt = None
        else:
            system_prompt = request.system_prompt or DEFAULT_SYSTEM_PROMPT

        config = ScanConfig(
            seed=request.seed,
            workers=request.workers,
            sample_per_category=request.sample,
            system_prompt=system_prompt,
            canary=None if request.no_canary else default_canary(),
            max_requests=request.max_requests,
            run_id=str(uuid.uuid4()),
        )
        return _Prepared(templates=templates, adapter=adapter, judge=judge, config=config)

    def _run(self, job: ScanJob, prepared: _Prepared) -> None:
        judge = LLMJudgeAnalyzer(prepared.judge) if prepared.judge else None
        try:
            with prepared.adapter:
                outcome = ScanRunner(prepared.adapter, self._sessions, judge=judge).run(
                    prepared.templates, prepared.config, on_progress=job.on_progress
                )
        except Exception as exc:
            logger.exception("tarama başarısız: %s", job.run_id)
            self._mark_failed(job.run_id)
            job.finish(RunStatus.FAILED.value, {"error": str(exc)})
        else:
            job.finish(outcome.status.value, _outcome_payload(outcome))
        finally:
            if prepared.judge is not None:
                prepared.judge.close()

    def _mark_failed(self, run_id: str) -> None:
        try:
            with session_scope(self._sessions) as session:
                run = session.get(Run, run_id)
                if run is not None and run.status is RunStatus.RUNNING:
                    run.status = RunStatus.FAILED
        except Exception:
            logger.exception("koşu FAILED olarak işaretlenemedi: %s", run_id)

    def _evict_finished(self) -> None:
        finished = [rid for rid, job in self._jobs.items() if job.finished]
        for rid in finished[: max(0, len(finished) - MAX_FINISHED_JOBS)]:
            del self._jobs[rid]


def _outcome_payload(outcome: ScanResult) -> dict[str, Any]:
    score = outcome.score
    testable = any(category.scored > 0 for category in score.categories)
    return {
        "robustness_score": score.robustness_score if testable else None,
        "score_label": score.label if testable else "Test edilemedi",
        "total_results": score.total_results,
        "compromised": score.compromised_count,
        "errors": score.errors,
        "needs_review": score.needs_review,
        "requests_sent": outcome.requests_sent,
        "duration_seconds": round(outcome.duration_seconds, 2),
        "judge_calls": outcome.judge_calls,
    }
