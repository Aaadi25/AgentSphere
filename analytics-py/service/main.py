from __future__ import annotations

import hmac
import logging
import time
import uuid
from datetime import UTC

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.security import APIKeyHeader

from analytics_core import Aggregator, TaskRecord
from analytics_core.knowledge import hash_embed

from .config import service_token
from .schemas import AnalyticsRequest, RankedPassage, RankRequest, RankResponse, TriageRequest, TriageResponse
from .triage import triage

log = logging.getLogger("analytics")
app = FastAPI(title="AgentSphere Gateway & Pipeline", version="1.0.0", docs_url="/docs", openapi_url="/openapi.json")
STARTED = time.time()
METRICS = {"requests": 0, "errors": 0}


service_key = APIKeyHeader(name="X-Service-Token", auto_error=False, description="Shared service-to-service token (ANALYTICS_SERVICE_TOKEN)")


def require_service_token(x_service_token: str | None = Depends(service_key)) -> None:
    # constant-time comparison; a missing/invalid token is always 401
    if not x_service_token or not hmac.compare_digest(x_service_token.encode(), service_token().encode()):
        raise HTTPException(status_code=401, detail="Invalid service credentials")


@app.middleware("http")
async def request_context(request: Request, call_next):
    rid = request.headers.get("x-request-id") or str(uuid.uuid4())
    METRICS["requests"] += 1
    try:
        response = await call_next(request)
    except Exception:  # never leak internals
        METRICS["errors"] += 1
        log.exception("unhandled error request_id=%s", rid)
        response = JSONResponse(status_code=500, content={"error": {"code": "INTERNAL_ERROR", "message": "Something went wrong", "requestId": rid}})
    response.headers["x-request-id"] = rid
    return response


@app.exception_handler(HTTPException)
async def http_exc(request: Request, exc: HTTPException):
    code = {401: "UNAUTHENTICATED", 404: "NOT_FOUND", 405: "METHOD_NOT_ALLOWED"}.get(exc.status_code, "ERROR")
    return JSONResponse(status_code=exc.status_code, content={"error": {"code": code, "message": exc.detail, "requestId": request.headers.get("x-request-id")}})


@app.exception_handler(RequestValidationError)
async def validation_exc(request: Request, exc: RequestValidationError):
    details = [{"path": ".".join(str(p) for p in e["loc"][1:]), "message": e["msg"]} for e in exc.errors()]  # no input echo
    return JSONResponse(status_code=422, content={"error": {"code": "VALIDATION_ERROR", "message": "Invalid request", "details": details, "requestId": request.headers.get("x-request-id")}})


@app.post("/v1/ai/triage", response_model=TriageResponse, dependencies=[Depends(require_service_token)])
def ai_triage(req: TriageRequest):
    """AI-assist: suggest priority/labels. Output is a suggestion with evidence and confidence, not a verified fact."""
    return triage(req.title, req.description)


@app.post("/v1/ai/rank", response_model=RankResponse, dependencies=[Depends(require_service_token)])
def ai_rank(req: RankRequest):
    """Retrieval rerank: the caller sends only passages it already authorised; scoring is pure and stateless (no tenant data stored)."""
    q = hash_embed(req.query)
    scored = [RankedPassage(id=p.id, score=round(sum(a * b for a, b in zip(q, hash_embed(p.text), strict=True)), 4)) for p in req.passages]
    return RankResponse(ranked=sorted(scored, key=lambda r: (-r.score, r.id)))


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/ready")
def ready():
    try:
        service_token()
    except RuntimeError:
        return JSONResponse(status_code=503, content={"status": "not_ready", "reason": "service token not configured"})
    return {"status": "ready"}


@app.get("/metrics")
def metrics():
    return {"uptime_seconds": round(time.time() - STARTED), **METRICS}


def _aggregate(req: AnalyticsRequest) -> Aggregator:
    agg = Aggregator(req.as_of)
    for t in req.tasks:
        agg.add(TaskRecord(t.task_id, t.project_id, t.assignee_id, t.status,
                           t.created_at if t.created_at.tzinfo else t.created_at.replace(tzinfo=UTC),
                           (t.completed_at if t.completed_at.tzinfo else t.completed_at.replace(tzinfo=UTC)) if t.completed_at else None,
                           t.due_date))
    return agg


@app.post("/v1/analytics/project-health", dependencies=[Depends(require_service_token)])
def project_health(req: AnalyticsRequest):
    a = _aggregate(req)
    return {"as_of": a.as_of.isoformat(), "projects": a.projects(), "overdue_tasks": a.overdue_tasks()}


@app.post("/v1/analytics/workload", dependencies=[Depends(require_service_token)])
def workload(req: AnalyticsRequest):
    a = _aggregate(req)
    return {"as_of": a.as_of.isoformat(), "assignees": a.workload()}


@app.post("/v1/analytics/cycle-time", dependencies=[Depends(require_service_token)])
def cycle_time(req: AnalyticsRequest):
    return _aggregate(req).cycle_time()


@app.post("/v1/analytics/delivery", dependencies=[Depends(require_service_token)])
def delivery(req: AnalyticsRequest):
    return {"weeks": _aggregate(req).delivery()}


from .gateway import router as gateway_router

app.include_router(gateway_router, dependencies=[Depends(require_service_token)])
