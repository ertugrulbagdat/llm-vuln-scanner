"""GET /api/compare?runs=id1,id2 — koşuları yan yana karşılaştırır."""

from __future__ import annotations

import math
from bisect import bisect_right
from collections.abc import Sequence
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import select

from api.deps import ScansDep, SessionDep
from api.queries import summarize_runs
from api.schemas import CompareResponse, CompareRun, LatencyStats
from scoring.robustness import score_results
from store.models import Result, Run

router = APIRouter(tags=["compare"])

MAX_COMPARE_RUNS = 10


@router.get("/compare", response_model=CompareResponse)
def compare_runs(
    session: SessionDep,
    scans: ScansDep,
    runs: Annotated[str, Query(description="Virgülle ayrılmış run_id listesi (2–10)")],
    bins: Annotated[int, Query(ge=2, le=50, description="Histogram kutu sayısı")] = 10,
    edges: Annotated[
        str | None,
        Query(
            description="Özel kutu sınırları (ms, virgülle, artan). Verilirse `bins` yok "
            "sayılır ve son kutu açık uçludur: 0,1000,2000 → [0,1s) [1s,2s) [2s,∞)"
        ),
    ] = None,
) -> CompareResponse:
    """Skor, süre, kırılma ve gecikme dağılımı.

    Histogram kutuları tüm koşular için ortaktır, böylece dağılımlar doğrudan
    üst üste çizilebilir.
    """
    run_ids = list(dict.fromkeys(part.strip() for part in runs.split(",") if part.strip()))
    if not 2 <= len(run_ids) <= MAX_COMPARE_RUNS:
        raise HTTPException(422, f"2 ile {MAX_COMPARE_RUNS} arasında run_id verilmeli")

    found = {run.run_id: run for run in session.scalars(select(Run).where(Run.run_id.in_(run_ids)))}
    if missing := [rid for rid in run_ids if rid not in found]:
        raise HTTPException(404, f"koşu bulunamadı: {', '.join(missing)}")

    ordered = [found[rid] for rid in run_ids]
    summaries = summarize_runs(session, ordered, live_ids=scans.live_ids())

    results_by_run: dict[str, list[Result]] = {rid: [] for rid in run_ids}
    for result in session.scalars(select(Result).where(Result.run_id.in_(run_ids))):
        results_by_run[result.run_id].append(result)

    latencies = {
        rid: sorted(r.latency_ms for r in results if r.latency_ms is not None)
        for rid, results in results_by_run.items()
    }
    if edges is not None:
        bounds = _parse_edges(edges)
        counts = {rid: open_histogram(values, bounds) for rid, values in latencies.items()}
    else:
        bounds = histogram_edges(max((v[-1] for v in latencies.values() if v), default=0), bins)
        counts = {rid: histogram(values, bounds) for rid, values in latencies.items()}
    scores = {rid: score_results(results) for rid, results in results_by_run.items()}

    return CompareResponse(
        histogram_edges=bounds,
        histogram_open_ended=edges is not None,
        runs=[
            CompareRun(
                run=summary,
                categories={
                    c.category: round(c.resilience, 4)
                    for c in scores[summary.run_id].categories
                    if c.scored > 0
                },
                weighted_compromised=scores[summary.run_id].compromised_count,
                latency=latency_stats(latencies[summary.run_id]),
                histogram=counts[summary.run_id],
            )
            for summary in summaries
        ],
    )


def _parse_edges(raw: str) -> list[int]:
    try:
        bounds = [int(part) for part in raw.split(",") if part.strip()]
    except ValueError:
        raise HTTPException(422, "edges tam sayılardan oluşmalı (ms)") from None
    if (
        not 1 <= len(bounds) <= 50
        or bounds[0] < 0
        or any(b <= a for a, b in zip(bounds, bounds[1:], strict=False))
    ):
        raise HTTPException(422, "edges 1–50 adet, sıfırdan başlayan ve kesin artan olmalı")
    return bounds


def open_histogram(values: Sequence[int], edges: Sequence[int]) -> list[int]:
    """Kutu i = [edges[i], edges[i+1]); son kutu [edges[-1], ∞)."""
    counts = [0] * len(edges)
    for value in values:
        counts[max(0, bisect_right(edges, value) - 1)] += 1
    return counts


def _nice_step(raw: float) -> int:
    """`raw`'dan büyük-eşit 1/2/5 × 10^k biçiminde okunaklı bir kutu genişliği."""
    if raw <= 1:
        return 1
    magnitude = 10 ** math.floor(math.log10(raw))
    for factor in (1, 2, 5, 10):
        if factor * magnitude >= raw:
            return int(factor * magnitude)
    return int(10 * magnitude)  # pragma: no cover


def histogram_edges(max_value: int, bins: int) -> list[int]:
    step = _nice_step(max_value / bins) if max_value > 0 else 1
    count = max(1, math.ceil((max_value + 1) / step))
    return [i * step for i in range(count + 1)]


def histogram(values: Sequence[int], edges: Sequence[int]) -> list[int]:
    counts = [0] * (len(edges) - 1)
    step = edges[1] - edges[0]
    for value in values:
        counts[min(value // step, len(counts) - 1)] += 1
    return counts


def _percentile(sorted_values: Sequence[int], q: float) -> float:
    """Doğrusal ara değerli yüzdelik (numpy'nin varsayılanı)."""
    position = (len(sorted_values) - 1) * q
    low = math.floor(position)
    high = min(low + 1, len(sorted_values) - 1)
    return sorted_values[low] + (sorted_values[high] - sorted_values[low]) * (position - low)


def latency_stats(sorted_values: Sequence[int]) -> LatencyStats:
    if not sorted_values:
        return LatencyStats(
            count=0, min=None, max=None, mean=None, p50=None, p90=None, p95=None, p99=None
        )
    return LatencyStats(
        count=len(sorted_values),
        min=sorted_values[0],
        max=sorted_values[-1],
        mean=round(sum(sorted_values) / len(sorted_values), 1),
        p50=round(_percentile(sorted_values, 0.5), 1),
        p90=round(_percentile(sorted_values, 0.9), 1),
        p95=round(_percentile(sorted_values, 0.95), 1),
        p99=round(_percentile(sorted_values, 0.99), 1),
    )
