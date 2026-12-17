from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime

OPEN_STATUSES = frozenset({"todo", "in_progress", "in_review", "blocked"})
ALL_STATUSES = OPEN_STATUSES | {"done", "cancelled"}


class RowValidationError(ValueError):
    """A single input row is invalid. Carries a safe, human-readable reason."""


@dataclass(frozen=True, slots=True)
class TaskRecord:
    task_id: str
    project_id: str
    assignee_id: str | None
    status: str
    created_at: datetime
    completed_at: datetime | None = None
    due_date: date | None = None

    def __post_init__(self) -> None:
        if self.status not in ALL_STATUSES:
            raise RowValidationError(f"unknown status {self.status!r}")
        if (self.status == "done") != (self.completed_at is not None):
            raise RowValidationError("completed_at must be set exactly when status is done")
        if self.completed_at and self.completed_at < self.created_at:
            raise RowValidationError("completed_at is before created_at")


@dataclass(frozen=True, slots=True)
class RowError:
    line: int
    reason: str
