"""GET /api/health — sunucu, Run Store ve yerel Ollama durumu."""

from __future__ import annotations

import os
from typing import Annotated, Any

import httpx
from fastapi import APIRouter, Depends
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import text
from sqlalchemy.orm import Session, sessionmaker

from adapters.openai_compat import DEFAULT_OLLAMA_BASE_URL
from api.deps import ScansDep, get_sessions
from api.schemas import HealthResponse, OllamaModel, OllamaStatus

router = APIRouter(tags=["health"])

API_VERSION = "0.1.0"
OLLAMA_TIMEOUT_SECONDS = 2.0


def ollama_root() -> str:
    """Ollama'nın yerel API kökü; `LLM_SCANNER_OLLAMA_URL` ile değiştirilebilir."""
    configured = os.getenv("LLM_SCANNER_OLLAMA_URL")
    if configured:
        return configured.rstrip("/")
    return DEFAULT_OLLAMA_BASE_URL.removesuffix("/v1")


async def probe_ollama(root: str) -> OllamaStatus:
    url = f"{root}/api/tags"
    try:
        async with httpx.AsyncClient(timeout=OLLAMA_TIMEOUT_SECONDS) as client:
            response = await client.get(url)
            response.raise_for_status()
            payload: dict[str, Any] = response.json()
    except (httpx.HTTPError, ValueError) as exc:
        reason = f"{type(exc).__name__}: {exc}" if str(exc) else type(exc).__name__
        return OllamaStatus(url=url, reachable=False, error=reason)

    models = []
    for item in payload.get("models", []):
        details = item.get("details") or {}
        models.append(
            OllamaModel(
                name=item.get("name") or item.get("model") or "?",
                size_bytes=item.get("size"),
                family=details.get("family"),
                parameter_size=details.get("parameter_size"),
                quantization=details.get("quantization_level"),
                modified_at=item.get("modified_at"),
            )
        )
    return OllamaStatus(url=url, reachable=True, models=models)


def _database_ok(sessions: sessionmaker[Session]) -> bool:
    try:
        with sessions() as session:
            session.execute(text("SELECT 1"))
    except Exception:
        return False
    return True


@router.get("/health", response_model=HealthResponse)
async def health(
    scans: ScansDep,
    sessions: Annotated[sessionmaker[Session], Depends(get_sessions)],
) -> HealthResponse:
    """Sunucu her zaman 200 döner; bileşen sorunları alanlarda raporlanır.

    Ollama'ya ulaşılamaması `degraded` sayılmaz — hedef Anthropic ya da başka
    bir OpenAI-uyumlu servis olabilir.
    """
    database = await run_in_threadpool(_database_ok, sessions)
    ollama = await probe_ollama(ollama_root())
    return HealthResponse(
        status="ok" if database else "degraded",
        version=API_VERSION,
        database=database,
        active_scans=len(scans.live_ids()),
        ollama=ollama,
    )
