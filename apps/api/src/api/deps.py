"""
apps/api/src/api/deps.py
FastAPI dependency injection providers (Redis connection, PyTorch model, env settings).
"""

from __future__ import annotations

import logging
from functools import lru_cache
from typing import Any, Dict, Optional
from fastapi import HTTPException, Request, status

try:
    import redis as redis_lib
except ImportError:
    redis_lib = None  # type: ignore

from analytics.baseline import load_or_create_baseline_model
from analytics.model import SeatChurnClassifier
from scraper.live_redis_daemon import load_env_local

logger = logging.getLogger("PrimeSeatAPI.Deps")


@lru_cache(maxsize=1)
def get_settings() -> Dict[str, str]:
    """Loads local environment variables once per process."""
    import os

    env = load_env_local()
    return {
        "redis_url": (
            os.getenv("REDIS_URL")
            or env.get("REDIS_URL")
            or os.getenv("UPSTASH_REDIS_REST_URL")
            or env.get("UPSTASH_REDIS_REST_URL")
            or ""
        ).rstrip("/"),
        "ntfy_topic": os.getenv("NTFY_TOPIC") or env.get("NTFY_TOPIC") or "prime-seat-tysons-vishnu",
        "cors_origins": os.getenv("CORS_ORIGINS") or "http://localhost:3000,http://127.0.0.1:3000",
    }


def create_redis_client() -> Optional[Any]:
    """Creates a Redis client if REDIS_URL is configured."""
    settings = get_settings()
    redis_url = settings["redis_url"]
    if not redis_url or not (redis_url.startswith("redis://") or redis_url.startswith("rediss://")):
        return None
    if redis_lib is None:
        return None
    try:
        client = redis_lib.from_url(redis_url, socket_timeout=5.0)
        client.ping()
        return client
    except Exception as exc:
        logger.warning("Redis connection failed during startup: %s", exc)
        return None


def get_optional_redis(request: Request) -> Optional[Any]:
    """Returns app-scoped Redis client or None if not configured (tests override this)."""
    return getattr(request.app.state, "redis", None)


def get_redis(request: Request) -> Any:
    """FastAPI dependency requiring an active Redis client (503 if unavailable)."""
    client = getattr(request.app.state, "redis", None)
    if client is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Redis backend is not connected.",
        )
    return client


def get_churn_model(request: Request) -> SeatChurnClassifier:
    """FastAPI dependency providing the lifespan-loaded PyTorch SeatChurnClassifier."""
    model = getattr(request.app.state, "churn_model", None)
    if model is None:
        model = load_or_create_baseline_model(save_if_missing=True)
        request.app.state.churn_model = model
    return model
