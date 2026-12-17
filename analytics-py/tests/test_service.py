import pytest
from fastapi.testclient import TestClient

TOKEN = "test-token-0123456789abcdef"
H = {"X-Service-Token": TOKEN}


@pytest.fixture(autouse=True)
def _env(monkeypatch):
    monkeypatch.setenv("ANALYTICS_SERVICE_TOKEN", TOKEN)


@pytest.fixture
def client():
    from service.main import app
    return TestClient(app, raise_server_exceptions=False)


def T(i, status="todo", created="2026-11-01T00:00:00Z", completed=None, due=None, assignee="u1", project="p1"):
    return {"task_id": f"t{i}", "project_id": project, "assignee_id": assignee, "status": status, "created_at": created, "completed_at": completed, "due_date": due}


BODY = {"as_of": "2026-12-09", "tasks": [T(1, "done", completed="2026-11-03T00:00:00Z"), T(2, due="2026-11-10"), T(3, assignee="u2")]}


def test_health_and_ready(client):
    assert client.get("/health").json() == {"status": "ok"}
    assert client.get("/ready").json() == {"status": "ready"}


def test_ready_fails_without_token(client, monkeypatch):
    monkeypatch.delenv("ANALYTICS_SERVICE_TOKEN")
    assert client.get("/ready").status_code == 503


def test_project_health_success(client):
    r = client.post("/v1/analytics/project-health", json=BODY, headers=H)
    assert r.status_code == 200
    p = r.json()["projects"][0]
    assert p["total"] == 3 and p["done"] == 1 and p["overdue"] == 1 and 0 <= p["health_score"] <= 100
    assert r.json()["overdue_tasks"][0]["task_id"] == "t2"


def test_workload_cycle_delivery(client):
    w = client.post("/v1/analytics/workload", json=BODY, headers=H).json()["assignees"]
    assert {a["assignee_id"] for a in w} == {"u1", "u2"}
    assert client.post("/v1/analytics/cycle-time", json=BODY, headers=H).json()["completed_tasks"] == 1
    assert client.post("/v1/analytics/delivery", json=BODY, headers=H).json()["weeks"][0]["completed"] == 1


@pytest.mark.parametrize("headers", [{}, {"X-Service-Token": "wrong"}, {"X-Service-Token": ""}])
def test_rejects_missing_or_wrong_token(client, headers):
    r = client.post("/v1/analytics/project-health", json=BODY, headers=headers)
    assert r.status_code == 401 and r.json()["error"]["code"] == "UNAUTHENTICATED"


def test_invalid_payloads_return_safe_422(client):
    bad = {"tasks": [{**T(1, "done"), "surprise": 1}, T(2, "weird"), T(3, "done", created="2026-11-05T00:00:00Z", completed="2026-11-01T00:00:00Z")]}
    r = client.post("/v1/analytics/project-health", json=bad, headers=H)
    assert r.status_code == 422 and r.json()["error"]["code"] == "VALIDATION_ERROR"
    assert len(r.json()["error"]["details"]) >= 3
    assert "Traceback" not in r.text


def test_payload_size_limit(client):
    r = client.post("/v1/analytics/project-health", json={"tasks": [T(i) for i in range(10_001)]}, headers=H)
    assert r.status_code == 422


def test_unexpected_failure_is_hidden(client, monkeypatch):
    import service.main as m
    monkeypatch.setattr(m, "_aggregate", lambda req: (_ for _ in ()).throw(RuntimeError("secret internals")))
    r = client.post("/v1/analytics/project-health", json=BODY, headers=H)
    assert r.status_code == 500 and "secret" not in r.text and r.json()["error"]["code"] == "INTERNAL_ERROR"


def test_request_id_echoed(client):
    assert client.get("/health", headers={"x-request-id": "abc-123"}).headers["x-request-id"] == "abc-123"


def test_openapi_documents_endpoints_and_token_scheme(client):
    spec = client.get("/openapi.json").json()
    assert "/v1/analytics/project-health" in spec["paths"] and "/health" in spec["paths"]
    assert spec["components"]["securitySchemes"]["APIKeyHeader"]["name"] == "X-Service-Token"
    assert "422" in spec["paths"]["/v1/analytics/workload"]["post"]["responses"]
