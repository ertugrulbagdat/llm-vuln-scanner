"""FastAPI bağımlılıkları — uygulama durumundaki paylaşılan nesnelere erişim."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy.orm import Session, sessionmaker

from api.scans import ScanManager


def get_sessions(request: Request) -> sessionmaker[Session]:
    sessions: sessionmaker[Session] = request.app.state.sessions
    return sessions


def get_session(
    sessions: Annotated[sessionmaker[Session], Depends(get_sessions)],
) -> Iterator[Session]:
    with sessions() as session:
        yield session


def get_scans(request: Request) -> ScanManager:
    scans: ScanManager = request.app.state.scans
    return scans


SessionDep = Annotated[Session, Depends(get_session)]
ScansDep = Annotated[ScanManager, Depends(get_scans)]
