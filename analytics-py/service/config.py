import os


def service_token() -> str:
    tok = os.environ.get("ANALYTICS_SERVICE_TOKEN", "")
    if len(tok) < 16:
        raise RuntimeError("ANALYTICS_SERVICE_TOKEN must be set (>=16 chars)")
    return tok
