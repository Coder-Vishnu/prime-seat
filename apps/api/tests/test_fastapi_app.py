"""
apps/api/tests/test_fastapi_app.py
Integration & Contract Verification Suite for Prime Seat FastAPI Backend.
"""

from __future__ import annotations

import fnmatch
import json
from typing import Any, Dict, Iterator, List, Optional
import pytest
from fastapi.testclient import TestClient

import api.deps as api_deps
from analytics.baseline import load_or_create_baseline_model
from api.deps import get_churn_model, get_optional_redis, get_redis
from api.main import create_app


class InMemoryRedis:
    """Minimal Redis mock implementing keys/strings/sets/hashes/lists for FastAPI TestClient."""

    def __init__(self) -> None:
        self.kv: Dict[str, str] = {}
        self.sets: Dict[str, set[str]] = {}
        self.hashes: Dict[str, Dict[str, str]] = {}
        self.lists: Dict[str, List[str]] = {}

    def ping(self) -> bool:
        return True

    def get(self, key: str) -> Optional[str]:
        return self.kv.get(key)

    def set(self, key: str, value: str, ex: Optional[int] = None) -> bool:
        self.kv[key] = value
        return True

    def delete(self, key: str) -> int:
        existed = 1 if key in self.kv else 0
        self.kv.pop(key, None)
        return existed

    def keys(self, pattern: str) -> List[str]:
        all_keys = set(self.kv.keys()) | set(self.hashes.keys()) | set(self.sets.keys())
        return [k for k in sorted(all_keys) if fnmatch.fnmatch(k, pattern)]

    def sadd(self, key: str, member: str) -> int:
        s = self.sets.setdefault(key, set())
        before = len(s)
        s.add(member)
        return 1 if len(s) > before else 0

    def srem(self, key: str, member: str) -> int:
        s = self.sets.get(key)
        if not s or member not in s:
            return 0
        s.remove(member)
        return 1

    def smembers(self, key: str) -> set[str]:
        return set(self.sets.get(key, set()))

    def hset(self, key: str, field: str, value: str) -> int:
        h = self.hashes.setdefault(key, {})
        is_new = field not in h
        h[field] = value
        return 1 if is_new else 0

    def hgetall(self, key: str) -> Dict[str, str]:
        return dict(self.hashes.get(key, {}))

    def hdel(self, key: str, field: str) -> int:
        h = self.hashes.get(key, {})
        if field in h:
            del h[field]
            return 1
        return 0

    def lpush(self, key: str, value: str) -> int:
        lst = self.lists.setdefault(key, [])
        lst.insert(0, value)
        return len(lst)

    def llen(self, key: str) -> int:
        return len(self.lists.get(key, []))


@pytest.fixture
def fake_redis() -> InMemoryRedis:
    return InMemoryRedis()


