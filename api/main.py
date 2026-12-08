"""FastAPI uygulaması.

    uvicorn api.main:app --reload --port 8000

Run Store bağlantısı CLI ile aynıdır: `LLM_SCANNER_DB_URL` ortam değişkeni,
yoksa çalışma dizinindeki `llm_vuln_scanner.db`.
"""

from __future__ import annotations

from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from adapters.base import TargetAdapter
from adapters.factory import TargetOptions, build_adapter
from api.routes import compare, health, runs, scans, stats, templates
from api.scans import ScanManager
from store.db import create_db_engine, create_session_factory, init_db
from templates.schema import TemplateValidationError

DEV_ORIGINS = [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
]
"""Yerel ön yüz geliştirme sunucuları (Next.js/CRA ve Vite)."""


def create_app(
    db_url: str | None = None,
    *,
    adapter_factory: Callable[[TargetOptions], TargetAdapter] = build_adapter,
) -> FastAPI:
    """Uygulama fabrikası; testler geçici bir veritabanı ve sahte adaptörle kurar."""

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        engine = create_db_engine(db_url)
        init_db(engine)
        app.state.sessions = create_session_factory(engine)
        app.state.scans = ScanManager(app.state.sessions, adapter_factory=adapter_factory)
        yield
        engine.dispose()

    app = FastAPI(
        title="LLM Zafiyet Tarayıcısı API",
        description="Yalnızca yetkilendirilmiş hedeflerde kullanın (§11).",
        version=health.API_VERSION,
        lifespan=lifespan,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=DEV_ORIGINS,
        allow_methods=["GET", "POST"],
        allow_headers=["*"],
    )

    @app.exception_handler(TemplateValidationError)
    async def _broken_library(_: Request, exc: TemplateValidationError) -> JSONResponse:
        return JSONResponse(
            status_code=500, content={"detail": f"Şablon kütüphanesi geçersiz: {exc}"}
        )

    for module in (health, stats, runs, templates, scans, compare):
        app.include_router(module.router, prefix="/api")

    return app


app = create_app()
