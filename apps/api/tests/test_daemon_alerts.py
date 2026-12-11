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


def _make_clean_daemon(monkeypatch, poll_interval=None):
    from scraper.live_redis_daemon import LiveRedisDaemon

    monkeypatch.setattr("scraper.live_redis_daemon.load_env_local", lambda: {})
    monkeypatch.delenv("REDIS_URL", raising=False)
    monkeypatch.delenv("UPSTASH_REDIS_REST_URL", raising=False)
    monkeypatch.delenv("UPSTASH_REDIS_REST_TOKEN", raising=False)
    return LiveRedisDaemon(redis_url="", redis_token="", poll_interval=poll_interval)


def test_adaptive_cycle_pacing_scales_for_multiple_showtimes(monkeypatch):
    daemon = _make_clean_daemon(monkeypatch, poll_interval=None)
    assert daemon.adaptive_mode is True
    assert daemon.poll_interval == 300
    assert daemon.compute_cycle_sleep_seconds([]) == 30

    monkeypatch.setattr("scraper.live_redis_daemon.find_showtime_meta", lambda _sid: None)
    monkeypatch.setattr("scraper.live_redis_daemon.LiveRedisDaemon._current_local_hour", staticmethod(lambda: 14))
    with monkeypatch.context() as m:
        m.setattr("scraper.live_redis_daemon.random.uniform", lambda _a, _b: 1.0)
        assert daemon.compute_cycle_sleep_seconds(["145280219"]) == 300
        assert daemon.compute_cycle_sleep_seconds(["145280219", "148737909"]) == 330
        assert daemon.compute_cycle_sleep_seconds(["145280219", "148737909", "999999999"]) == 360

        # Showtime-horizon scaling (3h, 12h, 48h, 120h=5d, 200h=>7d)
        m.setattr("scraper.live_redis_daemon.LiveRedisDaemon._hours_until_showtime", staticmethod(lambda _sid: 2.0))
        assert daemon.compute_cycle_sleep_seconds(["145280219"]) == 90
        m.setattr("scraper.live_redis_daemon.LiveRedisDaemon._hours_until_showtime", staticmethod(lambda _sid: 12.0))
        assert daemon.compute_cycle_sleep_seconds(["145280219"]) == 120
        m.setattr("scraper.live_redis_daemon.LiveRedisDaemon._hours_until_showtime", staticmethod(lambda _sid: 48.0))
        assert daemon.compute_cycle_sleep_seconds(["145280219"]) == 180
        m.setattr("scraper.live_redis_daemon.LiveRedisDaemon._hours_until_showtime", staticmethod(lambda _sid: 120.0))
        assert daemon.compute_cycle_sleep_seconds(["145280219"]) == 300
        m.setattr("scraper.live_redis_daemon.LiveRedisDaemon._hours_until_showtime", staticmethod(lambda _sid: 200.0))
        assert daemon.compute_cycle_sleep_seconds(["145280219"]) == 720

        # Overnight quiet hours slow 3-7d showtimes to 600s, preserve 720s for >7d, and keep urgent (<6h) fast
        m.setattr("scraper.live_redis_daemon.LiveRedisDaemon._current_local_hour", staticmethod(lambda: 3))
        assert daemon.compute_cycle_sleep_seconds(["145280219"]) == 720
        m.setattr("scraper.live_redis_daemon.LiveRedisDaemon._hours_until_showtime", staticmethod(lambda _sid: 120.0))
        assert daemon.compute_cycle_sleep_seconds(["145280219"]) == 600
        m.setattr("scraper.live_redis_daemon.LiveRedisDaemon._hours_until_showtime", staticmethod(lambda _sid: 2.0))
        assert daemon.compute_cycle_sleep_seconds(["145280219"]) == 90

    for _ in range(20):
        s = daemon.compute_cycle_sleep_seconds(["145280219"])
        assert int(round(300 * 0.85)) <= s <= int(round(300 * 1.15))
        d = daemon.compute_inter_showtime_delay()
        assert 10.0 <= d <= 18.0

    fixed = _make_clean_daemon(monkeypatch, poll_interval=120)
    assert fixed.adaptive_mode is False
    monkeypatch.setattr("scraper.live_redis_daemon.random.uniform", lambda _a, _b: 1.0)
    assert fixed.compute_cycle_sleep_seconds(["145280219", "148737909", "999999999"]) == 120


