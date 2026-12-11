"""
apps/api/src/api/routers/alerts.py
Typed CRUD endpoints for Redis-backed user seat alerts and showtime watchers.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any, List, Optional, Union
from fastapi import APIRouter, Body, Depends, HTTPException, Query, status

from api.deps import get_redis
from api.redis_utils import decode_json, decode_str, dispatch_ntfy_drop
from api.schemas import (
    AlertCreateRequest,
    AlertDeleteRequest,
    AlertDeleteResponse,
    AlertListResponse,
    AlertRecordModel,
    AlertSaveResponse,
    AlertWatchersResponse,
)

router = APIRouter(prefix="/api/v1/alerts", tags=["Alerts"])


def _remove_watcher_entries(redis_client: Any, showtime_id: str, seat_key: str) -> None:
    """Removes per-seat and hash-map watcher indexes for a showtime seat."""
    redis_client.delete(f"prime-seat:watchers:{showtime_id}:{seat_key}")
    redis_client.hdel(f"prime-seat:watchers:{showtime_id}", seat_key)


@router.get(
    "",
    response_model=Union[AlertListResponse, AlertWatchersResponse],
    summary="List User Alerts or Showtime Watchers",
)
def get_alerts(
    userId: Optional[str] = Query(default=None),
    showtimeId: Optional[str] = Query(default=None),
    redis_client: Any = Depends(get_redis),
) -> Union[AlertListResponse, AlertWatchersResponse]:
    """Lists saved alerts for a user (optionally filtered by showtime) or watchers on a showtime."""
    if not userId and not showtimeId:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Missing userId or showtimeId",
        )

    if userId:
        raw_ids = redis_client.smembers(f"prime-seat:user:{userId}:alerts") or []
        alerts: List[AlertRecordModel] = []
        for raw_id in raw_ids:
            alert_id = decode_str(raw_id)
            if not alert_id:
                continue
            parsed = decode_json(redis_client.get(f"prime-seat:alert:{alert_id}"))
            if not isinstance(parsed, dict):
                continue
            if showtimeId and str(parsed.get("showtimeId")) != str(showtimeId):
                continue
            alerts.append(AlertRecordModel(**parsed))
        return AlertListResponse(success=True, alerts=alerts)

    raw_watchers = redis_client.hgetall(f"prime-seat:watchers:{showtimeId}") or {}
    decoded_watchers = {
        decode_str(k) or "": decode_str(v) or ""
        for k, v in raw_watchers.items()
    }
    return AlertWatchersResponse(success=True, watchers=decoded_watchers)


@router.post(
    "",
    response_model=AlertSaveResponse,
    summary="Arm or Update Saved Seat Alerts",
)
async def create_alerts(
    payload: Union[AlertCreateRequest, List[AlertCreateRequest]],
    redis_client: Any = Depends(get_redis),
) -> AlertSaveResponse:
    """Persists one or more seat alerts in Redis and triggers instant alerts if already available."""
    items = payload if isinstance(payload, list) else [payload]
    saved: List[AlertRecordModel] = []
    immediate_drops: dict[tuple[str, str, str, int], list[AlertRecordModel]] = {}

    from scraper.live_redis_daemon import filter_consecutive_runs, normalize_min_group_size

    # Cache live seat snapshot per showtime
    live_data_map: dict[str, Optional[dict[str, Any]]] = {}
    for item in items:
        if item.showtimeId not in live_data_map:
            raw_live = decode_json(redis_client.get(f"prime-seat:seats:{item.showtimeId}"))
            live_data_map[item.showtimeId] = raw_live if isinstance(raw_live, dict) else None

    candidates: list[tuple[AlertRecordModel, bool, bool]] = []
    consecutive_groups: dict[tuple[str, str, str], list[tuple[AlertRecordModel, bool]]] = {}

    for item in items:
        seat_key = f"{item.row}{item.seatNumber}"
        alert_id = item.id or f"alert_{item.userId}_{item.showtimeId}_{seat_key}"
        alert_status = item.status
        triggered_at = item.triggeredAt
        was_already_dropped = item.status == "DROPPED"

        # Check live Redis seat snapshot for immediate availability
        live_data = live_data_map.get(item.showtimeId)
        live_open = False
        if isinstance(live_data, dict) and not was_already_dropped:
            occ_keys = live_data.get("occupiedSeatKeys") or live_data.get("occupiedKeys") or []
            is_occupied = (seat_key in occ_keys) or (f"{item.row}-{item.seatNumber}" in occ_keys)
            if not is_occupied and (live_data.get("totalSeats") or 0) > 0:
                live_open = True
                if item.alertMode != "CONSECUTIVE_GROUP":
                    alert_status = "DROPPED"
                    triggered_at = datetime.now(timezone.utc).isoformat()

        record = AlertRecordModel(
            id=alert_id,
            userId=item.userId,
            showtimeId=item.showtimeId,
            movieTitle=item.movieTitle,
            showDate=item.showDate,
            showtime=item.showtime,
            format=item.format,
            theatreName=item.theatreName,
            auditoriumName=item.auditoriumName,
            row=item.row,
            seatNumber=item.seatNumber,
            seatKey=seat_key,
            isPrime=item.isPrime,
            dropProbability=item.dropProbability,
            status=alert_status,
            topic=item.topic,
            alertMode=item.alertMode,
            minGroupSize=item.minGroupSize,
            groupId=item.groupId,
            createdAt=item.createdAt or datetime.now(timezone.utc).isoformat(),
            triggeredAt=triggered_at,
        )
        candidates.append((record, was_already_dropped, live_open))
        if item.alertMode == "CONSECUTIVE_GROUP" and not was_already_dropped:
            grp_key = (item.userId, item.showtimeId, item.groupId or "default")
            consecutive_groups.setdefault(grp_key, []).append((record, live_open))

    # Evaluate CONSECUTIVE_GROUP batches collectively against minGroupSize and physical layout
    for (_uid, sid, _gid), entries in consecutive_groups.items():
        open_entries = [rec for rec, is_open in entries if is_open]
        if not open_entries:
            continue
        min_size = max(
            normalize_min_group_size(rec.minGroupSize) for rec, _ in entries
        )
        live_data = live_data_map.get(sid)
        parsed_seats = live_data.get("seats") if isinstance(live_data, dict) else None
        runs = filter_consecutive_runs(
            [rec.seatKey for rec in open_entries],
            min_group_size=min_size,
            parsed_seats=parsed_seats if isinstance(parsed_seats, list) else None,
        )
        if runs:
            matched_keys = {k for run in runs for k in run}
            now_iso = datetime.now(timezone.utc).isoformat()
            for rec in open_entries:
                if rec.seatKey in matched_keys:
                    rec.status = "DROPPED"
                    rec.triggeredAt = now_iso

    for record, was_already_dropped, _live_open in candidates:
        redis_client.set(f"prime-seat:alert:{record.id}", record.model_dump_json())
        redis_client.sadd(f"prime-seat:user:{record.userId}:alerts", record.id)

        if record.status == "ARMED":
            watchers_key = f"prime-seat:watchers:{record.showtimeId}:{record.seatKey}"
            watchers = decode_json(redis_client.get(watchers_key))
            watcher_list = watchers if isinstance(watchers, list) else []
            if record.id not in watcher_list:
                watcher_list.append(record.id)
                redis_client.set(watchers_key, json.dumps(watcher_list))

            watcher_meta: Dict[str, Any] = {
                "alertId": record.id,
                "topic": record.topic,
                "userId": record.userId,
                "alertMode": record.alertMode,
            }
            if record.minGroupSize is not None:
                watcher_meta["minGroupSize"] = record.minGroupSize
            if record.groupId:
                watcher_meta["groupId"] = record.groupId

            redis_client.hset(
                f"prime-seat:watchers:{record.showtimeId}",
                record.seatKey,
                json.dumps(watcher_meta),
            )

        if record.status == "DROPPED" and not was_already_dropped:
            bucket = (
                record.topic,
                record.showtimeId,
                record.alertMode,
                normalize_min_group_size(record.minGroupSize),
            )
            immediate_drops.setdefault(bucket, []).append(record)

        saved.append(record)

    for (_topic, sid, mode, min_size), recs in immediate_drops.items():
        first = recs[0]
        live_data = live_data_map.get(sid)
        parsed_seats = live_data.get("seats") if isinstance(live_data, dict) else None
        await dispatch_ntfy_drop(
            topic=first.topic,
            showtime_id=first.showtimeId,
            seat_keys=[r.seatKey for r in recs],
            movie_title=first.movieTitle,
            show_date=first.showDate,
            showtime=first.showtime,
            theatre_name=first.theatreName,
            auditorium_name=first.auditoriumName,
            alert_mode=mode,
            min_group_size=min_size,
            parsed_seats=parsed_seats if isinstance(parsed_seats, list) else None,
        )

    return AlertSaveResponse(success=True, count=len(saved), alerts=saved)


@router.delete(
    "",
    response_model=AlertDeleteResponse,
    summary="Delete and Disarm a Saved Alert",
)
def delete_alert(
    payload: Optional[AlertDeleteRequest] = Body(default=None),
    id: Optional[str] = Query(default=None),
    userId: Optional[str] = Query(default=None),
    showtimeId: Optional[str] = Query(default=None),
    row: Optional[str] = Query(default=None),
    seatNumber: Optional[int] = Query(default=None),
    redis_client: Any = Depends(get_redis),
) -> AlertDeleteResponse:
    """Disarms watcher keys and removes one or more alert records from Redis."""
    body = payload or AlertDeleteRequest(
        id=id,
        userId=userId,
        showtimeId=showtimeId,
        row=row,
        seatNumber=seatNumber,
    )
    items = body.items if body.items is not None else [body]
    first_removed_id: Optional[str] = None
    removed_count = 0

    for item in items:
        seat_key = f"{item.row}{item.seatNumber}" if item.row and item.seatNumber is not None else None
        alert_id = item.id

        if not alert_id and item.userId and item.showtimeId and seat_key:
            alert_id = f"alert_{item.userId}_{item.showtimeId}_{seat_key}"

        if alert_id:
            if first_removed_id is None:
                first_removed_id = alert_id
            existing = decode_json(redis_client.get(f"prime-seat:alert:{alert_id}"))
            if isinstance(existing, dict):
                existing_user = existing.get("userId")
                existing_showtime = existing.get("showtimeId")
                existing_seat = existing.get("seatKey")
                if existing_user:
                    redis_client.srem(f"prime-seat:user:{existing_user}:alerts", alert_id)
                if existing_showtime and existing_seat:
                    _remove_watcher_entries(redis_client, str(existing_showtime), str(existing_seat))
            redis_client.delete(f"prime-seat:alert:{alert_id}")
            removed_count += 1

        if item.userId and alert_id:
            redis_client.srem(f"prime-seat:user:{item.userId}:alerts", alert_id)

        if item.showtimeId and seat_key:
            _remove_watcher_entries(redis_client, item.showtimeId, seat_key)

    return AlertDeleteResponse(success=True, removedId=first_removed_id, removedCount=removed_count)
