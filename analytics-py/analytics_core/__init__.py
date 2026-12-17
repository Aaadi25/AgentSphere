"""Streaming analytics over task exports. Memory use is O(projects + assignees), not O(rows)."""
from .aggregate import Aggregator
from .io import CsvReader, stream_csv
from .models import RowError, TaskRecord

__all__ = ["Aggregator", "CsvReader", "RowError", "TaskRecord", "stream_csv"]
