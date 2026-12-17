from __future__ import annotations

import argparse
import sys
from datetime import date
from pathlib import Path

from .aggregate import Aggregator
from .io import CsvReader
from .reports import write_csv, write_json


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="app-report", description="Stream a task export CSV into JSON/CSV reports")
    p.add_argument("input")
    p.add_argument("--out", default="report_out", help="output directory")
    p.add_argument("--as-of", help="YYYY-MM-DD used for overdue checks (default: today UTC)")
    a = p.parse_args(argv)
    try:
        as_of = date.fromisoformat(a.as_of) if a.as_of else None
        reader = CsvReader(a.input)
        agg = Aggregator(as_of).consume(reader)
    except (OSError, ValueError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    rep = agg.report()
    rep["skipped_rows"] = reader.bad_rows
    rep["skipped_row_samples"] = [{"line": e.line, "reason": e.reason} for e in reader.errors]
    write_json(rep, out / "report.json")
    write_csv(rep["projects"], out / "projects.csv")
    write_csv(rep["workload"], out / "workload.csv")
    write_csv(rep["overdue_tasks"], out / "overdue.csv")
    print(f"processed {agg.rows} rows, skipped {reader.bad_rows}; wrote {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