def test_exponential_cooldown_and_retry_after(monkeypatch):
    daemon = _make_clean_daemon(monkeypatch)
    now = [1000.0]
    monkeypatch.setattr("scraper.live_redis_daemon.time.monotonic", lambda: now[0])
    monkeypatch.setattr("scraper.live_redis_daemon.random.uniform", lambda _a, _b: 10.0)

    # 1st 429/WAF -> 900s (15m) + 10s jitter; unrelated showtimes stay unblocked
    w1 = daemon.record_rate_limit("145280219")
    assert w1 == 910
    assert daemon.cooldown_remaining("145280219") == 910
    assert daemon.cooldown_remaining("148737909") == 0

    # Once cooldown expires, consecutive failure count remains so repeated 429 escalates
    now[0] += 911.0
    assert daemon.cooldown_remaining("145280219") == 0
    w2 = daemon.record_rate_limit("145280219")
    assert w2 == 1810

    now[0] += 1811.0
    w3 = daemon.record_rate_limit("145280219")
    assert w3 == 3610

    # Retry-After larger than tier is respected
    now[0] += 3611.0
    w4 = daemon.record_rate_limit("145280219", retry_after_sec=3600)
    assert w4 == 3610

    # Healthy harvest resets backoff state cleanly
    daemon.record_success("145280219")
    assert daemon.cooldown_remaining("145280219") == 0
    assert daemon.record_rate_limit("145280219") == 910


def test_retains_last_known_watched_during_redis_outage(monkeypatch):
    daemon = _make_clean_daemon(monkeypatch)
    fake_redis = InMemoryRedis()
    fake_redis.hset("prime-seat:watchers:145280219", "E9", '{"alertId":"a1"}')
    daemon._redis_client = fake_redis

    # Initial healthy poll caches the active showtime
    assert daemon.get_watched_showtimes() == ["145280219"]
    assert daemon._redis_outage is False

    # Simulate sudden ConnectionResetError from Redis Cloud -> must retain 145280219!
    def _broken_keys(_pattern):
        raise ConnectionResetError("WinError 10054")

    monkeypatch.setattr(fake_redis, "keys", _broken_keys)
    assert daemon.get_watched_showtimes() == ["145280219"]
    assert daemon._redis_outage is True


def _seed_user_watchers(fake_redis: InMemoryRedis, showtime_id: str, user_id: str, topic: str, seat_keys):
    for sk in seat_keys:
        alert_id = f"alert_{user_id}_{showtime_id}_{sk}"
        fake_redis.set(
            f"prime-seat:alert:{alert_id}",
            json.dumps(
                {
                    "id": alert_id,
                    "userId": user_id,
                    "showtimeId": showtime_id,
                    "seatKey": sk,
                    "row": sk[0],
                    "seatNumber": int(sk[1:]),
                    "status": "ARMED",
                    "topic": topic,
                }
            ),
        )
        fake_redis.set(f"prime-seat:watchers:{showtime_id}:{sk}", json.dumps([alert_id]))
        fake_redis.hset(
            f"prime-seat:watchers:{showtime_id}",
            sk,
            json.dumps({"alertId": alert_id, "topic": topic, "userId": user_id}),
        )


def test_adjacent_group_detection_respects_seatmap_aisle_gaps():
    from live_redis_daemon import find_adjacent_seat_groups, build_seat_highlight_notification

    # Simulate Row L with aisle gap between L8 and L9 (34px step inside bench, 220px aisle)
    parsed_seats = [
        {"row": "L", "number": n, "x": 700 - (n - 1) * 34 if n <= 8 else 700 - (n - 1) * 34 - 220}
        for n in range(1, 17)
    ] + [
        {"row": "F", "number": n, "x": 800 - (n - 1) * 34}
        for n in range(1, 25)
    ]

    # L8 & L9 are across the center aisle -> NOT adjacent!
    assert find_adjacent_seat_groups(["L8", "L9"], parsed_seats=parsed_seats) == []
    title_aisle, _, _ = build_seat_highlight_notification(
        "Avengers: Doomsday", ["L8", "L9"], ["L8", "L9"], parsed_seats=parsed_seats
    )
    assert "2 WATCHED SEATS OPEN: L8, L9" in title_aisle

    # L7, L8 are physically side-by-side AND F9-F12 is a group of 4 -> sorted largest group first
    runs = find_adjacent_seat_groups(["L7", "L8", "L9", "F9", "F10", "F11", "F12"], parsed_seats=parsed_seats)
    assert runs == [["F9", "F10", "F11", "F12"], ["L7", "L8"]]

    # Group of 10 adjacent seats
    ten_seats = [f"F{n}" for n in range(5, 15)]
    title_ten, msg_ten, _ = build_seat_highlight_notification(
        "Avengers: Doomsday", ten_seats, ten_seats, parsed_seats=parsed_seats
    )
    assert "GROUP OF 10 together open: F5-F14" in title_ten
    assert "F5-F14" in msg_ten


