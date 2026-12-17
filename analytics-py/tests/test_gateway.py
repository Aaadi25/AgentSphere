import json

import pytest
from fastapi.testclient import TestClient

TOKEN = "test-token-0123456789abcdef"
H = {"X-Service-Token": TOKEN}


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("ANALYTICS_SERVICE_TOKEN", TOKEN)
    monkeypatch.delenv("GATEWAY_OPENAI_BASE_URL", raising=False)
    from service.main import app
    return TestClient(app)


def msgs(user):
    return {"messages": [{"role": "system", "content": "s"}, {"role": "user", "content": user}]}


def test_chat_mock_measures_usage(client):
    r = client.post("/v1/gateway/chat", json=msgs('<doc n="1">Office hours 9-5</doc>'), headers=H)
    assert r.status_code == 200
    b = r.json()
    assert b["provider"] == "mock" and b["mock"] is True
    assert json.loads(b["text"])["answer"] == "Office hours 9-5"
    assert b["usage"]["tokens_in"] > 0


def test_requires_token_and_validates(client):
    assert client.post("/v1/gateway/chat", json=msgs("x")).status_code == 401
    assert client.post("/v1/gateway/chat", json={"messages": []}, headers=H).status_code == 422


def test_fallback_when_primary_down(client, monkeypatch):
    monkeypatch.setenv("GATEWAY_OPENAI_BASE_URL", "http://127.0.0.1:9")  # nothing listens: retryable failure
    monkeypatch.setattr("service.gateway.time.sleep", lambda s: None)
    r = client.post("/v1/gateway/chat", json=msgs("hi"), headers=H)
    assert r.status_code == 200 and r.json()["provider"] == "mock"
    h = client.get("/v1/gateway/health", headers=H).json()
    assert h["providers"]["openai"]["ok"] is False


def test_outage_of_all_providers_is_503(client):
    r = client.post("/v1/gateway/chat", json=msgs("__MOCK_PROVIDER_DOWN__"), headers=H)
    assert r.status_code == 503


def test_stream_sse(client):
    r = client.post("/v1/gateway/stream", json=msgs('<doc n="1">abc</doc>'), headers=H)
    assert r.headers["content-type"].startswith("text/event-stream")
    assert '"done": true' in r.text


def test_pipeline_chunks_and_rejects(client):
    text = "Sentence one. " * 100
    r = client.post("/v1/pipeline/process", json={"text": text, "filename": "a.txt", "mime_type": "text/plain"}, headers=H)
    assert r.status_code == 200
    chunks = r.json()["chunks"]
    assert len(chunks) > 1 and all(len(c["content"]) <= 500 for c in chunks)
    again = client.post("/v1/pipeline/process", json={"text": text, "filename": "a.txt", "mime_type": "text/plain"}, headers=H)
    assert again.json() == r.json()  # repeatable re-indexing
    assert client.post("/v1/pipeline/process", json={"text": "{x", "filename": "a.json", "mime_type": "application/json"}, headers=H).status_code == 422
    assert client.post("/v1/pipeline/process", json={"text": "x", "filename": "a.exe", "mime_type": "text/plain"}, headers=H).status_code == 422
    assert client.post("/v1/pipeline/process", json={"text": "x", "filename": "a.pdf", "mime_type": "application/pdf"}, headers=H).status_code == 422
