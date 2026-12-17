from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

Status = Literal["todo", "in_progress", "in_review", "blocked", "done", "cancelled"]
MAX_TASKS = 10_000


class TaskIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    task_id: str = Field(min_length=1, max_length=64)
    project_id: str = Field(min_length=1, max_length=64)
    assignee_id: str | None = Field(default=None, max_length=64)
    status: Status
    created_at: datetime
    completed_at: datetime | None = None
    due_date: date | None = None

    @model_validator(mode="after")
    def _consistent(self) -> TaskIn:
        if (self.status == "done") != (self.completed_at is not None):
            raise ValueError("completed_at must be set exactly when status is done")
        if self.completed_at and self.completed_at < self.created_at:
            raise ValueError("completed_at is before created_at")
        return self


class AnalyticsRequest(BaseModel):
    """The caller (Express API) sends ONE organization's tasks. This service stores nothing."""

    model_config = ConfigDict(extra="forbid")
    as_of: date | None = None
    tasks: list[TaskIn] = Field(max_length=MAX_TASKS)


class ErrorBody(BaseModel):
    error: dict


class TriageRequest(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    description: str = Field(default="", max_length=20000)


class TriageResponse(BaseModel):
    priority: str
    labels: list[str]
    confidence: float = Field(ge=0, le=1)
    evidence: list[str]
    generated: bool = True  # always true: a suggestion, never a verified fact
    model: str = "keyword-rules-v1"


class Passage(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    text: str = Field(min_length=1, max_length=2000)


class RankRequest(BaseModel):
    query: str = Field(min_length=1, max_length=500)
    passages: list[Passage] = Field(min_length=1, max_length=50)


class RankedPassage(BaseModel):
    id: str
    score: float


class RankResponse(BaseModel):
    ranked: list[RankedPassage]
    generated: bool = False  # deterministic similarity scores, not model-written text
