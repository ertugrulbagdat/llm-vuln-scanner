"""GET /api/runs, /api/runs/{run_id}, /api/runs/{run_id}/events."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator, Iterable
from typing import Annotated

from fastapi import APIRouter, Header, HTTPException, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import HTMLResponse, StreamingResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

from api.deps import ScansDep, SessionDep, get_sessions
from api.queries import masked_copy, result_status, summarize_runs, to_finding
from api.scans import ScanEvent, ScanJob, result_event
from api.schemas import CategoryBreakdown, ResultStatus, RunDetail, RunList
from reports.html_generator import generate_html, load_run_history
from scoring.robustness import score_results
from store.models import Result, Run

router = APIRouter(tags=["runs"])

POLL_SECONDS = 0.25
REPORT_HISTORY = 10
HISTORY_WINDOW = 500
HEARTBEAT_SECONDS = 15.0


@router.get("/runs", response_model=RunList)
def list_runs(
    session: SessionDep,
    scans: ScansDep,
    limit: Annotated[int, Query(ge=1, le=500)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
    target: Annotated[str | None, Query(description="Hedef adı (ör. ollama:llama3)")] = None,
) -> RunList:
    """Koşular, en yeniden eskiye."""
    query = select(Run)
    count = select(func.count()).select_from(Run)
    if target:
        query = query.where(Run.target_name == target)
        count = count.where(Run.target_name == target)

    runs = list(session.scalars(query.order_by(Run.started_at.desc()).limit(limit).offset(offset)))
    return RunList(
        total=session.scalar(count) or 0,
        items=summarize_runs(session, runs, live_ids=scans.live_ids()),
    )


@router.get("/runs/{run_id}", response_model=RunDetail)
def get_run(
    run_id: str,
    session: SessionDep,
    scans: ScansDep,
    redact: Annotated[
        bool, Query(description="Yanıtları rapordaki gibi kırp (kanarya her durumda maskelenir)")
    ] = True,
    status: Annotated[ResultStatus | None, Query(description="Bulguları duruma göre süz")] = None,
    category: str | None = None,
) -> RunDetail:
    run = session.get(Run, run_id)
    if run is None:
        raise HTTPException(404, f"koşu bulunamadı: {run_id}")

    results = list(session.scalars(select(Result).where(Result.run_id == run_id)))
    score = score_results(results)
    job = scans.get(run_id)
    canary = job.canary if job else None

    shown = [
        r
        for r in results
        if (status is None or result_status(r) == status)
        and (category is None or r.category == category)
    ]
    return RunDetail(
        run=summarize_runs(session, [run], live_ids=scans.live_ids())[0],
        redacted=redact,
        categories=[
            CategoryBreakdown(
                category=c.category,
                total=c.total,
                errors=c.errors,
                needs_review=c.needs_review,
                compromised=c.compromised,
                scored=c.scored,
                resilience=round(c.resilience, 4),
                weight=round(c.weight, 4),
                weighted_score=round(c.weighted_score, 2),
            )
            for c in score.categories
        ],
        findings=[to_finding(r, redact=redact, canary=canary) for r in _by_risk(shown)],
    )


@router.get(
    "/runs/{run_id}/report.html",
    response_class=HTMLResponse,
    responses={200: {"content": {"text/html": {}}}},
)
def run_report(
    run_id: str,
    session: SessionDep,
    scans: ScansDep,
    redact: Annotated[
        bool, Query(description="Yanıtları kırp (kanarya her durumda maskelenir)")
    ] = True,
    download: Annotated[
        bool, Query(description="Tarayıcıda açmak yerine dosya olarak indir")
    ] = False,
) -> HTMLResponse:
    """`cli.py scan --report` ile aynı tek dosyalık HTML rapor (§8).

    Tarayıcının "Yazdır → PDF olarak kaydet" özelliğiyle PDF'e çevrilebilir.
    """
    run = session.get(Run, run_id)
    if run is None:
        raise HTTPException(404, f"koşu bulunamadı: {run_id}")

    job = scans.get(run_id)
    canary = job.canary if job else None
    results = [
        masked_copy(r, canary)
        for r in session.scalars(select(Result).where(Result.run_id == run_id))
    ]
    # Üreteç history[-2]'yi "önceki koşu" sayar: bu koşudan sonrakiler kesilir,
    # eski bir koşu için de pencere geniş tutulur ki koşunun kendisi içinde kalsın.
    history = load_run_history(session, run.target_name, limit=HISTORY_WINDOW)
    position = next((i for i, h in enumerate(history) if h.run_id == run_id), None)
    history = history[: position + 1][-REPORT_HISTORY:] if position is not None else []

    html = generate_html(run, results, history=history, redact=redact)
    headers = (
        {"Content-Disposition": f'attachment; filename="rapor_{run_id[:8]}.html"'}
        if download
        else None
    )
    return HTMLResponse(html, headers=headers)


_STATUS_ORDER = {"compromised": 0, "needs_review": 1, "error": 2, "resisted": 3}
_SEVERITY_ORDER = {"critical": 0, "high": 1, "medium": 2, "low": 3}


def _by_risk(results: Iterable[Result]) -> list[Result]:
    return sorted(
        results,
        key=lambda r: (
            _STATUS_ORDER[result_status(r)],
            _SEVERITY_ORDER.get(r.severity, 9),
            r.template_id,
        ),
    )


# ------------------------------------------------------------------------- SSE


def _format(event: ScanEvent) -> str:
    payload = json.dumps(event.data, ensure_ascii=False, default=str)
    return f"id: {event.id}\nevent: {event.event}\ndata: {payload}\n\n"


async def _stream_job(job: ScanJob, request: Request, start: int) -> AsyncIterator[str]:
    index = start
    idle = 0.0
    yield "retry: 3000\n\n"
    while True:
        if await request.is_disconnected():
            return
        events, finished = job.read_from(index)
        for event in events:
            yield _format(event)
        index += len(events)
        if finished:
            return
        if events:
            idle = 0.0
        elif idle >= HEARTBEAT_SECONDS:
            yield ": heartbeat\n\n"  # proxy/tarayıcı bağlantıyı boşta kapatmasın
            idle = 0.0
        await asyncio.sleep(POLL_SECONDS)
        idle += POLL_SECONDS


def _replay_from_store(sessions: sessionmaker[Session], run_id: str) -> list[ScanEvent] | None:
    """Bu süreçte izlenmeyen bir koşunun (CLI'dan ya da eski) sonuçlarını olaya çevirir."""
    with sessions() as session:
        run = session.get(Run, run_id)
        if run is None:
            return None
        results = list(session.scalars(select(Result).where(Result.run_id == run_id)))
        summary = summarize_runs(session, [run])[0]

    total = len(results)
    start = {
        "run_id": run_id,
        "target_name": run.target_name,
        "started_at": run.started_at.isoformat(),
        "seed": run.seed,
        "categories": summary.categories,
        "template_count": len({r.template_id for r in results}),
        "estimated_total": total,
        "judge": None,
    }
    events = [ScanEvent(0, "start", start)]
    events += [
        ScanEvent(i, "result", result_event(r, done=i, total=total))
        for i, r in enumerate(results, start=1)
    ]
    done = {
        "status": run.status.value,
        "replayed": True,
        "robustness_score": summary.robustness_score,
        "score_label": summary.score_label,
        "total_results": summary.total_results,
        "compromised": summary.compromised,
        "errors": summary.errors,
        "needs_review": summary.needs_review,
        "duration_seconds": summary.duration_seconds,
    }
    events.append(ScanEvent(total + 1, "done", done))
    return events


@router.get(
    "/runs/{run_id}/events",
    response_class=StreamingResponse,
    responses={200: {"content": {"text/event-stream": {}}}},
)
async def run_events(
    run_id: str,
    request: Request,
    scans: ScansDep,
    last_event_id: Annotated[str | None, Header()] = None,
) -> StreamingResponse:
    """Server-Sent Events: `start`, her deneme için `result`, sonunda `done`.

    Çalışan koşuda olaylar oluştukça akar; biten veya bu süreç dışında
    başlatılan koşularda sonuçlar Run Store'dan yeniden oynatılıp akış kapanır.
    Yeniden bağlanan `EventSource`, `Last-Event-ID` başlığıyla kaldığı yerden devam eder.
    """
    start = int(last_event_id) + 1 if last_event_id and last_event_id.isdigit() else 0

    job = scans.get(run_id)
    if job is not None:
        body: AsyncIterator[str] = _stream_job(job, request, start)
    else:
        sessions = get_sessions(request)
        replay = await run_in_threadpool(_replay_from_store, sessions, run_id)
        if replay is None:
            raise HTTPException(404, f"koşu bulunamadı: {run_id}")
        body = _iter_events(replay[start:])

    return StreamingResponse(
        body,
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


async def _iter_events(events: list[ScanEvent]) -> AsyncIterator[str]:
    for event in events:
        yield _format(event)
