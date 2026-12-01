"""
apps/api/src/api/redis_utils.py
Shared Redis decoding, ntfy notification, and PyTorch batch-scoring helpers.
"""

from __future__ import annotations

import json
import os
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple
import httpx
import torch

from analytics.model import FeatureVectorBuilder, SeatChurnClassifier
from sentinel.diff_engine import AuditoriumCoordinateMapper, CoordinateMappingError
from api.schemas import SeatChurnInput


def decode_str(raw: Any) -> Optional[str]:
    """Converts Redis bytes or str cleanly to decoded str."""
    if raw is None:
        return None
    if isinstance(raw, bytes):
        return raw.decode("utf-8", errors="replace")
    return str(raw)


def decode_json(raw: Any) -> Optional[Any]:
    """Parses JSON from Redis bytes/str safely, returning None on invalid payloads."""
    text = decode_str(raw)
    if not text:
        return None
    try:
        return json.loads(text)
    except Exception:
        return None


async def dispatch_ntfy_drop(
    topic: str,
    showtime_id: str,
    row: str,
    seat_number: int,
    movie_title: str,
    showtime: str,
    auditorium_name: str,
) -> None:
    """Sends a push alert to ntfy.sh unless disabled in test environments."""
    if os.getenv("PRIME_SEAT_DISABLE_NTFY") == "1":
        return

    checkout_url = f"https://www.amctheatres.com/showtimes/{showtime_id}/seats"
    payload = {
        "topic": topic,
        "title": f"⚡ AMC Seat Drop: Row {row}{seat_number} Just Opened!",
        "message": (
            f"Row {row}, Seat {seat_number} is OPEN for {movie_title} "
            f"({showtime}) in {auditorium_name}! Tap to claim now."
        ),
        "priority": 5,
        "tags": ["movie_camera", "bell", "tada"],
        "click": checkout_url,
        "actions": [{"action": "view", "label": "🎟️ Book on AMC Now", "url": checkout_url}],
    }
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            await client.post("https://ntfy.sh", json=payload)
    except Exception:
        pass


def score_seats_with_model(
    model: SeatChurnClassifier,
    seats: List[SeatChurnInput],
    screen_format: str,
    total_seats: int,
    occupied_seats: int,
    max_rows: int,
    max_cols: int,
    delta_minutes: float,
    screening_time: Optional[datetime] = None,
) -> Tuple[Dict[str, float], float]:
    """Runs a single batched PyTorch forward pass over requested seats."""
    if not seats:
        return {}, 0.0

    ref_time = screening_time or datetime.now(timezone.utc)
    occ_ratio = min(1.0, max(0.0, occupied_seats / max(1, total_seats)))
    vectors: List[List[float]] = []
    keys: List[str] = []

    for seat in seats:
        if seat.grid_row is not None:
            row_idx = seat.grid_row
        else:
            try:
                row_idx = AuditoriumCoordinateMapper.row_to_index(seat.row)
            except CoordinateMappingError:
                row_idx = 0

        col_idx = seat.grid_col if seat.grid_col is not None else max(0, seat.number - 1)
        hist_sim = 0.70 if seat.is_prime else 0.35
        cluster_density = 0.85 if seat.is_prime else 0.50

        vectors.append(
            FeatureVectorBuilder.extract_features(
                row_idx=row_idx,
                col_idx=col_idx,
                max_rows=max(max_rows, row_idx + 2),
                max_cols=max(max_cols, col_idx + 2),
                is_prime_row=seat.is_prime,
                screen_format=screen_format,
                delta_minutes=delta_minutes,
                screening_time=ref_time,
                occupancy_ratio=occ_ratio,
                historical_sim=hist_sim,
                cluster_density=cluster_density,
            )
        )
        keys.append(f"{seat.row}{seat.number}")

    tensor_x = torch.tensor(vectors, dtype=torch.float32)
    t0 = time.perf_counter()
    probs = model.predict_probability(tensor_x).squeeze(-1).tolist()
    elapsed_ms = (time.perf_counter() - t0) * 1000.0

    if isinstance(probs, float):
        probs = [probs]

    scores = {k: round(float(p), 2) for k, p in zip(keys, probs)}
    return scores, round(elapsed_ms, 3)
