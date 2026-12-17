"""AgentSphere model gateway + document pipeline (bounded responsibility of the Python service).

Providers: "mock" (deterministic, NOT a real model, clearly labelled) and "openai" (OpenAI-compatible HTTP, enabled only when
GATEWAY_OPENAI_BASE_URL is set; key from env, never in source). Primary -> fallback on retryable errors; usage measured per call.
"""
from __future__ import annotations

import json
import os
import re
import time

import httpx
from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, field_validator

router = APIRouter()
HEALTH: dict[str, dict] = {"mock": {"ok": True, "failures": 0}, "openai": {"ok": None, "failures": 0}}


class Msg(BaseModel):
    role: str = Field(pattern="^(system|user|assistant)$")
    content: str = Field(min_length=1, max_length=40000)


class ChatReq(BaseModel):
    messages: list[Msg] = Field(min_length=1, max_length=20)
    max_tokens: int = Field(default=200, ge=1, le=4000)
    provider: str = Field(default="auto", pattern="^(auto|mock|openai)$")


def _tokens(t: str) -> int:
    return max(1, (len(t) + 3) // 4)


def mock_chat(req: ChatReq) -> str:
    user = req.messages[-1].content
    if "__MOCK_PROVIDER_DOWN__" in user:
        raise RuntimeError("mock outage")
    docs = re.findall(r'<doc n="\d+"[^>]*>(.*?)</doc>', user, re.DOTALL)
    return json.dumps({"action": "final", "answer": docs[0].strip() if docs else "INSUFFICIENT_EVIDENCE"})


def openai_chat(req: ChatReq) -> str:
    base = os.environ.get("GATEWAY_OPENAI_BASE_URL")
    if not base:
        raise LookupError("openai provider not configured")
    key = os.environ.get("GATEWAY_OPENAI_API_KEY", "")
    last: Exception | None = None
    for attempt in range(3):  # bounded retry on network/429/5xx only
        try:
            r = httpx.post(f"{base.rstrip('/')}/chat/completions", timeout=15,
                           headers={"authorization": f"Bearer {key}"} if key else {},
                           json={"model": os.environ.get("GATEWAY_OPENAI_MODEL", "gpt-4o-mini"), "temperature": 0,
                                 "max_tokens": req.max_tokens, "messages": [m.model_dump() for m in req.messages]})
            if r.status_code < 400:
                return r.json()["choices"][0]["message"]["content"]
            if r.status_code != 429 and r.status_code < 500:
                raise ValueError(f"provider rejected request ({r.status_code})")
            last = RuntimeError(f"status {r.status_code}")
        except httpx.HTTPError as e:
            last = e
        time.sleep(0.2 * 2**attempt)
    raise RuntimeError(f"provider unavailable: {last}")


def route(req: ChatReq) -> tuple[str, str]:
    order = ["openai", "mock"] if req.provider == "auto" else [req.provider]
    for name in order:
        try:
            text = openai_chat(req) if name == "openai" else mock_chat(req)
            HEALTH[name].update(ok=True, failures=0)
            return name, text
        except LookupError:
            continue
        except ValueError as e:
            raise HTTPException(status_code=502, detail=str(e)) from e
        except Exception:  # noqa: BLE001 - retryable: try fallback
            HEALTH[name].update(ok=False, failures=HEALTH[name]["failures"] + 1)
    raise HTTPException(status_code=503, detail="all providers unavailable")


@router.post("/v1/gateway/chat")
def chat(req: ChatReq):
    t0 = time.perf_counter()
    provider, text = route(req)
    prompt = "".join(m.content for m in req.messages)
    return {"provider": provider, "mock": provider == "mock", "text": text,
            "usage": {"tokens_in": _tokens(prompt), "tokens_out": _tokens(text)}, "latency_ms": int((time.perf_counter() - t0) * 1000)}


@router.post("/v1/gateway/stream")
def stream(req: ChatReq):
    provider, text = route(req)

    def gen():
        for i in range(0, len(text), 16):
            yield f"data: {json.dumps({'delta': text[i:i + 16]})}\n\n"
        yield f"data: {json.dumps({'done': True, 'provider': provider, 'tokens_out': _tokens(text)})}\n\n"
    return StreamingResponse(gen(), media_type="text/event-stream")


@router.get("/v1/gateway/health")
def provider_health():
    return {"providers": HEALTH, "openai_configured": bool(os.environ.get("GATEWAY_OPENAI_BASE_URL"))}


# ---------------- document pipeline ----------------
ALLOWED = {"text/plain": ("txt",), "text/markdown": ("md", "markdown"), "text/csv": ("csv",), "application/json": ("json",)}


class DocReq(BaseModel):
    text: str = Field(min_length=1, max_length=200_000)
    filename: str = Field(min_length=1, max_length=200, pattern=r"^[\w ().-]+$")
    mime_type: str
    chunk_size: int = Field(default=500, ge=100, le=4000)

    @field_validator("mime_type")
    @classmethod
    def _mime(cls, v: str) -> str:
        if v not in ALLOWED:
            raise ValueError("unsupported mime type")
        return v


def extract(req: DocReq) -> str:
    if req.filename.rsplit(".", 1)[-1].lower() not in ALLOWED[req.mime_type]:
        raise ValueError("file extension does not match mime type")
    if req.mime_type == "application/json":
        try:
            data = json.loads(req.text)
        except json.JSONDecodeError as e:
            raise ValueError("file is not valid JSON") from e
        return json.dumps(data, ensure_ascii=False, indent=1)
    if req.mime_type == "text/markdown":
        return re.sub(r"[#*_`>]+", " ", req.text)
    return req.text


def chunk(text: str, size: int) -> list[str]:
    clean = re.sub(r"\s+", " ", text).strip()
    out, cur = [], ""
    for s in re.split(r"(?<=[.!?])\s+", clean):
        if cur and len(cur) + len(s) + 1 > size:
            out.append(cur)
            cur = ""
        while len(s) > size:
            out.append(s[:size])
            s = s[size:]
        cur = f"{cur} {s}".strip()
    if cur:
        out.append(cur)
    return out


@router.post("/v1/pipeline/process")
def process(req: DocReq):
    try:
        text = extract(req)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    parts = chunk(text, req.chunk_size)
    if not parts:
        raise HTTPException(status_code=422, detail="no extractable text")
    return {"chunks": [{"content": c, "metadata": {"filename": req.filename, "chunk": i, "chars": len(c)}} for i, c in enumerate(parts)],
            "embedding_interface": "node provider.embed (mock hash embeddings unless a real provider is configured)"}
