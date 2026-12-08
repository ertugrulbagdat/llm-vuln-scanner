"""POST /api/scans — `cli.py scan` karşılığı, arka planda çalışır."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, status
from fastapi.concurrency import run_in_threadpool

from api.deps import ScansDep
from api.scans import ScanStartError
from api.schemas import ScanRequest, ScanStarted

router = APIRouter(tags=["scans"])


@router.post(
    "/scans",
    response_model=ScanStarted,
    status_code=status.HTTP_202_ACCEPTED,
    responses={
        400: {"description": "Geçersiz hedef/judge yapılandırması veya filtreye uyan şablon yok"},
        403: {"description": "i_own_this_target onaylanmadı (§11)"},
        409: {"description": "Zaten çalışan bir tarama var"},
    },
)
async def start_scan(body: ScanRequest, scans: ScansDep) -> ScanStarted:
    """Taramayı başlatır ve hemen `run_id` döner.

    İlerleme `GET /api/runs/{run_id}/events` (SSE) ile izlenir; bitince sonuçlar
    `GET /api/runs/{run_id}` altındadır.
    """
    try:
        # Şablon kütüphanesini yüklemek ve adaptör kurmak bloklayıcıdır.
        job, prepared = await run_in_threadpool(scans.start, body)
    except ScanStartError as exc:
        raise HTTPException(exc.status_code, exc.detail) from None

    return ScanStarted(
        run_id=job.run_id,
        status=job.status,
        target_name=job.target_name,
        template_count=prepared.template_count(),
        estimated_requests=prepared.estimated_requests(),
        events_url=f"/api/runs/{job.run_id}/events",
    )
