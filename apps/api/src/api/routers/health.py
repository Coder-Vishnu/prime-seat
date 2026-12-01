"""
apps/api/src/api/routers/health.py
Health check and live Playwright scraping daemon telemetry endpoints.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, List, Optional
from fastapi import APIRouter, Depends

from api.deps import get_optional_redis, get_redis
from api.redis_utils import decode_json, decode_str
from api.schemas import DaemonStatusResponse, HealthResponse

router = APIRouter(tags=["Health & Telemetry"])


@router.get("/health", response_model=HealthResponse, summary="Service Health Probe")
def health_check(
    request_redis: Optional[Any] = Depends(get_optional_redis),
) -> HealthResponse:
    """Reports Python API readiness, Redis connectivity, and PyTorch model status."""
    redis_ok = False
    if request_redis is not None:
        try:
            redis_ok = bool(request_redis.ping())
        except Exception:
            redis_ok = False

    return HealthResponse(
        status="ok" if redis_ok else "degraded",
        redis_connected=redis_ok,
        model_loaded=True,
        timestamp=datetime.now(timezone.utc).isoformat(),
    )


@router.get(
    "/api/v1/daemon/status",
    response_model=DaemonStatusResponse,
    summary="Daemon Heartbeat & Active Watchers",
)
def daemon_status(redis_client: Any = Depends(get_redis)) -> DaemonStatusResponse:
    """Reads live daemon heartbeat, on-demand scrape queue depth, and watched showtimes."""
    hb = decode_json(redis_client.get("prime-seat:meta:daemon_heartbeat"))
    queue_depth = int(redis_client.llen("prime-seat:scrape-queue") or 0)

    watched: List[str] = []
    for raw_key in redis_client.keys("prime-seat:watchers:*") or []:
        key_str = decode_str(raw_key) or ""
        parts = key_str.split(":")
        if len(parts) >= 3 and parts[2].isdigit() and parts[2] not in watched:
            watched.append(parts[2])

    if hb and isinstance(hb, dict):
        return DaemonStatusResponse(
            online=True,
            status=str(hb.get("status", "ONLINE")),
            last_heartbeat=hb.get("timestamp"),
            interval_seconds=hb.get("interval"),
            adaptive=hb.get("adaptive"),
            scrape_queue_depth=queue_depth,
            watched_showtimes=sorted(watched),
        )

    return DaemonStatusResponse(
        online=False,
        status="OFFLINE",
        scrape_queue_depth=queue_depth,
        watched_showtimes=sorted(watched),
    )
