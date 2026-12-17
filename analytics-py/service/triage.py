"""Transparent rule-based classifier (a deterministic stand-in for a model): suggests priority + labels with evidence."""
from __future__ import annotations

import re

RULES = [
    ("urgent", "incident", r"\b(outage|down|data loss|breach|security incident|production is)\b"),
    ("high", "bug", r"\b(bug|crash|error|fails?|timeout|timed out|broken|regression)\b"),
    ("high", "deadline", r"\b(deadline|due (today|tomorrow)|blocker|blocking|asap)\b"),
    ("medium", "feature", r"\b(feature|add|implement|support|improve)\b"),
    ("low", "chore", r"\b(typo|rename|cleanup|clean up|docs?|documentation|refactor)\b"),
]
ORDER = ["low", "medium", "high", "urgent"]


def triage(title: str, description: str) -> dict:
    text = f"{title}. {description}".lower()
    hits = [(p, label, m.group(0)) for p, label, rx in RULES if (m := re.search(rx, text))]
    if not hits:
        return {"priority": "medium", "labels": [], "confidence": 0.2, "evidence": []}
    priority = max((h[0] for h in hits), key=ORDER.index)
    return {"priority": priority, "labels": sorted({h[1] for h in hits}), "confidence": round(min(0.9, 0.45 + 0.15 * len(hits)), 2), "evidence": [f'matched "{h[2]}"' for h in hits]}