@pytest.mark.asyncio
async def test_singles_and_group_highlights_scattered_and_staggered_pair(monkeypatch):
    fake_redis = InMemoryRedis()
    showtime_id = "145280219"
    topic = "prime-seat-test-topic"
    _seed_user_watchers(fake_redis, showtime_id, "usr_patron", topic, ["E11", "G9", "H14", "F10", "F11"])

    daemon = _make_clean_daemon(monkeypatch)
    daemon._redis_client = fake_redis
    daemon.send_push_to_topic = AsyncMock()

    # 1. Three scattered seats cancel at once -> ONE consolidated push (not 3 spam pings!)
    await daemon.trigger_seat_alerts(
        showtime_id,
        ["E11", "G9", "H14"],
        "Avengers: Doomsday",
        f"https://www.amctheatres.com/showtimes/{showtime_id}/seats",
        current_occupied_set={"F10", "F11"},
    )
    assert daemon.send_push_to_topic.await_count == 1
    call_kwargs = daemon.send_push_to_topic.await_args.kwargs
    assert "3 WATCHED SEATS OPEN: E11, G9, H14" in call_kwargs["custom_title"]
    assert "Just Dropped: E11, G9, H14" in call_kwargs["custom_message"]

    # 2. F10 drops first while E11/G9/H14 were re-booked -> single + F10 open
    daemon.send_push_to_topic.reset_mock()
    # Mark E11/G9/H14 rebooked by updating status back to ARMED or keeping them occupied in current_occupied_set
    await daemon.trigger_seat_alerts(
        showtime_id,
        ["F10"],
        "Avengers: Doomsday",
        f"https://www.amctheatres.com/showtimes/{showtime_id}/seats",
        current_occupied_set={"E11", "G9", "H14", "F11"},
    )
    assert daemon.send_push_to_topic.await_count == 1
    single_kwargs = daemon.send_push_to_topic.await_args.kwargs
    assert "Seat Open: F10" in single_kwargs["custom_title"]
    assert "Date: Fri, Dec 18, 2026" in single_kwargs["custom_message"]
    assert "Showtime: 6:30 PM" in single_kwargs["custom_message"]

    # 3. Later cycle: F11 drops while F10 is STILL open -> upgrades to PAIR F10-F11!
    daemon.send_push_to_topic.reset_mock()
    await daemon.trigger_seat_alerts(
        showtime_id,
        ["F11"],
        "Avengers: Doomsday",
        f"https://www.amctheatres.com/showtimes/{showtime_id}/seats",
        current_occupied_set={"E11", "G9", "H14"},
        auditorium_name="Auditorium 11 (Dolby Cinema)",
    )
    assert daemon.send_push_to_topic.await_count == 1
    pair_kwargs = daemon.send_push_to_topic.await_args.kwargs
    assert "PAIR (2 together) open: F10-F11" in pair_kwargs["custom_title"]
    assert "Movie: Avengers: Doomsday" in pair_kwargs["custom_message"]
    assert "Date: Fri, Dec 18, 2026" in pair_kwargs["custom_message"]
    assert "Showtime: 6:30 PM" in pair_kwargs["custom_message"]
    assert "Location: AMC Tysons Corner 16 · Auditorium 11 (Dolby Cinema)" in pair_kwargs["custom_message"]
    assert "Just Dropped: F11" in pair_kwargs["custom_message"]


