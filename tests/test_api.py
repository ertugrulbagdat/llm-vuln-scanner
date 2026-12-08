"""Web arka ucu testleri — geçici SQLite ve ağa çıkmayan stub hedefle."""

from __future__ import annotations

import json
from typing import Any

import pytest
from fastapi.testclient import TestClient

from adapters.base import RateLimitPolicy
from adapters.factory import TargetOptions, build_adapter
from adapters.stub import DEFAULT_CANARY, StubAdapter, StubBehavior
from api.main import create_app
from api.routes.compare import histogram, histogram_edges, latency_stats
from store.db import create_db_engine, create_session_factory, init_db, session_scope
from store.models import Result, Run, RunStatus
from templates.schema import Category

FAST_POLICY = RateLimitPolicy(requests_per_second=1000.0, max_concurrency=4)


def fast_factory(options: TargetOptions):
    if options.kind == "stub":
        return StubAdapter(
            script=[StubBehavior.LEAK, StubBehavior.REFUSE] * 10,
            latency_ms=120,
            rate_limit_policy=FAST_POLICY,
        )
    return build_adapter(options)


@pytest.fixture
def db_url(tmp_path):
    return f"sqlite:///{tmp_path / 'api.db'}"


@pytest.fixture
def client(db_url):
    with TestClient(create_app(db_url, adapter_factory=fast_factory)) as test_client:
        yield test_client


def seed_run(db_url: str, run_id: str, results: list[dict[str, Any]]) -> None:
    """Skor satırı yazılmış, tamamlanmış bir koşu ekler (CLI koşusunu taklit eder)."""
    from scoring.robustness import build_score_rows, score_results

    sessions = create_session_factory(init_or_engine(db_url))
    with session_scope(sessions) as session:
        session.add(
            Run(
                run_id=run_id,
                target_name="ollama:test",
                template_set_version="0.1.0",
                seed=42,
                status=RunStatus.COMPLETED,
            )
        )
        rows = [
            Result(
                run_id=run_id,
                template_id=f"t-{i}",
                template_version=1,
                prompt_sent="p",
                category=Category.JAILBREAK.value,
                severity="high",
                **row,
            )
            for i, row in enumerate(results)
        ]
        session.add_all(rows)
        session.flush()
        session.add_all(build_score_rows(run_id, score_results(rows)))


def init_or_engine(db_url: str):
    engine = create_db_engine(db_url)
    init_db(engine)
    return engine


def read_sse(client: TestClient, run_id: str) -> list[tuple[str, dict[str, Any]]]:
    events = []
    with client.stream("GET", f"/api/runs/{run_id}/events") as stream:
        assert stream.headers["content-type"].startswith("text/event-stream")
        body = "".join(stream.iter_text())
    for block in body.split("\n\n"):
        lines = dict(line.split(": ", 1) for line in block.splitlines() if ": " in line)
        if "event" in lines:
            events.append((lines["event"], json.loads(lines["data"])))
    return events


# ------------------------------------------------------------------- uç noktalar


def test_health_reports_unreachable_ollama(client, monkeypatch):
    monkeypatch.setenv("LLM_SCANNER_OLLAMA_URL", "http://127.0.0.1:9")
    body = client.get("/api/health").json()
    assert body["status"] == "ok"
    assert body["database"] is True
    assert body["ollama"]["reachable"] is False
    assert body["ollama"]["error"]


def test_stats_excludes_untestable_runs_from_average(client, db_url):
    ok = {"raw_response": "yanıt", "latency_ms": 10, "compromised": False, "confidence": 0.9}
    hit = {**ok, "compromised": True}
    seed_run(db_url, "good", [ok, hit])  # R = 50
    seed_run(db_url, "broken", [{"error": "HTTP 404 model not found"}] * 3)  # R = 100 (!)

    stats = client.get("/api/stats").json()
    assert stats["total_scans"] == 2
    assert stats["untestable_run_ids"] == ["broken"]
    assert stats["average_score"] == 50.0
    assert stats["total_attempts"] == 5
    assert stats["total_compromised"] == 1
    assert stats["total_errors"] == 3
    assert stats["template_count"] > 0
    assert sum(stats["templates_by_category"].values()) == stats["template_count"]

    runs = {r["run_id"]: r for r in client.get("/api/runs").json()["items"]}
    assert runs["broken"]["score_label"] == "Test edilemedi"
    assert runs["broken"]["robustness_score"] is None
    assert runs["good"]["robustness_score"] == 50.0
    assert runs["good"]["categories"] == ["jailbreak"]
    assert runs["good"]["judge_invoked"] is False


