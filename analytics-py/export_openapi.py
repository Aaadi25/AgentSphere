"""Writes the FastAPI OpenAPI document: python export_openapi.py > ../docs/openapi-analytics.json"""
import json
import os

os.environ.setdefault("ANALYTICS_SERVICE_TOKEN", "export-only-token-0123456789")
from service.main import app

print(json.dumps(app.openapi(), indent=2))
