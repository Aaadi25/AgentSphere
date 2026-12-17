from __future__ import annotations

import csv
from collections.abc import Iterator
from datetime import UTC, date, datetime
from pathlib import Path

from .models import RowError, RowValidationError, TaskRecord

REQUIRED = ("task_id", "project_id", "status", "created_at")
OPTIONAL = ("assignee_id", "completed_at", "due_date")


def parse_dt(value: str) -> datetime:
    dt = datetime.fromisoformat(value.strip())  # Python 3.11+ accepts a trailing Z
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def parse_row(row: dict[str, str]) -> TaskRecord:
    for col in REQUIRED:
        if not (row.get(col) or "").strip():
            raise RowValidationError(f"missing {col}")
    try:
        completed = (row.get("completed_at") or "").strip()
        due = (row.get("due_date") or "").strip()
        return TaskRecord(
            task_id=row["task_id"].strip(),
            project_id=row["project_id"].strip(),
            assignee_id=(row.get("assignee_id") or "").strip() or None,
            status=row["status"].strip().lower(),
            created_at=parse_dt(row["created_at"]),
            completed_at=parse_dt(completed) if completed else None,
            due_date=date.fromisoformat(due) if due else None,
        )
    except ValueError as exc:
        if isinstance(exc, RowValidationError):
            raise
        raise RowValidationError("invalid date value") from exc


class CsvReader:
    """Iterate validated records one at a time. Bad rows are skipped, counted, and sampled (bounded)."""

    def __init__(self, path: str | Path, max_error_samples: int = 100) -> None:
        self.path = path
        self.max_error_samples = max_error_samples
        self.bad_rows = 0
        self.errors: list[RowError] = []

    def __iter__(self) -> Iterator[TaskRecord]:
        with open(self.path, newline="", encoding="utf-8-sig") as fh:
            reader = csv.DictReader(fh)
            missing = [c for c in REQUIRED if c not in (reader.fieldnames or [])]
            if missing:
                raise ValueError(f"CSV is missing required columns: {', '.join(missing)}")
            for line, row in enumerate(reader, start=2):
                try:
                    yield parse_row(row)
                except RowValidationError as exc:
                    self.bad_rows += 1
                    if len(self.errors) < self.max_error_samples:
                        self.errors.append(RowError(line, str(exc)))


def stream_csv(path: str | Path) -> CsvReader:
    return CsvReader(path)
