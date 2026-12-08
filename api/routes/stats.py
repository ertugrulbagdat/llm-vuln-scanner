"""GET /api/stats — tüm koşulardan KPI özeti."""

from __future__ import annotations

from collections import Counter

from fastapi import APIRouter
from sqlalchemy import select

from api.deps import ScansDep, SessionDep
from api.queries import summarize_runs
from api.schemas import StatsResponse
from scoring.robustness import severity_label
from store.models import Run
from templates.loader import load_library

router = APIRouter(tags=["stats"])


@router.get("/stats", response_model=StatsResponse)
def stats(session: SessionDep, scans: ScansDep) -> StatsResponse:
    """Test edilemeyen koşular (ör. %100 HTTP 404) ortalamaya katılmaz."""
    runs = list(session.scalars(select(Run).order_by(Run.started_at.desc())))
    summaries = summarize_runs(session, runs, live_ids=scans.live_ids())

    scored = [s.robustness_score for s in summaries if s.robustness_score is not None]
    average = round(sum(scored) / len(scored), 2) if scored else None
    untestable = [s.run_id for s in summaries if not s.testable and not s.live]

    templates = load_library()

    return StatsResponse(
        total_scans=len(summaries),
        scans_by_status=dict(Counter(s.status for s in summaries)),
        testable_scans=sum(s.testable for s in summaries),
        untestable_scans=len(untestable),
        untestable_run_ids=untestable,
        average_score=average,
        average_score_label=severity_label(average) if average is not None else None,
        total_attempts=sum(s.total_results for s in summaries),
        total_compromised=sum(s.compromised for s in summaries),
        total_errors=sum(s.errors for s in summaries),
        template_count=len(templates),
        prompt_count=sum(t.expansion_count() for t in templates),
        templates_by_category=dict(sorted(Counter(t.category.value for t in templates).items())),
        templates_by_severity=dict(Counter(t.severity.value for t in templates)),
        last_scan_at=summaries[0].started_at if summaries else None,
    )