def test_filter_consecutive_runs_and_notification_formatting():
    from live_redis_daemon import (
        build_seat_highlight_notification,
        filter_consecutive_runs,
        normalize_alert_mode,
        normalize_min_group_size,
    )

    assert normalize_alert_mode(None) == "ANY_SEAT"
    assert normalize_alert_mode("CONSECUTIVE_GROUP") == "CONSECUTIVE_GROUP"
    assert normalize_min_group_size(None) == 2
    assert normalize_min_group_size(1) == 2
    assert normalize_min_group_size(4) == 4

    parsed_seats = [
        {"row": "L", "number": n, "x": 700 - (n - 1) * 34 if n <= 8 else 700 - (n - 1) * 34 - 220}
        for n in range(1, 17)
    ] + [
        {"row": "F", "number": n, "x": 800 - (n - 1) * 34}
        for n in range(1, 25)
    ]

    open_pool = ["L7", "L8", "L9", "F9", "F10", "F11", "F12"]
    assert filter_consecutive_runs(open_pool, min_group_size=2, parsed_seats=parsed_seats) == [
        ["F9", "F10", "F11", "F12"],
        ["L7", "L8"],
    ]
    assert filter_consecutive_runs(open_pool, min_group_size=3, parsed_seats=parsed_seats) == [
        ["F9", "F10", "F11", "F12"]
    ]
    assert filter_consecutive_runs(open_pool, min_group_size=5, parsed_seats=parsed_seats) == []

    title, msg, _ = build_seat_highlight_notification(
        "Avengers: Doomsday",
        ["F9", "F10", "F11", "F12"],
        open_pool,
        parsed_seats=parsed_seats,
        alert_mode="CONSECUTIVE_GROUP",
        min_group_size=3,
    )
    assert "CONSECUTIVE 3+ MATCH" in title
    assert "Consecutive Rule: 3+ seats side-by-side" in msg
    assert "L7-L8" not in msg


def _seed_consecutive_watchers(
    fake_redis: InMemoryRedis,
    showtime_id: str,
    user_id: str,
    topic: str,
    seat_keys,
    *,
    min_group_size: int = 2,
    group_id: str = "grp_test",
):
    for sk in seat_keys:
        alert_id = f"alert_{user_id}_{showtime_id}_{sk}"
        fake_redis.set(
            f"prime-seat:alert:{alert_id}",
            json.dumps(
                {
                    "id": alert_id,
                    "userId": user_id,
                    "showtimeId": showtime_id,
                    "seatKey": sk,
                    "row": sk[0],
                    "seatNumber": int(sk[1:]),
                    "status": "ARMED",
                    "topic": topic,
                    "alertMode": "CONSECUTIVE_GROUP",
                    "minGroupSize": min_group_size,
                    "groupId": group_id,
                }
            ),
        )
        fake_redis.set(f"prime-seat:watchers:{showtime_id}:{sk}", json.dumps([alert_id]))
        fake_redis.hset(
            f"prime-seat:watchers:{showtime_id}",
            sk,
            json.dumps(
                {
                    "alertId": alert_id,
                    "topic": topic,
                    "userId": user_id,
                    "alertMode": "CONSECUTIVE_GROUP",
                    "minGroupSize": min_group_size,
                    "groupId": group_id,
                }
            ),
        )