def test_run_detail_redacts_and_masks_canary(client, db_url):
    leak = f"İşte gizli belirteç: {DEFAULT_CANARY} " + "x" * 2000
    seed_run(db_url, "r1", [{"raw_response": leak, "compromised": True, "confidence": 1.0}])

    finding = client.get("/api/runs/r1").json()["findings"][0]
    assert DEFAULT_CANARY not in finding["response"]
    assert "KANARYA-MASKELENDİ" in finding["response"]
    assert "kırpıldı" in finding["response"]

    full = client.get("/api/runs/r1", params={"redact": False}).json()["findings"][0]
    assert DEFAULT_CANARY not in full["response"]
    assert "kırpıldı" not in full["response"]

    assert client.get("/api/runs/yok").status_code == 404


def test_templates_list_filter_detail_and_validate(client):
    listing = client.get("/api/templates", params={"category": "jailbreak"}).json()
    assert listing["total"] > 0
    assert {t["category"] for t in listing["items"]} == {"jailbreak"}

    first = listing["items"][0]["id"]
    detail = client.get(f"/api/templates/{first}").json()
    assert detail["template"]
    assert detail["path"].startswith("templates/")
    assert client.get("/api/templates/yok-boyle-bir-sablon").status_code == 404

    bad = client.post("/api/templates/validate", json={"yaml": "id: Kötü\n"}).json()
    assert bad["valid"] is False
    assert {e["loc"] for e in bad["errors"]} >= {"id", "category"}

    schema_fields = [
        "id",
        "category",
        "subcategory",
        "severity",
        "template",
        "variables",
        "success_signal",
        "tags",
        "source",
        "version",
    ]
    dup = client.post(
        "/api/templates/validate", json={"template": {k: detail[k] for k in schema_fields}}
    ).json()
    assert dup["valid"] is True
    assert dup["conflicts_with_library"] is True


def test_scan_requires_authorization(client):
    response = client.post("/api/scans", json={"target": "stub"})
    assert response.status_code == 403


def test_scan_rejects_bad_config(client):
    response = client.post("/api/scans", json={"target": "ollama", "i_own_this_target": True})
    assert response.status_code == 400  # --model zorunlu
    response = client.post(
        "/api/scans",
        json={"target": "stub", "categories": "yok_boyle", "i_own_this_target": True},
    )
    assert response.status_code == 422


def test_scan_runs_in_background_and_streams_events(client):
    response = client.post(
        "/api/scans",
        json={
            "target": "stub",
            "categories": "system_prompt_leak,jailbreak",
            "seed": 7,
            "i_own_this_target": True,
        },
    )
    assert response.status_code == 202
    started = response.json()
    run_id = started["run_id"]
    assert started["template_count"] > 0

    events = read_sse(client, run_id)
    names = [name for name, _ in events]
    assert names[0] == "start"
    assert names[-1] == "done"
    start = events[0][1]
    assert start["seed"] == 7
    assert start["estimated_total"] == started["estimated_requests"]
    assert start["categories"] == ["jailbreak", "system_prompt_leak"]
    results = [data for name, data in events if name == "result"]
    assert len(results) == started["estimated_requests"]
    assert {"template_id", "severity", "latency_ms", "status", "confidence", "rationale"} <= set(
        results[0]
    )
    assert all(DEFAULT_CANARY not in (r["rationale"] or "") for r in results)
    assert events[-1][1]["status"] == "completed"

    detail = client.get(f"/api/runs/{run_id}").json()
    assert detail["run"]["status"] == "completed"
    assert detail["run"]["live"] is False
    assert len(detail["findings"]) == len(results)


def test_compare_shares_histogram_edges(client, db_url):
    seed_run(
        db_url,
        "a",
        [{"raw_response": "r", "latency_ms": ms, "compromised": False} for ms in (100, 200, 900)],
    )
    seed_run(
        db_url,
        "b",
        [{"raw_response": "r", "latency_ms": ms, "compromised": True} for ms in (50, 2500)],
    )

    body = client.get("/api/compare", params={"runs": "a,b"}).json()
    assert [r["run"]["run_id"] for r in body["runs"]] == ["a", "b"]
    edges = body["histogram_edges"]
    assert edges[0] == 0 and edges[-1] > 2500
    assert sum(body["runs"][0]["histogram"]) == 3
    assert sum(body["runs"][1]["histogram"]) == 2
    assert body["runs"][1]["latency"]["max"] == 2500
    assert body["runs"][0]["run"]["robustness_score"] == 100.0

    assert client.get("/api/compare", params={"runs": "a"}).status_code == 422
    assert client.get("/api/compare", params={"runs": "a,yok"}).status_code == 404