@pytest.fixture
def client(fake_redis: InMemoryRedis, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("PRIME_SEAT_DISABLE_NTFY", "1")
    # Hermetic settings: never inherit a developer's FASTAPI_API_KEY (shell or apps/web/.env.local),
    # otherwise the shared-key middleware returns 401 for every /api/v1 call in these tests.
    monkeypatch.delenv("FASTAPI_API_KEY", raising=False)
    monkeypatch.setattr(api_deps, "load_env_local", lambda: {})
    api_deps.get_settings.cache_clear()
    app = create_app()
    model = load_or_create_baseline_model(save_if_missing=False)
    app.dependency_overrides[get_redis] = lambda: fake_redis
    app.dependency_overrides[get_optional_redis] = lambda: fake_redis
    app.dependency_overrides[get_churn_model] = lambda: model
    yield TestClient(app)
    api_deps.get_settings.cache_clear()


def test_health_and_daemon_status(client: TestClient, fake_redis: InMemoryRedis):
    res = client.get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["redis_connected"] is True
    assert body["model_loaded"] is True

    # Without heartbeat -> offline
    res_offline = client.get("/api/v1/daemon/status")
    assert res_offline.status_code == 200
    assert res_offline.json()["online"] is False

    # With heartbeat & watcher -> online
    fake_redis.set(
        "prime-seat:meta:daemon_heartbeat",
        json.dumps({
            "status": "ONLINE",
            "timestamp": "2026-12-01T15:00:00+00:00",
            "interval": 152,
            "adaptive": True,
        }),
    )
    fake_redis.hset("prime-seat:watchers:145280219", "E9", '{"alertId":"a1"}')
    res_online = client.get("/api/v1/daemon/status")
    assert res_online.status_code == 200
    data = res_online.json()
    assert data["online"] is True
    assert data["interval_seconds"] == 152
    assert data["watched_showtimes"] == ["145280219"]


def test_alerts_crud_validation_and_immediate_drop(client: TestClient, fake_redis: InMemoryRedis):
    # Missing filters -> 400
    bad_get = client.get("/api/v1/alerts")
    assert bad_get.status_code == 400

    # Invalid seat number -> Pydantic 422
    invalid_post = client.post(
        "/api/v1/alerts",
        json={
            "userId": "usr_test",
            "showtimeId": "145280219",
            "row": "E",
            "seatNumber": 99,
        },
    )
    assert invalid_post.status_code == 422

    # Save armed alert
    fake_redis.set(
        "prime-seat:seats:145280219",
        json.dumps({"totalSeats": 262, "occupiedSeatKeys": ["E9"]}),
    )
    save_res = client.post(
        "/api/v1/alerts",
        json={
            "userId": "usr_test",
            "showtimeId": "145280219",
            "movieTitle": "Avengers: Doomsday",
            "showtime": "6:30 PM",
            "format": "DOLBY_CINEMA",
            "auditoriumName": "Auditorium 11",
            "row": "e",
            "seatNumber": 9,
            "isPrime": True,
        },
    )
    assert save_res.status_code == 200
    saved_payload = save_res.json()
    assert saved_payload["count"] == 1
    assert saved_payload["alerts"][0]["status"] == "ARMED"
    assert saved_payload["alerts"][0]["seatKey"] == "E9"

    # Retrieve user alerts
    list_res = client.get("/api/v1/alerts?userId=usr_test")
    assert list_res.status_code == 200
    assert len(list_res.json()["alerts"]) == 1

    # Retrieve showtime watchers hash
    watchers_res = client.get("/api/v1/alerts?showtimeId=145280219")
    assert watchers_res.status_code == 200
    assert "E9" in watchers_res.json()["watchers"]

    # Immediate drop if seat E10 is already open in Redis snapshot
    drop_res = client.post(
        "/api/v1/alerts",
        json={
            "userId": "usr_test",
            "showtimeId": "145280219",
            "row": "E",
            "seatNumber": 10,
            "isPrime": True,
        },
    )
    assert drop_res.status_code == 200
    assert drop_res.json()["alerts"][0]["status"] == "DROPPED"

    # Delete armed alert cleanly
    del_res = client.request(
        "DELETE",
        "/api/v1/alerts",
        json={
            "userId": "usr_test",
            "showtimeId": "145280219",
            "row": "E",
            "seatNumber": 9,
        },
    )
    assert del_res.status_code == 200
    assert del_res.json()["removedId"] == "alert_usr_test_145280219_E9"
    assert "E9" not in fake_redis.hgetall("prime-seat:watchers:145280219")


def test_pytorch_churn_endpoint_batch_and_single_seat(client: TestClient):
    res = client.post(
        "/api/v1/analytics/churn",
        json={
            "showtimeId": "145280219",
            "screenFormat": "DOLBY_CINEMA",
            "totalSeats": 262,
            "occupiedSeats": 225,
            "deltaMinutes": 90,
            "seats": [{"row": "E", "number": 9, "is_prime": True}],
        },
    )
    assert res.status_code == 200
    data = res.json()
    assert data["modelVersion"] == "SeatChurnClassifier-v1"
    assert 0.0 <= data["scores"]["E9"] <= 1.0


def test_seats_ingest_sanitizer_live_enrichment_and_refresh(client: TestClient, fake_redis: InMemoryRedis):
    # Invalid capacity (> 450) -> rejected by schema/sanitizer
    oversized = client.post(
        "/api/v1/seats/ingest",
        json={
            "showtimeId": "145280219",
            "totalSeats": 900,
        },
    )
    assert oversized.status_code == 422

    # Valid ingest followed by live GET enriched by PyTorch
    ingest_res = client.post(
        "/api/v1/seats/ingest",
        json={
            "showtimeId": "145280219",
            "movieTitle": "Avengers: Doomsday",
            "auditoriumName": "Auditorium 11 (Dolby Cinema)",
            "screenFormat": "DOLBY_CINEMA",
            "totalSeats": 262,
            "occupiedSeatKeys": ["E9", "G12"],
            "seats": [
                {"row": "E", "number": 9, "status": "OCCUPIED", "is_prime": True},
                {"row": "G", "number": 12, "status": "OCCUPIED", "is_prime": True},
                {"row": "A", "number": 1, "status": "AVAILABLE", "is_prime": False},
            ],
        },
    )
    assert ingest_res.status_code == 200
    assert ingest_res.json()["occupiedSeats"] == 2

    live_res = client.get("/api/v1/seats/145280219")
    assert live_res.status_code == 200
    live_body = live_res.json()
    assert "modelInferenceMs" in live_body
    e9 = next(s for s in live_body["seats"] if s["row"] == "E" and s["number"] == 9)
    assert 0.0 <= e9["drop_probability"] <= 1.0

    # Refresh queue + missing showtime queues on-demand scrape
    refresh_res = client.post("/api/v1/seats/148737909/refresh")
    assert refresh_res.status_code == 200
    assert refresh_res.json()["queued"] is True

    missing_res = client.get("/api/v1/seats/149999999")
    assert missing_res.status_code == 404
    assert fake_redis.llen("prime-seat:scrape-queue") == 2


def test_shared_api_key_enforcement_when_configured(client: TestClient, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("FASTAPI_API_KEY", "test-secret-key-123")

    # /health stays open for monitoring / tunnel health checks
    health = client.get("/health")
    assert health.status_code == 200

    # /api/v1/* requires matching X-PrimeSeat-Key or Bearer token
    unauth = client.get("/api/v1/daemon/status")
    assert unauth.status_code == 401

    wrong = client.get("/api/v1/daemon/status", headers={"X-PrimeSeat-Key": "wrong-key"})
    assert wrong.status_code == 401

    ok_header = client.get("/api/v1/daemon/status", headers={"X-PrimeSeat-Key": "test-secret-key-123"})
    assert ok_header.status_code == 200

    ok_bearer = client.get(
        "/api/v1/daemon/status", headers={"Authorization": "Bearer test-secret-key-123"}
    )
    assert ok_bearer.status_code == 200


def test_bulk_delete_alerts_disarms_entire_showtime(client: TestClient, fake_redis: InMemoryRedis):
    bulk_items = [
        {
            "userId": "usr_bulk",
            "showtimeId": "145280219",
            "movieTitle": "Avengers: Doomsday",
            "showDate": "2026-12-18",
            "showtime": "6:30 PM",
            "format": "DOLBY_CINEMA",
            "auditoriumName": "Auditorium 11 (Dolby Cinema)",
            "row": "F",
            "seatNumber": num,
            "isPrime": True,
        }
        for num in (9, 10, 11)
    ]
    save_res = client.post("/api/v1/alerts", json=bulk_items)
    assert save_res.status_code == 200
    assert save_res.json()["count"] == 3

    del_res = client.request(
        "DELETE",
        "/api/v1/alerts",
        json={
            "items": [
                {
                    "userId": "usr_bulk",
                    "showtimeId": "145280219",
                    "row": "F",
                    "seatNumber": num,
                }
                for num in (9, 10, 11)
            ]
        },
    )
    assert del_res.status_code == 200
    assert del_res.json()["removedCount"] == 3
    assert client.get("/api/v1/alerts?userId=usr_bulk").json()["alerts"] == []
    assert client.get("/api/v1/alerts?showtimeId=145280219").json()["watchers"] == {}


def test_consecutive_group_alert_schema_validation(client: TestClient):
    # Invalid minGroupSize (< 2) is rejected by Pydantic v2
    bad_res = client.post(
        "/api/v1/alerts",
        json={
            "userId": "usr_group",
            "showtimeId": "145280219",
            "row": "E",
            "seatNumber": 9,
            "alertMode": "CONSECUTIVE_GROUP",
            "minGroupSize": 1,
        },
    )
    assert bad_res.status_code == 422

    # Valid CONSECUTIVE_GROUP defaults minGroupSize to 2 when omitted and preserves groupId
    ok_res = client.post(
        "/api/v1/alerts",
        json=[
            {
                "userId": "usr_group",
                "showtimeId": "145280219",
                "row": "E",
                "seatNumber": 9,
                "alertMode": "CONSECUTIVE_GROUP",
                "groupId": "grp_e9_e10",
            },
            {
                "userId": "usr_group",
                "showtimeId": "145280219",
                "row": "E",
                "seatNumber": 10,
                "alertMode": "CONSECUTIVE_GROUP",
                "minGroupSize": 3,
                "groupId": "grp_e9_e10",
            },
        ],
    )
    assert ok_res.status_code == 200
    alerts = ok_res.json()["alerts"]
    assert alerts[0]["alertMode"] == "CONSECUTIVE_GROUP"
    assert alerts[0]["minGroupSize"] == 2
    assert alerts[0]["groupId"] == "grp_e9_e10"
    assert alerts[1]["minGroupSize"] == 3


def test_consecutive_group_immediate_check_suppresses_isolated_single_seat(
    client: TestClient, fake_redis: InMemoryRedis
):
    # Live snapshot: E8 is open, E9 is occupied
    fake_redis.set(
        "prime-seat:seats:145280219",
        json.dumps({"totalSeats": 262, "occupiedSeatKeys": ["E9"]}),
    )

    # CONSECUTIVE_GROUP with min=2 keeps both E8 & E9 ARMED when only E8 is open
    res_single = client.post(
        "/api/v1/alerts",
        json=[
            {
                "userId": "usr_cg",
                "showtimeId": "145280219",
                "row": "E",
                "seatNumber": 8,
                "alertMode": "CONSECUTIVE_GROUP",
                "minGroupSize": 2,
                "groupId": "grp_cg",
            },
            {
                "userId": "usr_cg",
                "showtimeId": "145280219",
                "row": "E",
                "seatNumber": 9,
                "alertMode": "CONSECUTIVE_GROUP",
                "minGroupSize": 2,
                "groupId": "grp_cg",
            },
        ],
    )
    assert res_single.status_code == 200
    assert all(a["status"] == "ARMED" for a in res_single.json()["alerts"])

    # Default ANY_SEAT still marks open E8 DROPPED immediately
    res_any = client.post(
        "/api/v1/alerts",
        json={
            "userId": "usr_any",
            "showtimeId": "145280219",
            "row": "E",
            "seatNumber": 8,
            "alertMode": "ANY_SEAT",
        },
    )
    assert res_any.status_code == 200
    assert res_any.json()["alerts"][0]["status"] == "DROPPED"

    # Once E9 is also open, CONSECUTIVE_GROUP marks E8 & E9 DROPPED
    fake_redis.set(
        "prime-seat:seats:145280219",
        json.dumps({"totalSeats": 262, "occupiedSeatKeys": ["E10"]}),
    )
    res_pair = client.post(
        "/api/v1/alerts",
        json=[
            {
                "userId": "usr_cg_pair",
                "showtimeId": "145280219",
                "row": "E",
                "seatNumber": 8,
                "alertMode": "CONSECUTIVE_GROUP",
                "minGroupSize": 2,
                "groupId": "grp_cg_pair",
            },
            {
                "userId": "usr_cg_pair",
                "showtimeId": "145280219",
                "row": "E",
                "seatNumber": 9,
                "alertMode": "CONSECUTIVE_GROUP",
                "minGroupSize": 2,
                "groupId": "grp_cg_pair",
            },
        ],
    )
    assert res_pair.status_code == 200
    assert all(a["status"] == "DROPPED" for a in res_pair.json()["alerts"])