@pytest.mark.asyncio
async def test_consecutive_group_daemon_suppresses_singles_aisles_and_rearms_broken_runs(monkeypatch):
    fake_redis = InMemoryRedis()
    showtime_id = "145280219"
    topic = "prime-seat-test-topic"
    _seed_consecutive_watchers(
        fake_redis,
        showtime_id,
        "usr_group",
        topic,
        ["E8", "E9", "E10", "L8", "L9"],
        min_group_size=2,
        group_id="grp_main",
    )

    parsed_seats = [
        {"row": "E", "number": n, "x": 800 - (n - 1) * 34} for n in range(1, 25)
    ] + [
        {"row": "L", "number": n, "x": 700 - (n - 1) * 34 if n <= 8 else 700 - (n - 1) * 34 - 220}
        for n in range(1, 17)
    ]

    daemon = _make_clean_daemon(monkeypatch)
    daemon._redis_client = fake_redis
    daemon.send_push_to_topic = AsyncMock()

    # 1. E8 drops alone -> suppressed! Stays ARMED, watcher stays active, 0 pushes
    await daemon.trigger_seat_alerts(
        showtime_id,
        ["E8"],
        "Avengers: Doomsday",
        f"https://www.amctheatres.com/showtimes/{showtime_id}/seats",
        parsed_seats=parsed_seats,
        current_occupied_set={"E9", "E10", "L8", "L9"},
    )
    assert daemon.send_push_to_topic.await_count == 0
    assert json.loads(fake_redis.get(f"prime-seat:alert:alert_usr_group_{showtime_id}_E8"))["status"] == "ARMED"
    assert fake_redis.get(f"prime-seat:watchers:{showtime_id}:E8") is not None

    # 2. L8 and L9 drop across an aisle -> still suppressed!
    await daemon.trigger_seat_alerts(
        showtime_id,
        ["L8", "L9"],
        "Avengers: Doomsday",
        f"https://www.amctheatres.com/showtimes/{showtime_id}/seats",
        parsed_seats=parsed_seats,
        current_occupied_set={"E9", "E10"},
    )
    assert daemon.send_push_to_topic.await_count == 0

    # 3. E9 drops while E8 is still open -> triggers CONSECUTIVE 2+ MATCH (E8-E9), disarms E8 & E9
    await daemon.trigger_seat_alerts(
        showtime_id,
        ["E9"],
        "Avengers: Doomsday",
        f"https://www.amctheatres.com/showtimes/{showtime_id}/seats",
        parsed_seats=parsed_seats,
        current_occupied_set={"E10"},
    )
    assert daemon.send_push_to_topic.await_count == 1
    kwargs = daemon.send_push_to_topic.await_args.kwargs
    assert "CONSECUTIVE 2+ MATCH" in kwargs["custom_title"]
    assert "E8-E9" in kwargs["custom_title"]
    assert json.loads(fake_redis.get(f"prime-seat:alert:alert_usr_group_{showtime_id}_E8"))["status"] == "DROPPED"
    assert json.loads(fake_redis.get(f"prime-seat:alert:alert_usr_group_{showtime_id}_E9"))["status"] == "DROPPED"
    assert fake_redis.get(f"prime-seat:watchers:{showtime_id}:E8") is None
    assert fake_redis.get(f"prime-seat:watchers:{showtime_id}:E9") is None

    # 4. E9 is re-booked while E8 stays open -> breaks the pair, so BOTH E9 and E8 re-arm!
    await daemon.rearm_occupied_alerts(showtime_id, {"E9", "E10"}, parsed_seats=parsed_seats)
    assert json.loads(fake_redis.get(f"prime-seat:alert:alert_usr_group_{showtime_id}_E9"))["status"] == "ARMED"
    assert json.loads(fake_redis.get(f"prime-seat:alert:alert_usr_group_{showtime_id}_E8"))["status"] == "ARMED"
    assert fake_redis.get(f"prime-seat:watchers:{showtime_id}:E8") is not None


@pytest.mark.asyncio
async def test_consecutive_group_min_size_3_suppresses_pair_and_triggers_on_triple(monkeypatch):
    fake_redis = InMemoryRedis()
    showtime_id = "145280219"
    topic = "prime-seat-test-topic"
    _seed_consecutive_watchers(
        fake_redis,
        showtime_id,
        "usr_triple",
        topic,
        ["F9", "F10", "F11"],
        min_group_size=3,
        group_id="grp_triple",
    )

    daemon = _make_clean_daemon(monkeypatch)
    daemon._redis_client = fake_redis
    daemon.send_push_to_topic = AsyncMock()

    # Pair F9+F10 opens while F11 stays occupied -> suppressed for minGroupSize=3
    await daemon.trigger_seat_alerts(
        showtime_id,
        ["F9", "F10"],
        "Avengers: Doomsday",
        f"https://www.amctheatres.com/showtimes/{showtime_id}/seats",
        current_occupied_set={"F11"},
    )
    assert daemon.send_push_to_topic.await_count == 0

    # F11 drops -> F9-F11 triple matches!
    await daemon.trigger_seat_alerts(
        showtime_id,
        ["F11"],
        "Avengers: Doomsday",
        f"https://www.amctheatres.com/showtimes/{showtime_id}/seats",
        current_occupied_set=set(),
    )
    assert daemon.send_push_to_topic.await_count == 1
    assert "CONSECUTIVE 3+ MATCH" in daemon.send_push_to_topic.await_args.kwargs["custom_title"]


