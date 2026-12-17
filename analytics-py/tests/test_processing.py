from datetime import UTC, date, datetime

import pytest

from analytics_core import Aggregator, CsvReader, TaskRecord
from analytics_core.aggregate import TOP_OVERDUE
from analytics_core.cli import main
from analytics_core.models import RowValidationError

D = lambda s: datetime.fromisoformat(s).replace(tzinfo=UTC)


def rec(i, status="todo", project="p1", assignee="u1", created="2026-11-01T00:00:00", completed=None, due=None):
    return TaskRecord(str(i), project, assignee, status, D(created), D(completed) if completed else None,
                      date.fromisoformat(due) if due else None)


def test_metrics_success_path(tmp_path):
    from pathlib import Path
    sample = Path(__file__).parent.parent / "sample_data" / "tasks_sample.csv"
    reader = CsvReader(sample)
    agg = Aggregator(date(2026, 12, 9)).consume(reader)
    assert agg.rows == 6 and reader.bad_rows == 3
    p = {x["project_id"]: x for x in agg.projects()}
    assert p["p1"]["total"] == 3 and p["p1"]["done"] == 1 and p["p1"]["overdue"] == 1
    assert p["p1"]["avg_cycle_hours"] == 48.0
    assert [o["task_id"] for o in agg.overdue_tasks()] == ["t2", "t5"]  # most overdue first
    assert agg.cycle_time()["completed_tasks"] == 2


def test_invalid_rows_are_skipped_with_reasons(tmp_path):
    reader = CsvReader("sample_data/tasks_sample.csv")
    list(reader)
    reasons = {e.reason for e in reader.errors}
    assert any("completed_at must be set" in r for r in reasons)
    assert any("unknown status" in r for r in reasons)
    assert any("invalid date" in r for r in reasons)
    assert [e.line for e in reader.errors] == [8, 9, 10]


def test_missing_required_column_is_a_clear_error(tmp_path):
    f = tmp_path / "x.csv"
    f.write_text("task_id,status\n1,todo\n")
    with pytest.raises(ValueError, match="missing required columns"):
        list(CsvReader(f))


def test_record_rules():
    with pytest.raises(RowValidationError):
        rec(1, status="done")  # done without completed_at
    with pytest.raises(RowValidationError):
        rec(2, status="done", created="2026-11-05T00:00:00", completed="2026-11-01T00:00:00")


def test_overdue_boundaries():
    agg = Aggregator(date(2026, 12, 9))
    agg.add(rec(1, due="2026-12-09"))  # due today is not overdue
    agg.add(rec(2, due="2026-12-08"))  # yesterday is
    agg.add(rec(3, status="done", completed="2026-11-02T00:00:00", due="2026-11-01"))  # finished late: not "overdue"
    assert agg.projects()[0]["overdue"] == 1


def test_memory_is_bounded_by_design():
    agg = Aggregator(date(2026, 12, 9))
    for i in range(5000):
        agg.add(rec(i, due="2026-01-01", assignee="u1"))
    assert len(agg.overdue_tasks()) == TOP_OVERDUE  # bounded list, not 5000
    assert len(agg.by_assignee) == 1


def test_cli_success_and_failure(tmp_path, capsys):
    assert main(["sample_data/tasks_sample.csv", "--out", str(tmp_path), "--as-of", "2026-12-09"]) == 0
    assert (tmp_path / "report.json").exists() and (tmp_path / "projects.csv").read_text().startswith("project_id")
    assert main([str(tmp_path / "nope.csv")]) == 2  # missing file: clean exit code, no traceback
    assert "error:" in capsys.readouterr().err
    assert main(["sample_data/tasks_sample.csv", "--as-of", "garbage"]) == 2
