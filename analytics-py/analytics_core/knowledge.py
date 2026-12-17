"""Reproducible knowledge pipeline: task/comment export (JSONL) -> validated, normalised, de-duplicated, chunked, embedded chunks.

Properties (A05 AI extension): typed validation with reject file for malformed rows, empty-content skip, duplicate-event
dedupe by content hash, deterministic batch processing, and a checkpoint file so a crashed run resumes without redoing
(or duplicating) finished batches. The hashing embedder is a deterministic stand-in: swap `embed` for a real provider.
"""
from __future__ import annotations

import hashlib
import json
import math
import re
from collections.abc import Callable, Iterable, Iterator
from dataclasses import dataclass
from pathlib import Path

DIM = 128
_STOP = {"the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "is", "are", "was", "be", "with", "this", "that", "it", "as", "at", "by", "from"}
_EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")


def tokenize(text: str) -> list[str]:
    return [w for w in re.findall(r"[a-z0-9]{2,}", text.lower()) if w not in _STOP]


def hash_embed(text: str) -> list[float]:
    v = [0.0] * DIM
    for w in tokenize(text):
        v[int.from_bytes(hashlib.sha256(w.encode()).digest()[:4], "big") % DIM] += 1.0
    n = math.sqrt(sum(x * x for x in v)) or 1.0
    return [x / n for x in v]


def chunk(text: str, max_len: int = 500) -> list[str]:
    text = re.sub(r"\s+", " ", text).strip()
    if not text:
        return []
    out: list[str] = []
    cur = ""
    for sent in re.split(r"(?<=[.!?])\s+", text):
        if cur and len(cur) + 1 + len(sent) > max_len:
            out.append(cur)
            cur = ""
        while len(sent) > max_len:  # hard split a very long sentence
            out.append(sent[:max_len])
            sent = sent[max_len:]
        cur = f"{cur} {sent}".strip()
    if cur:
        out.append(cur)
    return out


@dataclass(frozen=True)
class Record:
    org_id: str
    source_type: str
    source_id: str
    text: str


@dataclass
class Report:
    read: int = 0
    rejected: int = 0
    empty: int = 0
    duplicates: int = 0
    chunks: int = 0
    skipped_batches: int = 0


def parse(lines: Iterable[str], rejects: list[tuple[int, str]]) -> Iterator[Record]:
    for n, line in enumerate(lines, 1):
        if not line.strip():
            continue
        try:
            o = json.loads(line)
            r = Record(str(o["org_id"]), str(o["source_type"]), str(o["source_id"]), str(o.get("text", "")))
            if r.source_type not in {"task", "comment"} or not r.org_id or not r.source_id:
                raise ValueError("bad source")
            yield r
        except (ValueError, KeyError, TypeError) as e:
            rejects.append((n, type(e).__name__))


def run(input_path: Path, out_path: Path, checkpoint: Path, batch_size: int = 50, embed: Callable[[str], list[float]] = hash_embed) -> Report:
    """Idempotent: re-running with the same checkpoint produces the same output file and never duplicates a batch."""
    rep = Report()
    done = int(checkpoint.read_text()) if checkpoint.exists() else 0  # number of batches already persisted
    rejects: list[tuple[int, str]] = []
    seen: set[str] = set()
    batch: list[dict] = []
    batch_no = 0
    out_path.parent.mkdir(parents=True, exist_ok=True)
    mode = "a" if done else "w"
    with open(input_path, encoding="utf-8") as fh, open(out_path, mode, encoding="utf-8") as out:
        def flush():
            nonlocal batch, batch_no
            if not batch:
                return
            batch_no += 1
            if batch_no <= done:
                rep.skipped_batches += 1
            else:
                out.writelines(json.dumps(row) + "\n" for row in batch)
                out.flush()
                checkpoint.write_text(str(batch_no))  # persisted AFTER the batch is written
            batch = []

        for rec in parse(fh, rejects):
            rep.read += 1
            text = _EMAIL.sub("[email]", rec.text)
            parts = chunk(text)
            if not parts:
                rep.empty += 1
                continue
            for i, part in enumerate(parts):
                key = hashlib.sha256(f"{rec.org_id}|{rec.source_type}|{rec.source_id}|{i}|{part}".encode()).hexdigest()
                if key in seen:
                    rep.duplicates += 1
                    continue
                seen.add(key)
                batch.append({"id": key, "org_id": rec.org_id, "source_type": rec.source_type, "source_id": rec.source_id, "chunk_index": i, "content": part, "embedding": embed(part) if batch_no >= done else []})
                rep.chunks += 1
                if len(batch) >= batch_size:
                    flush()
        flush()
    rep.rejected = len(rejects)
    if rejects:
        (out_path.with_suffix(".rejects.json")).write_text(json.dumps([{"line": n, "reason": r} for n, r in rejects]))
    return rep
