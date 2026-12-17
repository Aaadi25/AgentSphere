import json

import pytest
from fastapi.testclient import TestClient

from analytics_core import knowledge as k

TOKEN = "test-token-0123456789abcdef"


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("ANALYTICS_SERVICE_TOKEN", TOKEN)
    from service.main import app
    return TestClient(app, raise_server_exceptions=False)


def test_triage_suggests_with_evidence_and_flags_generated(client):
    r = client.post("/v1/ai/triage", json={"title": "Checkout crash on mobile", "description": "Payment page timeout"}, headers={"X-Service-Token": TOKEN})
    assert r.status_code == 200
    d = r.json()
    assert d["priority"] == "high" and "bug" in d["labels"] and d["generated"] is True and d["evidence"]


def test_triage_low_confidence_when_no_signal(client):
    d = client.post("/v1/ai/triage", json={"title": "Lunch", "description": ""}, headers={"X-Service-Token": TOKEN}).json()
    assert d["confidence"] <= 0.3 and d["evidence"] == []


def test_triage_requires_token_and_validates(client):
    assert client.post("/v1/ai/triage", json={"title": "x"}).status_code == 401
    assert client.post("/v1/ai/triage", json={"title": ""}, headers={"X-Service-Token": TOKEN}).status_code == 422


def _write(p, rows):
    p.write_text("\n".join(r if isinstance(r, str) else json.dumps(r) for r in rows))


def rec(i, text, org="o1"):
    return {"org_id": org, "source_type": "task", "source_id": f"t{i}", "text": text}


def test_pipeline_handles_malformed_empty_duplicates_and_redacts(tmp_path):
    src = tmp_path / "in.jsonl"
    _write(src, [rec(1, "Fix login. Contact bob@example.com"), "{not json", rec(2, "   "), rec(1, "Fix login. Contact bob@example.com"), {"org_id": "o1"}])
    rep = k.run(src, tmp_path / "out.jsonl", tmp_path / "ck")
    assert (rep.read, rep.rejected, rep.empty, rep.duplicates, rep.chunks) == (3, 2, 1, 1, 1)
    row = json.loads((tmp_path / "out.jsonl").read_text().splitlines()[0])
    assert "[email]" in row["content"] and "bob@" not in row["content"] and len(row["embedding"]) == k.DIM
    assert json.loads((tmp_path / "out.rejects.json").read_text())[0]["line"] == 2


def test_pipeline_is_resumable_and_idempotent(tmp_path):
    src = tmp_path / "in.jsonl"
    _write(src, [rec(i, f"Task number {i} about budget") for i in range(10)])
    out, ck = tmp_path / "out.jsonl", tmp_path / "ck"
    calls = {"n": 0}

    def boom(text):
        calls["n"] += 1
        if calls["n"] == 7:
            raise RuntimeError("provider throttled")
        return k.hash_embed(text)

    with pytest.raises(RuntimeError):
        k.run(src, out, ck, batch_size=3, embed=boom)  # crashes inside the 3rd batch: 2 batches persisted
    assert ck.read_text() == "2"
    rep = k.run(src, out, ck, batch_size=3)
    assert rep.skipped_batches == 2
    lines = out.read_text().splitlines()
    assert len(lines) == 10 and len({json.loads(x)["id"] for x in lines}) == 10  # no duplicates after resume
    k.run(src, out, ck, batch_size=3)  # a third run changes nothing
    assert len(out.read_text().splitlines()) == 10


def test_chunk_respects_limit():
    assert all(len(c) <= 100 for c in k.chunk("A sentence here. " * 50, 100)) and k.chunk("   ") == []


def test_rank_orders_by_similarity_and_validates(client):
    h = {"X-Service-Token": TOKEN}
    body = {"query": "quarterly budget review", "passages": [{"id": "a", "text": "Lunch menu for Friday"}, {"id": "b", "text": "Quarterly budget review with finance"}]}
    r = client.post("/v1/ai/rank", json=body, headers=h)
    assert r.status_code == 200 and [x["id"] for x in r.json()["ranked"]] == ["b", "a"] and r.json()["generated"] is False
    assert client.post("/v1/ai/rank", json=body).status_code == 401
    assert client.post("/v1/ai/rank", json={"query": "x", "passages": []}, headers=h).status_code == 422
    assert client.post("/v1/ai/rank", json={"query": "x", "passages": [{"id": str(i), "text": "t"} for i in range(51)]}, headers=h).status_code == 422
