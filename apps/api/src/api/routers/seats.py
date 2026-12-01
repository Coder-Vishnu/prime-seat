"""
apps/api/src/api/routers/seats.py
Live seat telemetry, AdversarialInputSanitizer ingestion, and PyTorch churn scoring routes.
"""

from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from typing import Any, Dict, List
from fastapi import APIRouter, Depends, HTTPException, status

from analytics.model import SeatChurnClassifier
from api.deps import get_churn_model, get_redis
from api.redis_utils import decode_json, score_seats_with_model
from api.schemas import (
    SeatChurnInput,
    ChurnScoreRequest,
    ChurnScoreResponse,
    RefreshQueueResponse,
    SeatIngestRequest,
    SeatIngestResponse,
)
from security.sanitizer import AdversarialInputSanitizer, SecurityViolationError
from sentinel.schema import ScreenFormat, SeatMapSnapshot, SeatRecord, SeatStatus, SeatType

router = APIRouter(prefix="/api/v1", tags=["Live Seats & ML Analytics"])

_SHOWTIME_RE = re.compile(r"^\d{4,20}$")


def _validate_showtime_id(showtime_id: str) -> str:
    if not _SHOWTIME_RE.match(showtime_id):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="showtime_id must be a numeric AMC identifier (4-20 digits).",
        )
    return showtime_id


def _map_screen_format(raw_fmt: str) -> ScreenFormat:
    upper = raw_fmt.strip().upper()
    if "DOLBY" in upper:
        return ScreenFormat.DOLBY_CINEMA
    return ScreenFormat.IMAX_LASER


def _map_seat_type(raw_type: str) -> SeatType:
    upper = raw_type.strip().upper()
    for member in SeatType:
        if member.value == upper:
            return member
    return SeatType.RECLINER


@router.post(
    "/analytics/churn",
    response_model=ChurnScoreResponse,
    summary="PyTorch Seat-Churn Inference",
)
def score_churn(
    payload: ChurnScoreRequest,
    model: SeatChurnClassifier = Depends(get_churn_model),
) -> ChurnScoreResponse:
    """Evaluates live cancellation probability P(Drop | X) for a batch of occupied seats."""
    scores, elapsed_ms = score_seats_with_model(
        model=model,
        seats=payload.seats,
        screen_format=payload.screenFormat,
        total_seats=payload.totalSeats,
        occupied_seats=payload.occupiedSeats,
        max_rows=payload.maxRows,
        max_cols=payload.maxCols,
        delta_minutes=payload.deltaMinutes,
        screening_time=payload.screeningTime,
    )
    return ChurnScoreResponse(
        showtimeId=payload.showtimeId,
        inferenceMs=elapsed_ms,
        scores=scores,
    )


@router.get(
    "/seats/{showtime_id}",
    summary="Get Live Seat Snapshot with PyTorch Enrichment",
)
def get_live_seats(
    showtime_id: str,
    redis_client: Any = Depends(get_redis),
    model: SeatChurnClassifier = Depends(get_churn_model),
) -> Dict[str, Any]:
    """Reads cached live seatmap from Redis and enriches occupied seats with PyTorch probabilities."""
    sid = _validate_showtime_id(showtime_id)
    snapshot = decode_json(redis_client.get(f"prime-seat:seats:{sid}"))
    if not isinstance(snapshot, dict):
        redis_client.lpush("prime-seat:scrape-queue", sid)
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"No live snapshot in Redis yet for showtime {sid}; queued for scrape.",
        )

    seats = snapshot.get("seats") or []
    occ_prime: List[SeatChurnInput] = [
        SeatChurnInput(
            row=str(s["row"]),
            number=int(s["number"]),
            is_prime=bool(s.get("is_prime", False)),
            grid_row=s.get("grid_row"),
            grid_col=s.get("grid_col"),
        )
        for s in seats
        if s.get("status") == "OCCUPIED" and s.get("is_prime")
    ]

    if occ_prime:
        scores, inference_ms = score_seats_with_model(
            model=model,
            seats=occ_prime,
            screen_format=str(snapshot.get("screenFormat", "DOLBY_CINEMA")),
            total_seats=int(snapshot.get("totalSeats") or len(seats) or 1),
            occupied_seats=int(snapshot.get("occupiedSeats") or len(occ_prime)),
            max_rows=max((int(s.get("grid_row", 0)) for s in seats), default=12) + 1,
            max_cols=max((int(s.get("grid_col", 0)) for s in seats), default=22) + 1,
            delta_minutes=120.0,
        )
        for s in seats:
            key = f"{s.get('row')}{s.get('number')}"
            if key in scores:
                s["drop_probability"] = scores[key]
        snapshot["modelInferenceMs"] = inference_ms

    return snapshot


