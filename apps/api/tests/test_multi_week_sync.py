"""
apps/api/tests/test_multi_week_sync.py
Unit tests for the autonomous multi-week schedule sync engine.
"""

import json
from datetime import date
from pathlib import Path
import pytest

from scraper.multi_week_sync import (
    RollingScheduleHarvester,
    map_format,
    merge_with_existing_schedule,
    parse_rating,
    parse_runtime,
    parse_time_str,
    publish_schedule_to_redis,
    resolve_auditorium_assignment,
    slugify,
)


def test_slugify():
    assert slugify("The Hunger Games: Sunrise on the Reaping") == "the-hunger-games-sunrise-on-the-reaping"
    assert slugify("Dune: Part Three (2026)") == "dune-part-three-2026"
    assert slugify("Ghost Soldier") == "ghost-soldier"


def test_parse_time_str():
    assert parse_time_str("12:40pm UP TO 15% OFF") == "12:40 PM"
    assert parse_time_str("1:35pm") == "1:35 PM"
    assert parse_time_str("8:05pm\nUP TO 15% OFF") == "8:05 PM"
    assert parse_time_str("10:00am") == "10:00 AM"


def test_parse_runtime():
    assert parse_runtime("2 HR 38 MIN") == 158
    assert parse_runtime("1 HR 30 MIN") == 90
    assert parse_runtime("2 HR 0 MIN") == 120
    assert parse_runtime("N/A") == 120


def test_parse_rating():
    assert parse_rating("PG13") == "PG-13"
    assert parse_rating("PG-13") == "PG-13"
    assert parse_rating("R") == "R"
    assert parse_rating("PG") == "PG"
    assert parse_rating("G") == "G"
    assert parse_rating("NC17") == "NC-17"


def test_map_format():
    assert map_format("IMAX with Laser at AMC: EXTRAORDINARY AWAITS") == "IMAX_LASER"
    assert map_format("Dolby Cinema at AMC: COMPLETELY CAPTIVATING") == "DOLBY_CINEMA"
    assert map_format("4DX at AMC: Feel it in 4DX") == "4DX"
    assert map_format("PRIME at AMC: PERCEIVE THE POWER") == "PRIME"
    assert map_format("RealD 3D: PREMIUM 3D EXPERIENCE") == "REALD_3D"
    assert map_format("Laser at AMC: PICTURE A BETTER WORLD") == "LASER"


def test_resolve_auditorium_assignment():
    aud_id, name, cap = resolve_auditorium_assignment("IMAX_LASER", "12:40 PM", [])
    assert aud_id == "tysons-aud-3-imax"
    assert cap == 350

    dolby_seen = []
    aud_id_1, _, cap_1 = resolve_auditorium_assignment("DOLBY_CINEMA", "1:35 PM", dolby_seen)
    assert aud_id_1 == "tysons-aud-11-dolby"
    assert cap_1 == 262

    # Second concurrent Dolby screening at 1:35 PM routes to Aud 9
    aud_id_2, _, cap_2 = resolve_auditorium_assignment("DOLBY_CINEMA", "1:35 PM", dolby_seen)
    assert aud_id_2 == "tysons-aud-9-dolby"
    assert cap_2 == 161

    aud_id_4dx, _, cap_4dx = resolve_auditorium_assignment("4DX", "2:20 PM", [])
    assert aud_id_4dx == "tysons-aud-2-4dx"
    assert cap_4dx == 125


def test_tysons_schedule_db_integrity():
    db_path = (
        Path(__file__).resolve().parents[3]
        / "apps"
        / "web"
        / "src"
        / "data"
        / "tysons_schedule_db.json"
    )
    assert db_path.exists(), f"Database file {db_path} should exist"

    with open(db_path, "r", encoding="utf-8") as f:
        db = json.load(f)

    assert db["theatreId"] == "amc-tysons-corner-16"
    assert db["totalDates"] >= 35
    assert db["totalShowtimes"] >= 1000
    assert len(db["movies"]) >= 20

    # Verify Hunger Games is present
    hg = [m for m in db["movies"] if "hunger-games" in m["id"]]
    assert len(hg) > 0

    # The rolling sync drops past dates, so check the window's shape instead of fixed calendar days:
    # every synced date carries showtimes, and each showtime is filed under its own date.
    assert len(db["dates"]) >= 35
    for date_key, showtimes in db["dates"].items():
        assert len(showtimes) > 0, f"{date_key} has no showtimes"
        assert all(s["date"] == date_key for s in showtimes), f"{date_key} has misfiled showtimes"


