"""
apps/api/src/api/main.py
FastAPI application factory for Prime Seat backend services.
"""

from __future__ import annotations

import logging
import sys
from contextlib import asynccontextmanager
from pathlib import Path
from typing import AsyncIterator
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

# Ensure apps/api/src is importable regardless of launch working directory
SRC_DIR = str(Path(__file__).resolve().parents[1])
if SRC_DIR not in sys.path:
    sys.path.insert(0, SRC_DIR)

from analytics.baseline import load_or_create_baseline_model
from api.deps import create_redis_client, get_settings
from api.routers import alerts, health, seats

logger = logging.getLogger("PrimeSeatAPI")


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    """Initializes shared Redis connection and calibrated PyTorch model on startup."""
    app.state.redis = create_redis_client()
    app.state.churn_model = load_or_create_baseline_model(save_if_missing=True)
    logger.info("Prime Seat FastAPI initialized (redis=%s)", app.state.redis is not None)
    try:
        yield
    finally:
        client = getattr(app.state, "redis", None)
        if client is not None and hasattr(client, "close"):
            try:
                client.close()
            except Exception:
                pass


def create_app() -> FastAPI:
    """Constructs the versioned Prime Seat FastAPI application."""
    settings = get_settings()
    origins = [o.strip() for o in settings["cors_origins"].split(",") if o.strip()]

    application = FastAPI(
        title="Prime Seat Telemetry & Alert API",
        description=(
            "FastAPI backend exposing Pydantic v2 ingestion contracts, AdversarialInputSanitizer "
            "validation, Redis alert state management, and real-time PyTorch SeatChurnClassifier inference."
        ),
        version="12.0.0",
        lifespan=lifespan,
    )

    application.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    application.include_router(health.router)
    application.include_router(alerts.router)
    application.include_router(seats.router)

    return application


app = create_app()


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("api.main:app", host="127.0.0.1", port=8000, reload=True)
