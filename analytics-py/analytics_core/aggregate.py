from __future__ import annotations

import heapq
from collections import defaultdict
from datetime import UTC, date, datetime

from .models import OPEN_STATUSES, TaskRecord

MAX_BUCKET_DAYS = 365  # cycle times are bucketed by whole days: memory is bounded regardless of row count
TOP_OVERDUE = 50


class _Stat:
    __slots__ = ("cancelled", "cycle_n", "cycle_sum_h", "done", "open", "overdue", "total")

    def __init__(self) -> None:
        self.total = self.done = self.cancelled = self.open = self.overdue = 0
        self.cycle_sum_h = 0.0
        self.cycle_n = 0


def _pct(hist: dict[int, int], n: int, q: float) -> float | None:
    if not n:
        return None
    target, seen = q * n, 0
    for day in sorted(hist):
        seen += hist[day]
        if seen >= target:
            return float(day)
    return float(max(hist))


class Aggregator:
    """Single-pass aggregation. State is O(projects + assignees + 366 + weeks), never O(rows)."""

    def __init__(self, as_of: date | None = None) -> None:
        self.as_of = as_of or datetime.now(UTC).date()
        self.by_project: dict[str, _Stat] = defaultdict(_Stat)
        self.by_assignee: dict[str, _Stat] = defaultdict(_Stat)
        self.cycle_hist: dict[int, int] = defaultdict(int)
        self.weekly_done: dict[str, int] = defaultdict(int)
        self._overdue_heap: list[tuple[date, str, str]] = []  # keeps the TOP_OVERDUE oldest due dates
        self.rows = 0

    def add(self, t: TaskRecord) -> None:
        self.rows += 1
        keys = [self.by_project[t.project_id], self.by_assignee[t.assignee_id or "unassigned"]]
        is_overdue = t.status in OPEN_STATUSES and t.due_date is not None and t.due_date < self.as_of
        for s in keys:
            s.total += 1
            if t.status == "done":
                s.done += 1
            elif t.status == "cancelled":
                s.cancelled += 1
            else:
                s.open += 1
            if is_overdue:
                s.overdue += 1
        if t.status == "done" and t.completed_at:
            hours = (t.completed_at - t.created_at).total_seconds() / 3600
            for s in keys:
                s.cycle_sum_h += hours
                s.cycle_n += 1
            self.cycle_hist[min(int(hours // 24), MAX_BUCKET_DAYS)] += 1
            iso = t.completed_at.isocalendar()
            self.weekly_done[f"{iso.year}-W{iso.week:02d}"] += 1
        if is_overdue and t.due_date:
            item = (-t.due_date.toordinal(), t.task_id, t.project_id)  # max-heap on "how overdue"
            if len(self._overdue_heap) < TOP_OVERDUE:
                heapq.heappush(self._overdue_heap, item)
            else:
                heapq.heappushpop(self._overdue_heap, item)

    def consume(self, records) -> Aggregator:
        for r in records:
            self.add(r)
        return self

    @staticmethod
    def _row(key_name: str, key: str, s: _Stat) -> dict:
        return {
            key_name: key,
            "total": s.total,
            "done": s.done,
            "open": s.open,
            "overdue": s.overdue,
            "completion_rate": round(s.done / s.total, 4) if s.total else 0.0,
            "avg_cycle_hours": round(s.cycle_sum_h / s.cycle_n, 2) if s.cycle_n else None,
            "overdue_rate": round(s.overdue / s.open, 4) if s.open else 0.0,
        }

    def projects(self) -> list[dict]:
        out = []
        for k, s in sorted(self.by_project.items()):
            r = self._row("project_id", k, s)
            # health 0-100: completion helps, overdue share of open work hurts
            r["health_score"] = round(max(0.0, 100 * (0.6 * r["completion_rate"] + 0.4 * (1 - r["overdue_rate"]))), 1)
            out.append(r)
        return out

    def workload(self) -> list[dict]:
        return [self._row("assignee_id", k, s) for k, s in sorted(self.by_assignee.items())]

    def cycle_time(self) -> dict:
        n = sum(self.cycle_hist.values())
        return {"completed_tasks": n, "p50_days": _pct(self.cycle_hist, n, 0.5), "p90_days": _pct(self.cycle_hist, n, 0.9),
                "note": "percentiles are bucketed to whole days; the last bucket is 365+"}

    def delivery(self) -> list[dict]:
        return [{"week": w, "completed": c} for w, c in sorted(self.weekly_done.items())]

    def overdue_tasks(self) -> list[dict]:
        rows = sorted(self._overdue_heap, key=lambda x: x[0], reverse=True)  # most overdue first
        return [{"task_id": tid, "project_id": pid, "due_date": date.fromordinal(-neg).isoformat(),
                 "days_overdue": (self.as_of - date.fromordinal(-neg)).days} for neg, tid, pid in rows]

    def report(self) -> dict:
        return {"as_of": self.as_of.isoformat(), "rows": self.rows, "projects": self.projects(), "workload": self.workload(),
                "cycle_time": self.cycle_time(), "delivery": self.delivery(), "overdue_tasks": self.overdue_tasks()}