@pytest.mark.asyncio
async def test_sync_and_save_preserves_existing_db_when_harvest_is_empty(tmp_path: Path):
    output_file = tmp_path / "tysons_schedule_db.json"
    existing_payload = {
        "lastUpdated": "2026-12-15T12:00:00+00:00",
        "theatreId": "amc-tysons-corner-16",
        "startDate": "2026-12-24",
        "endDate": "2026-12-24",
        "totalDates": 1,
        "totalShowtimes": 1,
        "movies": [{"id": "dune-part-three", "title": "Dune: Part Three"}],
        "dates": {
            "2026-12-24": [
                {"id": "146117919", "movieId": "dune-part-three", "date": "2026-12-24"}
            ]
        },
    }
    output_file.write_text(json.dumps(existing_payload), encoding="utf-8")

    harvester = RollingScheduleHarvester()

    async def empty_harvest(*args, **kwargs):
        return {
            "lastUpdated": "2026-12-17T11:00:00+00:00",
            "theatreId": "amc-tysons-corner-16",
            "startDate": "2026-12-24",
            "endDate": "2026-12-24",
            "totalDates": 1,
            "totalShowtimes": 0,
            "movies": [],
            "dates": {"2026-12-24": []},
        }

    harvester.harvest_rolling_horizon = empty_harvest  # type: ignore[method-assign]
    result = await harvester.sync_and_save(
        start_date=date(2026, 12, 24),
        horizon_days=1,
        output_path=output_file,
    )

    persisted = json.loads(output_file.read_text(encoding="utf-8"))
    assert persisted["totalShowtimes"] == 1
    assert len(persisted["dates"]["2026-12-24"]) == 1
    assert result["totalShowtimes"] == 1


def test_merge_with_existing_schedule_preserves_partial_failed_dates():
    existing = {
        "movies": [{"id": "m1", "title": "Movie 1"}],
        "dates": {
            "2026-12-24": [{"id": "s1", "movieId": "m1", "date": "2026-12-24"}],
            "2026-12-25": [{"id": "s2", "movieId": "m1", "date": "2026-12-25"}],
        },
    }
    new_partial = {
        "lastUpdated": "2026-12-17T11:00:00+00:00",
        "totalShowtimes": 1,
        "movies": [{"id": "m2", "title": "Movie 2"}],
        "dates": {
            "2026-12-24": [{"id": "s3", "movieId": "m2", "date": "2026-12-24"}],
            "2026-12-25": [],
        },
    }
    merged, should_write = merge_with_existing_schedule(new_partial, existing)
    assert should_write is True
    assert merged["totalShowtimes"] == 2
    assert merged["dates"]["2026-12-24"][0]["id"] == "s3"
    assert merged["dates"]["2026-12-25"][0]["id"] == "s2"
    assert {m["id"] for m in merged["movies"]} == {"m1", "m2"}


def test_publish_schedule_to_redis_writes_per_date_and_meta_keys():
    stored: dict[str, str] = {}

    class FakeRedis:
        def set(self, key: str, value: str, ex: int | None = None):
            stored[key] = value
            return True

    db = {
        "lastUpdated": "2026-12-17T11:00:00+00:00",
        "theatreId": "amc-tysons-corner-16",
        "startDate": "2026-12-24",
        "endDate": "2026-12-24",
        "totalDates": 1,
        "totalShowtimes": 1,
        "movies": [{"id": "m1", "title": "Movie 1"}, {"id": "m2", "title": "Unused"}],
        "dates": {"2026-12-24": [{"id": "s1", "movieId": "m1", "date": "2026-12-24"}]},
    }
    count = publish_schedule_to_redis(db, redis_client=FakeRedis())
    assert count == 1
    assert "prime-seat:schedule:date:2026-12-24" in stored
    assert "prime-seat:schedule:meta" in stored
    date_payload = json.loads(stored["prime-seat:schedule:date:2026-12-24"])
    assert [m["id"] for m in date_payload["movies"]] == ["m1"]
    assert date_payload["showtimes"][0]["id"] == "s1"