@router.post(
    "/seats/{showtime_id}/refresh",
    response_model=RefreshQueueResponse,
    summary="Queue On-Demand AMC Seatmap Scrape",
)
def refresh_showtime(
    showtime_id: str,
    redis_client: Any = Depends(get_redis),
) -> RefreshQueueResponse:
    """Enqueues a showtime ID onto prime-seat:scrape-queue for the local Playwright daemon."""
    sid = _validate_showtime_id(showtime_id)
    depth = int(redis_client.lpush("prime-seat:scrape-queue", sid) or 1)
    return RefreshQueueResponse(
        success=True,
        showtimeId=sid,
        queued=True,
        queueDepth=depth,
    )


@router.post(
    "/seats/ingest",
    response_model=SeatIngestResponse,
    summary="Sanitize and Ingest Live Seat Snapshot",
)
def ingest_seats(
    payload: SeatIngestRequest,
    redis_client: Any = Depends(get_redis),
) -> SeatIngestResponse:
    """Validates capacity & spatial invariants via AdversarialInputSanitizer and persists to Redis."""
    resolved_total = payload.totalSeats or len(payload.seats)
    if resolved_total > AdversarialInputSanitizer.MAX_CAPACITY:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"totalSeats exceeds hardware capacity ceiling ({AdversarialInputSanitizer.MAX_CAPACITY}).",
        )

    if payload.seats:
        rows_seen = {s.row for s in payload.seats}
        cols_seen = max((s.number for s in payload.seats), default=1)
        try:
            validated_snapshot = SeatMapSnapshot(
                showtime_id=payload.showtimeId,
                auditorium_name=payload.auditoriumName or f"Auditorium ({len(payload.seats)} seats)",
                screen_format=_map_screen_format(payload.screenFormat),
                captured_at=datetime.now(timezone.utc),
                total_rows=max(1, len(rows_seen)),
                total_cols=max(1, cols_seen),
                seats=[
                    SeatRecord(
                        row=s.row,
                        number=s.number,
                        status=SeatStatus(s.status),
                        seat_type=_map_seat_type(s.seat_type),
                        is_prime=s.is_prime,
                    )
                    for s in payload.seats
                ],
            )
            AdversarialInputSanitizer.sanitize_snapshot(validated_snapshot)
        except (SecurityViolationError, ValueError) as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=str(exc),
            ) from exc

    occupied_count = (
        payload.occupiedSeats
        if payload.occupiedSeats is not None
        else (
            len(payload.occupiedSeatKeys)
            if payload.occupiedSeatKeys
            else sum(1 for s in payload.seats if s.status == "OCCUPIED")
        )
    )
    available_count = (
        payload.availableSeats
        if payload.availableSeats is not None
        else max(0, resolved_total - occupied_count)
    )

    stored_payload = {
        "showtimeId": payload.showtimeId,
        "isLive": True,
        "source": "FASTAPI_INGRESS",
        "movieTitle": payload.movieTitle,
        "auditoriumName": payload.auditoriumName or f"Auditorium ({resolved_total} seats)",
        "screenFormat": payload.screenFormat,
        "totalSeats": resolved_total,
        "occupiedSeats": occupied_count,
        "availableSeats": available_count,
        "occupiedSeatKeys": payload.occupiedSeatKeys,
        "seats": [s.model_dump() for s in payload.seats],
        "capturedAt": datetime.now(timezone.utc).isoformat(),
    }

    redis_client.set(f"prime-seat:seats:{payload.showtimeId}", json.dumps(stored_payload), ex=7200)
    return SeatIngestResponse(
        success=True,
        showtimeId=payload.showtimeId,
        totalSeats=resolved_total,
        occupiedSeats=occupied_count,
        message=f"Successfully ingested real-time seatmap for showtime {payload.showtimeId}",
    )
