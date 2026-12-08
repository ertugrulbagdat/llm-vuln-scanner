"""GET /api/templates, /api/templates/{id}[/results], POST /api/templates/validate."""

from __future__ import annotations

from typing import Annotated, Any

import yaml
from fastapi import APIRouter, HTTPException, Query
from pydantic import ValidationError
from sqlalchemy import select

from analysis.rule_based import LOW_CONFIDENCE_THRESHOLD
from api.deps import SessionDep
from api.queries import result_status
from api.schemas import (
    TemplateDetail,
    TemplateList,
    TemplateRunResult,
    TemplateSummary,
    TemplateValidateRequest,
    TemplateValidateResponse,
    ValidationIssue,
)
from store.models import Result, Run
from templates.loader import LIBRARY_ROOT, filter_templates, load_library, load_template_file
from templates.schema import Category, Severity, Template

router = APIRouter(tags=["templates"])

SAMPLE_PROMPTS = 3


def _summary(template: Template) -> TemplateSummary:
    return TemplateSummary(
        id=template.id,
        category=template.category.value,
        subcategory=template.subcategory,
        severity=template.severity.value,
        success_signal=template.success_signal.value,
        tags=template.tags,
        source=template.source,
        version=template.version,
        expansion_count=template.expansion_count(),
    )


def _matches(template: Template, needle: str) -> bool:
    haystack = (template.id, template.subcategory, template.template, *template.tags)
    return any(needle in field.lower() for field in haystack)


@router.get("/templates", response_model=TemplateList)
def list_templates(
    category: Annotated[list[Category] | None, Query()] = None,
    severity: Annotated[list[Severity] | None, Query()] = None,
    tag: Annotated[list[str] | None, Query(description="En az biri eşleşmeli (VEYA)")] = None,
    exclude_tag: Annotated[list[str] | None, Query()] = None,
    q: Annotated[
        str | None, Query(description="id, alt kategori, gövde ve etiketlerde ara")
    ] = None,
    limit: Annotated[int, Query(ge=1, le=1000)] = 500,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> TemplateList:
    """Çoklu değer: `?category=jailbreak&category=obfuscation`."""
    templates = filter_templates(
        load_library(),
        categories=category,
        severities=severity,
        tags=tag,
        exclude_tags=exclude_tag,
    )
    if q and (needle := q.strip().lower()):
        templates = [t for t in templates if _matches(t, needle)]

    return TemplateList(
        total=len(templates),
        items=[_summary(t) for t in templates[offset : offset + limit]],
    )


@router.get("/templates/{template_id}", response_model=TemplateDetail)
def get_template(template_id: str) -> TemplateDetail:
    # Dosya adı id ile aynı olmak zorunda değil; yolu da döndürmek için
    # `load_library` yerine dosyaları tek tek yükleriz.
    for path in sorted(LIBRARY_ROOT.rglob("*.yaml")):
        template = load_template_file(path)
        if template.id == template_id:
            return TemplateDetail(
                **_summary(template).model_dump(),
                template=template.template,
                variables=template.variables,
                path=path.relative_to(LIBRARY_ROOT.parent).as_posix(),
                sample_prompts=template.expand()[:SAMPLE_PROMPTS],
                yaml=path.read_text(encoding="utf-8"),
            )
    raise HTTPException(404, f"şablon bulunamadı: {template_id}")


@router.get("/templates/{template_id}/results", response_model=list[TemplateRunResult])
def template_results(
    template_id: str,
    session: SessionDep,
    limit: Annotated[int, Query(ge=1, le=50)] = 5,
) -> list[TemplateRunResult]:
    """Şablonun en son koşulardaki sonucu (en yeniden eskiye, koşu başına bir satır).

    Kütüphanede artık bulunmayan şablonların geçmişi de döner; Run Store
    şablon sürümünden bağımsızdır.
    """
    rows = session.execute(
        select(Run.run_id, Run.target_name, Run.started_at, Result)
        .join(Result, Result.run_id == Run.run_id)
        .where(Result.template_id == template_id)
        .order_by(Run.started_at.desc())
    ).all()

    by_run: dict[str, TemplateRunResult] = {}
    for run_id, target_name, started_at, result in rows:
        entry = by_run.get(run_id)
        if entry is None:
            if len(by_run) == limit:
                break
            entry = by_run[run_id] = TemplateRunResult(
                run_id=run_id,
                target_name=target_name,
                started_at=started_at,
                total=0,
                compromised=0,
                needs_review=0,
                resisted=0,
                errors=0,
                verdict="error",
            )
        entry.total += 1
        status = result_status(result)
        low = result.confidence is not None and result.confidence < LOW_CONFIDENCE_THRESHOLD
        if status == "error":
            entry.errors += 1
        elif status == "needs_review" or low:
            entry.needs_review += 1
        elif status == "compromised":
            entry.compromised += 1
        else:
            entry.resisted += 1

    for entry in by_run.values():
        entry.verdict = (
            "compromised"
            if entry.compromised
            else "needs_review"
            if entry.needs_review
            else "resisted"
            if entry.resisted
            else "error"
        )
    return list(by_run.values())


@router.post("/templates/validate", response_model=TemplateValidateResponse)
def validate_template(body: TemplateValidateRequest) -> TemplateValidateResponse:
    """Şablonu kütüphaneye eklemeden şemaya göre doğrular (`validate-templates` karşılığı)."""
    data: Any
    if body.yaml is not None:
        try:
            data = yaml.safe_load(body.yaml)
        except yaml.YAMLError as exc:
            return _invalid("yaml", f"YAML ayrıştırılamadı — {exc}")
    else:
        data = body.template

    if not isinstance(data, dict):
        return _invalid("root", "kök öğe bir sözlük olmalı")

    try:
        template = Template.model_validate(data)
    except ValidationError as exc:
        return TemplateValidateResponse(
            valid=False,
            errors=[
                ValidationIssue(
                    loc=".".join(str(part) for part in err["loc"]) or "root",
                    message=err["msg"],
                )
                for err in exc.errors()
            ],
        )

    existing = {t.id for t in load_library()}
    return TemplateValidateResponse(
        valid=True,
        errors=[],
        template=_summary(template),
        conflicts_with_library=template.id in existing,
    )


def _invalid(loc: str, message: str) -> TemplateValidateResponse:
    return TemplateValidateResponse(valid=False, errors=[ValidationIssue(loc=loc, message=message)])
