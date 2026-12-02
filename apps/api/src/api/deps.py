"""
apps/api/src/api/deps.py
FastAPI dependency injection providers (Redis connection, PyTorch model, env settings).
"""

from __future__ import annotations

import logging
from functools import lru_cache
from typing import Any, Dict, Optional
from fastapi import HTTPException, Request, status

from analytics.baseline import load_or_create_baseline_model
from analytics.model import SeatChurnClassifier
from redis_bridge import create_redis_client_from_env, resolve_redis_config
from scraper.live_redis_daemon import load_env_local

logger = logging.getLogger("PrimeSeatAPI.Deps")


@lru_cache(maxsize=1)
def get_settings() -> Dict[str, str]:
    """Loads local environment variables once per process."""
    import os

    env = load_env_local()
    rest_url, rest_token, native_url = resolve_redis_config(env_vars=env)
    return {
        "redis_url": rest_url or native_url,
        "rest_url": rest_url,
        "rest_token": rest_token,
        "native_redis_url": native_url,
        "ntfy_topic": os.getenv("NTFY_TOPIC") or env.get("NTFY_TOPIC") or "prime-seat-tysons-vishnu",
        "cors_origins": os.getenv("CORS_ORIGINS") or "http://localhost:3000,http://127.0.0.1:3000",
        "api_key": (os.getenv("FASTAPI_API_KEY") or env.get("FASTAPI_API_KEY") or "").strip(),
    }


def create_redis_client() -> Optional[Any]:
    """Creates a Redis client (preferring Upstash HTTPS REST port 443, then native Redis)."""
    settings = get_settings()
    try:
        client, transport = create_redis_client_from_env(
            redis_url=settings["native_redis_url"],
            rest_url=settings["rest_url"],
            rest_token=settings["rest_token"],
        )
        if client is not None:
            logger.info("FastAPI Redis connected via %s", transport)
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
