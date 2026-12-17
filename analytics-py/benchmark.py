"""Correctness + memory benchmark. Usage: python benchmark.py [rows]  (default 1_000_000)"""
import csv
import os
import random
import resource
import sys
import tempfile
import time
from datetime import UTC, date, datetime, timedelta

from analytics_core import Aggregator, CsvReader

N = int(sys.argv[1]) if len(sys.argv) > 1 else 1_000_000
random.seed(7)
base = datetime(2026, 1, 1, tzinfo=UTC)
_fd, path = tempfile.mkstemp(suffix=".csv")
os.close(_fd)
expected_done = expected_overdue = 0
as_of = date(2026, 12, 9)
with open(path, "w", newline="") as fh:
    w = csv.writer(fh)
    w.writerow(["task_id", "project_id", "assignee_id", "status", "created_at", "completed_at", "due_date"])
    for i in range(N):
        created = base + timedelta(hours=random.randint(0, 8000))
        status = random.choice(["todo", "in_progress", "done", "done", "blocked", "cancelled"])
        completed = (created + timedelta(hours=random.randint(1, 900))).isoformat() if status == "done" else ""
        due = (created.date() + timedelta(days=random.randint(1, 60))) if random.random() < 0.8 else None
        if status == "done": expected_done += 1
        if status in ("todo", "in_progress", "blocked") and due and due < as_of: expected_overdue += 1
        w.writerow([i, f"p{i % 50}", f"u{i % 200}", status, created.isoformat(), completed, due or ""])
rss_after_write = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024
t = time.perf_counter()
reader = CsvReader(path)
agg = Aggregator(as_of).consume(reader)
dt = time.perf_counter() - t
rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024
rep = agg.report()
got_done = sum(p["done"] for p in rep["projects"]); got_overdue = sum(p["overdue"] for p in rep["projects"])
size_mb = os.path.getsize(path) / 1e6
print(f"rows={N:,} file={size_mb:.0f}MB  time={dt:.1f}s ({N/dt:,.0f} rows/s)")
print(f"peak RSS={rss:.0f}MB  (generator process baseline before processing: {rss_after_write:.0f}MB)")
print(f"correctness: done {got_done}=={expected_done} overdue {got_overdue}=={expected_overdue} skipped={reader.bad_rows}")
assert got_done == expected_done and got_overdue == expected_overdue and reader.bad_rows == 0
