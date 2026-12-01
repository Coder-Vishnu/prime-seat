"""
apps/api/tests/test_daemon_alerts.py
Unit tests for LiveRedisDaemon watcher discovery, alert triggering, and auto-rearm lifecycle.
"""

import fnmatch
import json
import sys
from pathlib import Path
from unittest.mock import AsyncMock

import pytest

SCRAPER_DIR = Path(__file__).resolve().parents[1] / "src" / "scraper"
if str(SCRAPER_DIR) not in sys.path:
    sys.path.insert(0, str(SCRAPER_DIR))

from live_redis_daemon import LiveRedisDaemon


class InMemoryRedis:
    """Minimal in-memory Redis mock supporting string, hash, and key-glob operations."""

    def __init__(self):
        self.kv = {}
        self.hashes = {}

    def get(self, key):
        return self.kv.get(key)

    def set(self, key, val, ex=None):
        self.kv[key] = val
        return True

    def delete(self, *keys):
        removed = 0
        for k in keys:
            if k in self.kv:
                del self.kv[k]
                removed += 1
            if k in self.hashes:
                del self.hashes[k]
                removed += 1
        return removed

    def mget(self, keys):
        return [self.kv.get(k) for k in keys]

    def keys(self, pattern):
        all_keys = set(self.kv.keys()) | set(self.hashes.keys())
        return [k for k in sorted(all_keys) if fnmatch.fnmatch(k, pattern)]

    def hset(self, name, key, value):
        if name not in self.hashes:
            self.hashes[name] = {}
        self.hashes[name][key] = value
        return 1

    def hdel(self, name, *keys):
        if name not in self.hashes:
            return 0
        removed = 0
        for k in keys:
            if k in self.hashes[name]:
                del self.hashes[name][k]
                removed += 1
        if not self.hashes[name]:
            del self.hashes[name]
        return removed

    def hlen(self, name):
        return len(self.hashes.get(name, {}))


@pytest.mark.asyncio
async def test_drop_disarms_then_auto_rearms_when_rebooked():
    fake_redis = InMemoryRedis()
    showtime_id = "145280219"
    alert_id = f"alert_usr_test_{showtime_id}_E10"

    # Seed ARMED alert and watcher index in Redis
    fake_redis.set(
        f"prime-seat:alert:{alert_id}",
        json.dumps(
            {
                "id": alert_id,
                "userId": "usr_test",
                "showtimeId": showtime_id,
                "movieTitle": "Avengers: Doomsday",
                "row": "E",
                "seatNumber": 10,
                "seatKey": "E10",
                "status": "ARMED",
                "topic": "prime-seat-test-topic",
            }
        ),
    )
    fake_redis.set(f"prime-seat:watchers:{showtime_id}:E10", json.dumps([alert_id]))
    fake_redis.hset(
        f"prime-seat:watchers:{showtime_id}",
        "E10",
        json.dumps({"alertId": alert_id, "topic": "prime-seat-test-topic", "userId": "usr_test"}),
    )

    daemon = LiveRedisDaemon(redis_url="", ntfy_topic="prime-seat-test-topic")
    daemon._redis_client = fake_redis
    daemon.send_push_to_topic = AsyncMock()

    # Verify default target_showtimes is empty and watched_showtimes discovers 145280219
    assert daemon.target_showtimes == []
    assert daemon.get_watched_showtimes() == [showtime_id]

    # 1. Seat E10 drops (no longer occupied) -> sends push, marks DROPPED, disarms watcher
    await daemon.trigger_seat_alerts(
        showtime_id, ["E10"], "Avengers: Doomsday", f"https://www.amctheatres.com/showtimes/{showtime_id}/seats"
    )
    assert daemon.send_push_to_topic.await_count == 1
    alert_after_drop = json.loads(fake_redis.get(f"prime-seat:alert:{alert_id}"))
    assert alert_after_drop["status"] == "DROPPED"
    assert "triggeredAt" in alert_after_drop
    assert fake_redis.get(f"prime-seat:watchers:{showtime_id}:E10") is None
    assert fake_redis.hlen(f"prime-seat:watchers:{showtime_id}") == 0

    # Showtime MUST still stay in watched_showtimes while DROPPED so auto-rearm can observe re-booking
    assert daemon.get_watched_showtimes() == [showtime_id]

    # 2. While E10 remains AVAILABLE (not in current_occupied_set), it must stay DROPPED and NOT re-notify
    await daemon.rearm_occupied_alerts(showtime_id, {"E11", "F10"})
    alert_still_open = json.loads(fake_redis.get(f"prime-seat:alert:{alert_id}"))
    assert alert_still_open["status"] == "DROPPED"

    # 3. Another patron books E10 (E10 is back in current_occupied_set) -> auto-rearms to ARMED
    await daemon.rearm_occupied_alerts(showtime_id, {"E10", "E11", "F10"})
    alert_rearmed = json.loads(fake_redis.get(f"prime-seat:alert:{alert_id}"))
    assert alert_rearmed["status"] == "ARMED"
    assert "triggeredAt" not in alert_rearmed
    assert json.loads(fake_redis.get(f"prime-seat:watchers:{showtime_id}:E10")) == [alert_id]
    assert fake_redis.hlen(f"prime-seat:watchers:{showtime_id}") == 1

    # 4. That second buyer later cancels E10 -> sends push a second time!
    await daemon.trigger_seat_alerts(
        showtime_id, ["E10"], "Avengers: Doomsday", f"https://www.amctheatres.com/showtimes/{showtime_id}/seats"
    )
    assert daemon.send_push_to_topic.await_count == 2
    alert_second_drop = json.loads(fake_redis.get(f"prime-seat:alert:{alert_id}"))
    assert alert_second_drop["status"] == "DROPPED"