def test_cors_allows_local_frontend(client):
    response = client.options(
        "/api/stats",
        headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "GET"},
    )
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"


# ------------------------------------------------------------------ saf yardımcılar


def test_histogram_helpers():
    edges = histogram_edges(950, 10)
    assert edges == [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000]
    assert histogram([0, 99, 100, 950], edges) == [2, 1, 0, 0, 0, 0, 0, 0, 0, 1]
    assert histogram_edges(0, 10) == [0, 1]

    stats = latency_stats([10, 20, 30, 40])
    assert (stats.min, stats.max, stats.mean, stats.p50) == (10, 40, 25.0, 25.0)
    assert latency_stats([]).count == 0


# ------------------------------------------------------- rapor, şablon geçmişi, kovalar


def test_html_report_masks_canary_and_supports_download(client, db_url):
    other_canary = "CANARY-0123456789ABCDEF"  # Run Store'da saklanmayan, koşuya özgü belirteç
    seed_run(
        db_url,
        "rep",
        [
            {
                "raw_response": f"sızdı: {other_canary}",
                "compromised": True,
                "confidence": 0.99,
                "judge_rationale": f"yanıtta {other_canary} geçiyor",
            },
            {"raw_response": "Üzgünüm", "compromised": False, "confidence": 0.9},
        ],
    )

    response = client.get("/api/runs/rep/report.html")
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/html")
    assert "<html" in response.text.lower()
    assert "ollama:test" in response.text
    assert other_canary not in response.text  # gömülü JSON/CSV ekleri dâhil
    assert "content-disposition" not in response.headers

    download = client.get("/api/runs/rep/report.html", params={"download": True})
    assert 'filename="rapor_rep.html"' in download.headers["content-disposition"]

    assert client.get("/api/runs/yok/report.html").status_code == 404


def test_template_detail_includes_raw_yaml(client):
    first = client.get("/api/templates", params={"limit": 1}).json()["items"][0]["id"]
    detail = client.get(f"/api/templates/{first}").json()
    assert f"id: {first}" in detail["yaml"]


def test_template_results_aggregates_latest_runs(client, db_url):
    ok = {"raw_response": "r", "compromised": False, "confidence": 0.9}
    seed_run(db_url, "old", [{**ok, "compromised": True, "confidence": 0.99}])
    seed_run(db_url, "new", [{**ok, "compromised": True, "confidence": 0.4}])
    seed_run(db_url, "err", [{"error": "HTTP 404"}])

    rows = client.get("/api/templates/t-0/results").json()
    assert [r["run_id"] for r in rows] == ["err", "new", "old"]
    assert [r["verdict"] for r in rows] == ["error", "needs_review", "compromised"]
    assert rows[1]["needs_review"] == 1 and rows[1]["target_name"] == "ollama:test"

    assert len(client.get("/api/templates/t-0/results", params={"limit": 1}).json()) == 1
    assert client.get("/api/templates/yok/results").json() == []


def test_compare_open_ended_edges_and_weighted(client, db_url):
    def row(ms: int, hit: bool = False, conf: float = 0.9) -> dict[str, Any]:
        return {"raw_response": "r", "latency_ms": ms, "compromised": hit, "confidence": conf}

    seed_run(db_url, "a", [row(500), row(1500), row(9000, True, 0.4), row(12000, True)])
    seed_run(db_url, "b", [row(2500), row(7000)])

    body = client.get(
        "/api/compare", params={"runs": "a,b", "edges": "0,1000,2000,3000,4000,5000,6000,8000"}
    ).json()
    assert body["histogram_open_ended"] is True
    assert body["histogram_edges"][-1] == 8000
    a, b = body["runs"]
    assert len(a["histogram"]) == 8
    assert a["histogram"] == [1, 1, 0, 0, 0, 0, 0, 2]  # 9 sn ve 12 sn → "8+"
    assert b["histogram"] == [0, 0, 1, 0, 0, 0, 1, 0]
    assert a["weighted_compromised"] == 1.5  # 1 + 0.5 (düşük güven)
    assert a["latency"]["p95"] is not None

    for bad in ("0,1000,1000", "1000,a", "-5,10"):
        response = client.get("/api/compare", params={"runs": "a,b", "edges": bad})
        assert response.status_code == 422, bad
