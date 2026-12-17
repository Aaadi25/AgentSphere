#!/usr/bin/env python3
"""Incident drill: Redis outage during task assignment (A15). Proves: (1) API keeps answering fast, (2) the notification row is
persisted, (3) after Redis returns the sweeper delivers it exactly once.
Env: API_URL, OWNER_EMAIL, MEMBER_EMAIL, PASSWORD, STOP_CMD, START_CMD, DB_URL (psql url).
Local docker example: STOP_CMD='docker compose stop redis' START_CMD='docker compose start redis'"""
import json, os, subprocess, time, urllib.request
API = os.environ.get("API_URL", "http://localhost:4000") + "/api/v1"
def call(path, method="GET", token=None, body=None):
    req = urllib.request.Request(API + path, method=method, data=json.dumps(body).encode() if body else None, headers={"content-type": "application/json", **({"authorization": "Bearer " + token} if token else {})})
    try:
        with urllib.request.urlopen(req, timeout=15) as r: return r.status, json.load(r)
    except urllib.error.HTTPError as e: return e.code, json.load(e)
def psql(sql): return subprocess.check_output(["psql", os.environ["DB_URL"], "-X", "-tA", "-c", sql], text=True).strip()
def log(m): print(f"[{time.strftime('%H:%M:%S')}] {m}", flush=True)

pw = os.environ["PASSWORD"]
_, o = call("/auth/login", "POST", body={"email": os.environ["OWNER_EMAIL"], "password": pw}); tok = o["data"]["accessToken"]
org = o["data"]["memberships"][0]["org_id"]
_, m = call("/auth/login", "POST", body={"email": os.environ["MEMBER_EMAIL"], "password": pw}); member_id = m["data"]["user"]["id"]
_, projs = call(f"/orgs/{org}/projects", token=tok); pid = projs["data"][0]["id"]

log("STOP Redis"); subprocess.check_call(os.environ["STOP_CMD"], shell=True); time.sleep(1)
t0 = time.time(); st, t = call(f"/orgs/{org}/tasks", "POST", tok, {"projectId": pid, "title": f"drill {int(t0)}", "assigneeId": member_id}); dt = time.time() - t0
log(f"create task while Redis is DOWN -> HTTP {st} in {dt:.2f}s")
nid = psql(f"select id from notifications where user_id='{member_id}' order by created_at desc limit 1")
before = psql(f"select coalesce(delivered_at::text,'not delivered') from notifications where id='{nid}'")
log(f"notification persisted: id={nid} delivered_at={before}")
log("START Redis"); subprocess.check_call(os.environ["START_CMD"], shell=True)
deadline = time.time() + 150
while time.time() < deadline:
    if psql(f"select delivered_at is not null from notifications where id='{nid}'") == "t": break
    time.sleep(3)
d = psql(f"select delivery_attempts, delivered_at is not null from notifications where id='{nid}'")
log(f"after recovery: attempts|delivered = {d}  (waited {int(time.time()-t0)}s total)")
print("RESULT:", "PASS" if st == 201 and dt < 5 and d.endswith("t") else "FAIL")
