#!/usr/bin/env python3
"""Generates docs/ER_DIAGRAM.md (Mermaid erDiagram) by introspecting a migrated database.
Usage: DATABASE_URL=postgres://... python3 infra/gen_er.py   (needs `psql` on PATH)"""
import os, subprocess, sys
url = os.environ["DATABASE_URL"]
def q(sql): return [r.split("|") for r in subprocess.check_output(["psql", url, "-X", "-tA", "-F", "|", "-c", sql], text=True).splitlines() if r]
cols = q("select table_name,column_name,udt_name,is_nullable from information_schema.columns where table_schema='public' and table_name<>'schema_migrations' order by table_name,ordinal_position")
pks = {(t, c) for t, c in q("select tc.table_name,kcu.column_name from information_schema.table_constraints tc join information_schema.key_column_usage kcu using(constraint_name,table_schema) where tc.constraint_type='PRIMARY KEY' and tc.table_schema='public'")}
fks = q("select conrelid::regclass::text, confrelid::regclass::text, conname from pg_constraint where contype='f' and connamespace='public'::regnamespace order by 1,2")
out = ["# ER diagram (generated from the live schema)", "", "Regenerate: `DATABASE_URL=... python3 infra/gen_er.py`. Every tenant table carries `org_id`; most foreign keys are composite `(org_id, id)` so a row can never reference another tenant's row.", "", "```mermaid", "erDiagram"]
cur = None
for t, c, ty, nul in cols:
    if t != cur:
        if cur: out.append("  }")
        out.append(f"  {t} {{"); cur = t
    out.append(f"    {ty.replace(' ', '_')} {c}{' PK' if (t, c) in pks else ''}")
out.append("  }")
seen = set()
for a, b, _ in fks:
    if (a, b) in seen or a == b: continue
    seen.add((a, b)); out.append(f"  {b} ||--o{{ {a} : has")
out += ["```", ""]
open("docs/ER_DIAGRAM.md", "w").write("\n".join(out)); print("wrote docs/ER_DIAGRAM.md", len(cols), "columns,", len(seen), "relations")
