"""
apps/api/src/scraper/live_redis_daemon.py
Autonomous real-time scraping daemon for PrimeSeat.
Continuously monitors high-demand AMC Tysons Corner 16 showtimes using
stealth Playwright, captures live patron bookings directly from AMC's DOM,
and publishes real-time seat states to Upstash Redis (Serverless KV) & local cache.
Also dispatches instant mobile alerts via ntfy.sh when occupied seats drop.
"""

import argparse
import asyncio
import json
import logging
import os
import random
import re
import signal
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple

import httpx
import redis

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    datefmt="%H:%M:%S",
)
# Silence per-request HTTP INFO noise (keep warnings/errors visible)
logging.getLogger("httpx").setLevel(logging.WARNING)
logging.getLogger("httpcore").setLevel(logging.WARNING)
logger = logging.getLogger("LiveRedisDaemon")

# Paths
REPO_ROOT = Path(__file__).resolve().parents[4]
WEB_DATA_DIR = REPO_ROOT / "apps" / "web" / "src" / "data"
SNAPSHOTS_PATH = WEB_DATA_DIR / "live_seat_snapshots.json"
SCHEDULE_DB_PATH = WEB_DATA_DIR / "tysons_schedule_db.json"
ENV_LOCAL_PATH = REPO_ROOT / "apps" / "web" / ".env.local"

# Add scraper path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from redis_bridge import create_redis_client_from_env, resolve_redis_config
from scraper.stealth_engine import StealthBrowserSession, StealthBrowserConfig


def find_showtime_meta(showtime_id: str) -> Optional[Dict[str, Any]]:
    """Looks up showtime metadata in tysons_schedule_db.json."""
    if SCHEDULE_DB_PATH.exists():
        try:
            with open(SCHEDULE_DB_PATH, "r", encoding="utf-8") as f:
                db = json.load(f)
            dates = db.get("dates", {})
            for d, list_st in dates.items():
                for st in list_st:
                    if str(st.get("id")) == str(showtime_id):
                        return st
        except Exception:
            pass
    return None


def load_env_local() -> Dict[str, str]:
    """Loads environment variables from apps/web/.env.local if present."""
    env_vars = {}
    if ENV_LOCAL_PATH.exists():
        with open(ENV_LOCAL_PATH, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    k, v = line.split("=", 1)
                    env_vars[k.strip()] = v.strip().strip("'\"")
    return env_vars


_SEAT_KEY_RE = re.compile(r"^([A-Za-z]+)-?(\d+)$")


def parse_seat_key(seat_key: str) -> Optional[Tuple[str, int]]:
    """Parses seat keys like 'F10' or 'F-10' into canonical (row, seat_number)."""
    match = _SEAT_KEY_RE.match(str(seat_key or "").strip().upper())
    if not match:
        return None
    return match.group(1), int(match.group(2))


def normalize_seat_key(seat_key: str) -> str:
    """Returns canonical seat key like 'F10' without dashes."""
    parsed = parse_seat_key(seat_key)
    if parsed:
        return f"{parsed[0]}{parsed[1]}"
    return str(seat_key or "").replace("-", "").strip().upper()


def sort_seat_keys(seat_keys: Iterable[str]) -> List[str]:
    """Deduplicates and sorts seat keys naturally by (row, seat_number)."""
    seen: Set[str] = set()
    parsed_items: List[Tuple[Tuple[int, str, int], str]] = []
    for raw in seat_keys:
        norm = normalize_seat_key(raw)
        if not norm or norm in seen:
            continue
        seen.add(norm)
        parsed = parse_seat_key(norm)
        if parsed:
            parsed_items.append(((0, parsed[0], parsed[1]), norm))
        else:
            parsed_items.append(((1, norm, 0), norm))
    parsed_items.sort(key=lambda item: item[0])
    return [item[1] for item in parsed_items]


def _compute_typical_seat_dx(row_seats_map: Dict[str, List[Dict[str, Any]]]) -> float:
    """Computes median horizontal pixel spacing between consecutive adjacent seats."""
    gaps: List[float] = []
    for seats in row_seats_map.values():
        for idx in range(len(seats) - 1):
            a, b = seats[idx], seats[idx + 1]
            if abs(int(b["number"]) - int(a["number"])) != 1:
                continue
            xa = float(a.get("x") or 0)
            xb = float(b.get("x") or 0)
            dx = abs(xb - xa)
            if dx > 0:
                gaps.append(dx)
    if not gaps:
        return 0.0
    gaps.sort()
    return gaps[len(gaps) // 2]


def find_adjacent_seat_groups(
    open_seat_keys: Iterable[str],
    parsed_seats: Optional[List[Dict[str, Any]]] = None,
) -> List[List[str]]:
    """
    Groups open watched seats into maximal physically side-by-side runs (length >= 2)
    within each row, respecting seatmap gaps and aisles when DOM layout is provided.
    Sorted largest group first.
    """
    open_set = {normalize_seat_key(k) for k in open_seat_keys if normalize_seat_key(k)}
    if len(open_set) < 2:
        return []

    runs: List[List[str]] = []

    if parsed_seats:
        row_seats_map: Dict[str, List[Dict[str, Any]]] = {}
        for seat in parsed_seats:
            row = str(seat.get("row") or "").strip().upper()
            try:
                num = int(seat.get("number"))
            except (TypeError, ValueError):
                continue
            if not row:
                continue
            row_seats_map.setdefault(row, []).append({**seat, "row": row, "number": num})

        for row in row_seats_map:
            row_seats_map[row].sort(key=lambda s: int(s["number"]))

        typical_dx = _compute_typical_seat_dx(row_seats_map)
        max_adj_dx = typical_dx * 1.65 if typical_dx > 0 else None

        for row in sorted(row_seats_map.keys()):
            seats = row_seats_map[row]
            current_run: List[str] = []
            prev_idx = -10
            prev_seat: Optional[Dict[str, Any]] = None

            for idx, seat in enumerate(seats):
                key = f"{row}{seat['number']}"
                if key not in open_set:
                    if len(current_run) >= 2:
                        runs.append(current_run)
                    current_run = []
                    continue

                can_extend = False
                if current_run and prev_seat is not None and idx == prev_idx + 1:
                    if max_adj_dx is not None:
                        dx = abs(float(seat.get("x") or 0) - float(prev_seat.get("x") or 0))
                        can_extend = dx <= max_adj_dx
                    else:
                        can_extend = abs(int(seat["number"]) - int(prev_seat["number"])) == 1

                if can_extend:
                    current_run.append(key)
                else:
                    if len(current_run) >= 2:
                        runs.append(current_run)
                    current_run = [key]

                prev_idx = idx
                prev_seat = seat

            if len(current_run) >= 2:
                runs.append(current_run)
    else:
        by_row: Dict[str, List[int]] = {}
        for key in open_set:
            parsed = parse_seat_key(key)
            if parsed:
                by_row.setdefault(parsed[0], []).append(parsed[1])

        for row in sorted(by_row.keys()):
            nums = sorted(set(by_row[row]))
            current_run = []
            prev_num: Optional[int] = None
            for num in nums:
                key = f"{row}{num}"
                if current_run and prev_num is not None and num == prev_num + 1:
                    current_run.append(key)
                else:
                    if len(current_run) >= 2:
                        runs.append(current_run)
                    current_run = [key]
                prev_num = num
            if len(current_run) >= 2:
                runs.append(current_run)

    runs.sort(key=lambda r: (-len(r), parse_seat_key(r[0]) or ("Z", 9999)))
    return runs


def normalize_alert_mode(mode: Any) -> str:
    """Normalizes alert mode to CONSECUTIVE_GROUP or default ANY_SEAT."""
    if str(mode or "").strip().upper() == "CONSECUTIVE_GROUP":
        return "CONSECUTIVE_GROUP"
    return "ANY_SEAT"


def normalize_min_group_size(value: Any) -> int:
    """Normalizes minimum consecutive seat group size to an integer >= 2 (clamped 2..20)."""
    try:
        size = int(value)
    except (TypeError, ValueError):
        return 2
    if size < 2:
        return 2
    return min(20, size)


def filter_consecutive_runs(
    open_seat_keys: Iterable[str],
    min_group_size: int = 2,
    parsed_seats: Optional[List[Dict[str, Any]]] = None,
) -> List[List[str]]:
    """
    Returns physically adjacent seat runs of length >= min_group_size,
    preserving DOM coordinate / aisle-gap filtering when parsed_seats is supplied.
    """
    min_size = normalize_min_group_size(min_group_size)
    runs = find_adjacent_seat_groups(open_seat_keys, parsed_seats=parsed_seats)
    return [run for run in runs if len(run) >= min_size]


def format_seat_range(run: List[str]) -> str:
    """Formats a contiguous run like ['F9', 'F10', 'F11'] as 'F9-F11'."""
    if not run:
        return ""
    if len(run) == 1:
        return run[0]
    return f"{run[0]}-{run[-1]}"


def _describe_adjacent_group_size(count: int) -> str:
    if count == 2:
        return "PAIR (2 together)"
    if count <= 10:
        return f"GROUP OF {count} together"
    return f"BULK GROUP ({count} together)"


def format_showtime_date_label(raw_date: str) -> str:
    """Formats ISO YYYY-MM-DD showtime dates into human-readable 'Fri, Dec 18, 2026'."""
    val = str(raw_date or "").strip()
    if not val:
        return ""
    for fmt in ("%Y-%m-%d", "%B %d, %Y", "%b %d, %Y", "%m/%d/%Y"):
        try:
            dt = datetime.strptime(val, fmt)
            return f"{dt.strftime('%a, %b')} {dt.day}, {dt.year}"
        except ValueError:
            continue
    return val


def resolve_showtime_details(
    showtime_id: str,
    *,
    movie_title: str = "",
    show_date: str = "",
    show_time: str = "",
    location: str = "",
    auditorium_name: str = "",
    info_text: str = "",
    alert_records: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, str]:
    """
    Resolves Movie Title, Date, Time, and Location from local schedule DB, alert records,
    and harvested DOM metadata so every ntfy alert carries complete showtime context.
    """
    st_meta = find_showtime_meta(showtime_id) or {}
    alerts = alert_records or []

    resolved_movie = (movie_title or "").strip()
    if not resolved_movie or resolved_movie.lower() in {"select seats", "amc presentation", "showtime information", "movie", "feature movie"}:
        for rec in alerts:
            if rec.get("movieTitle") and str(rec.get("movieTitle")).lower() not in {"movie", "feature movie"}:
                resolved_movie = str(rec["movieTitle"]).strip()
                break
        if not resolved_movie and st_meta.get("movieTitle"):
            resolved_movie = str(st_meta["movieTitle"]).strip()
        elif not resolved_movie and st_meta.get("movieId"):
            resolved_movie = str(st_meta["movieId"]).replace("-", " ").title()
    resolved_movie = resolved_movie or "AMC Showtime"

    raw_date = (show_date or "").strip()
    if not raw_date:
        raw_date = str(st_meta.get("date") or "").strip()
    if not raw_date:
        for rec in alerts:
            if rec.get("showDate"):
                raw_date = str(rec["showDate"]).strip()
                break
    if not raw_date and info_text:
        m_date = re.search(
            r"\b(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}(?:,\s*\d{4})?\b",
            info_text,
            re.IGNORECASE,
        )
        if m_date:
            raw_date = m_date.group(0).strip()
    resolved_date = format_showtime_date_label(raw_date) or "Date TBD"

    resolved_time = (show_time or "").strip()
    if not resolved_time:
        resolved_time = str(st_meta.get("time") or "").strip()
    if not resolved_time:
        for rec in alerts:
            if rec.get("showtime"):
                resolved_time = str(rec["showtime"]).strip()
                break
    if not resolved_time and info_text:
        m_time = re.search(r"\b\d{1,2}:\d{2}\s*(?:AM|PM)\b", info_text, re.IGNORECASE)
        if m_time:
            resolved_time = m_time.group(0).upper().strip()
    resolved_time = resolved_time or "Time TBD"

    if (location or "").strip():
        resolved_location = location.strip()
    else:
        theatre = "AMC Tysons Corner 16"
        for rec in alerts:
            if rec.get("theatreName"):
                theatre = str(rec["theatreName"]).strip()
                break
        aud = (auditorium_name or "").strip()
        if not aud:
            for rec in alerts:
                if rec.get("auditoriumName"):
                    aud = str(rec["auditoriumName"]).strip()
                    break
        if not aud and st_meta.get("auditoriumName"):
            aud = str(st_meta["auditoriumName"]).strip()
        resolved_location = f"{theatre} · {aud}" if aud else theatre

    return {
        "movie_title": resolved_movie,
        "show_date": resolved_date,
        "show_time": resolved_time,
        "location": resolved_location,
    }


def build_seat_highlight_notification(
    movie_title: str,
    newly_dropped: List[str],
    open_pool: List[str],
    parsed_seats: Optional[List[Dict[str, Any]]] = None,
    max_highlight_count: int = 10,
    *,
    show_date: str = "",
    show_time: str = "",
    location: str = "AMC Tysons Corner 16",
    alert_mode: str = "ANY_SEAT",
    min_group_size: Optional[int] = None,
) -> Tuple[str, str, List[str]]:
    """
    Builds Singles + Group Highlights push payload:
      1. Single seat drop -> crisp classic single-seat drop alert
      2. Scattered 2..10+ open seats -> consolidated multi-seat alert
      3. Side-by-side 2..10+ adjacent seats -> priority pair/group banner
    When alert_mode == 'CONSECUTIVE_GROUP', filters runs by min_group_size and labels
    the consecutive-group rule clearly.
    """
    sorted_dropped = sort_seat_keys(newly_dropped)
    sorted_open = sort_seat_keys(open_pool or sorted_dropped)
    mode = normalize_alert_mode(alert_mode)
    min_size = normalize_min_group_size(min_group_size)
    adjacent_runs = (
        filter_consecutive_runs(sorted_open, min_group_size=min_size, parsed_seats=parsed_seats)
        if mode == "CONSECUTIVE_GROUP"
        else find_adjacent_seat_groups(sorted_open, parsed_seats=parsed_seats)
    )
    alerted_at = datetime.now(timezone.utc).strftime("%I:%M %p UTC")
    date_label = show_date or "Date TBD"
    time_label = show_time or "Time TBD"
    loc_label = location or "AMC Tysons Corner 16"

    if adjacent_runs:
        top = adjacent_runs[0]
        top_size = len(top)
        top_label = format_seat_range(top)
        kind = _describe_adjacent_group_size(top_size)
        extra_groups = len(adjacent_runs) - 1
        extra_suffix = (
            f" (+{extra_groups} more group{'s' if extra_groups > 1 else ''})" if extra_groups > 0 else ""
        )
        if mode == "CONSECUTIVE_GROUP":
            title = f"🔥 CONSECUTIVE {min_size}+ MATCH ({kind}): {top_label}{extra_suffix} — {movie_title}"
        else:
            title = f"🔥 {kind} open: {top_label}{extra_suffix} — {movie_title}"

        group_lines = [
            f"{format_seat_range(run)} ({_describe_adjacent_group_size(len(run))})"
            for run in adjacent_runs
        ]
        lines = [
            (
                f"🔥 CONSECUTIVE SEATS MATCH ({min_size}+ SIDE-BY-SIDE)!"
                if mode == "CONSECUTIVE_GROUP"
                else "🔥 SEATS OPEN TOGETHER (SIDE-BY-SIDE)!"
            ),
            "",
            f"Movie: {movie_title}",
            f"Date: {date_label}",
            f"Showtime: {time_label}",
            f"Location: {loc_label}",
        ]
        if mode == "CONSECUTIVE_GROUP":
            lines.append(f"Consecutive Rule: {min_size}+ seats side-by-side")
        lines.extend(
            [
                f"Side-by-Side Together: {', '.join(group_lines)}",
                f"Seats Opened ({len(sorted_open)}): {', '.join(sorted_open)}",
                f"Just Dropped: {', '.join(sorted_dropped)}",
                f"Alerted: {alerted_at}",
            ]
        )
        return title, "\n".join(lines), ["fire", "movie_camera", "tada"]

    if len(sorted_open) >= 2:
        count = len(sorted_open)
        count_label = f"{count}" if count <= max_highlight_count else f"{max_highlight_count}+ ({count})"
        preview = ", ".join(sorted_open[:6])
        if count > 6:
            preview = f"{preview} +{count - 6} more"
        title = f"🎯 {count_label} WATCHED SEATS OPEN: {preview} — {movie_title}"
        body = "\n".join(
            [
                f"🎯 {count} WATCHED SEATS OPEN (SEPARATE SPOTS)!",
                "",
                f"Movie: {movie_title}",
                f"Date: {date_label}",
                f"Showtime: {time_label}",
                f"Location: {loc_label}",
                f"Seats Opened ({count}): {', '.join(sorted_open)}",
                f"Just Dropped: {', '.join(sorted_dropped)}",
                f"Alerted: {alerted_at}",
            ]
        )
        return title, body, ["dart", "movie_camera", "bell"]

    seats_str = ", ".join(sorted_open or sorted_dropped)
    title = f"⚡ Seat Open: {seats_str} — {movie_title}"
    body = "\n".join(
        [
            "🚨 WATCHLIST SEAT OPENED!",
            "",
            f"Movie: {movie_title}",
            f"Date: {date_label}",
            f"Showtime: {time_label}",
            f"Location: {loc_label}",
            f"Seat Opened: {seats_str}",
            f"Alerted: {alerted_at}",
        ]
    )
    return title, body, ["movie_camera", "bell", "tada"]


class LiveRedisDaemon:
    COOLDOWN_TIERS_SEC = (900, 1800, 3600)  # 15m -> 30m -> 60m per-showtime 429 backoff
    MIN_INTER_SHOWTIME_DELAY_SEC = 10.0
    MAX_INTER_SHOWTIME_DELAY_SEC = 18.0

    def __init__(
        self,
        redis_url: Optional[str] = None,
        redis_token: Optional[str] = None,
        poll_interval: Optional[int] = None,
        ntfy_topic: str = "",
        target_showtimes: Optional[List[str]] = None,
        cdp_url: Optional[str] = None,
    ):
        env = load_env_local()
        self._env = env
        self.cdp_url = cdp_url or os.getenv("CHROME_CDP_URL") or env.get("CHROME_CDP_URL") or ""
        rest_url, rest_token, native_url = resolve_redis_config(
            redis_url=redis_url or "",
            rest_url="",
            rest_token=redis_token or "",
            env_vars=env,
        )
        self.rest_url = rest_url
        self.redis_token = rest_token
        self.native_redis_url = native_url
        # Prefer Upstash HTTPS REST (port 443) for banner & fallback, else native Redis URI
        self.redis_url = rest_url or native_url
        self.adaptive_mode = poll_interval is None
        self.poll_interval = int(poll_interval) if poll_interval is not None else 300
        self.ntfy_topic = (ntfy_topic or os.getenv("NTFY_TOPIC") or env.get("NTFY_TOPIC") or "prime-seat-alerts").strip()
        # Strictly monitor only explicitly requested showtimes (if passed via CLI) + active Redis alerts
        self.target_showtimes = list(target_showtimes) if target_showtimes else []

        self._redis_client: Optional[Any] = None
        self._redis_transport: str = "unconfigured"
        self._last_known_watched: List[str] = []
        self._redis_outage: bool = False
        if self._has_redis_config():
            self._connect_native_redis(initial=True)

        self.previous_occupied: Dict[str, Set[str]] = {}
        self.showtime_cooldowns: Dict[str, float] = {}
        self.consecutive_failures: Dict[str, int] = {}
        self.is_running = False
        self._session: Optional[StealthBrowserSession] = None
        self._http_client = httpx.AsyncClient(timeout=10.0)

    def _has_redis_config(self) -> bool:
        return bool((self.rest_url.startswith("http") and self.redis_token) or self.native_redis_url.startswith(("redis://", "rediss://")))

    def _connect_native_redis(self, initial: bool = False) -> bool:
        """Connects or reconnects Redis (Upstash HTTPS REST port 443 preferred, native fallback)."""
        if not self._has_redis_config():
            return False
        try:
            client, transport = create_redis_client_from_env(
                redis_url=self.native_redis_url,
                rest_url=self.rest_url,
                rest_token=self.redis_token,
                env_vars=self._env,
            )
            if client is None:
                return False
            self._redis_client = client
            self._redis_transport = transport
            self._redis_outage = False
            if initial:
                logger.info("⚡ Redis client connected via %s", transport)
            else:
                logger.info("⚡ Reconnected Redis client cleanly (%s).", transport)
            return True
        except Exception as exc:
            self._redis_outage = True
            if initial:
                logger.warning("Could not initialize Redis client: %s", exc)
            else:
                logger.warning("Redis reconnect failed: %s", exc)
            return False

    def cooldown_remaining(self, showtime_id: str) -> int:
        """Returns remaining 429/WAF cooldown seconds for a showtime, or 0 if clear."""
        deadline = self.showtime_cooldowns.get(showtime_id)
        if deadline is None:
            return 0
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            self.showtime_cooldowns.pop(showtime_id, None)
            return 0
        return int(round(remaining))

    def record_rate_limit(self, showtime_id: str, retry_after_sec: Optional[int] = None) -> int:
        """Applies exponential per-showtime cooldown backoff on 429/WAF block."""
        failures = self.consecutive_failures.get(showtime_id, 0) + 1
        self.consecutive_failures[showtime_id] = failures
        tier_idx = min(failures - 1, len(self.COOLDOWN_TIERS_SEC) - 1)
        base_wait = self.COOLDOWN_TIERS_SEC[tier_idx]
        if retry_after_sec is not None and retry_after_sec > 0:
            base_wait = max(base_wait, min(int(retry_after_sec), 3600))
        jitter = random.uniform(5.0, 25.0)
        total_wait = base_wait + jitter
        self.showtime_cooldowns[showtime_id] = time.monotonic() + total_wait
        return int(round(total_wait))

    def record_success(self, showtime_id: str) -> None:
        """Resets per-showtime backoff state after a healthy seatmap harvest."""
        self.consecutive_failures.pop(showtime_id, None)
        self.showtime_cooldowns.pop(showtime_id, None)

    @staticmethod
    def _parse_retry_after(header_val: Optional[str]) -> Optional[int]:
        """Parses numeric HTTP Retry-After header value into seconds."""
        if not header_val:
            return None
        val = header_val.strip()
        if val.isdigit():
            return int(val)
        return None

    @staticmethod
    def _hours_until_showtime(showtime_id: str) -> Optional[float]:
        """Returns approximate hours until showtime based on local schedule metadata."""
        meta = find_showtime_meta(showtime_id)
        if not meta:
            return None
        date_str = str(meta.get("date", "")).strip()
        time_str = str(meta.get("time", "")).strip()
        if not date_str or not time_str:
            return None
        for fmt in ("%Y-%m-%d %I:%M %p", "%Y-%m-%d %I:%M%p", "%Y-%m-%d %H:%M"):
            try:
                show_dt = datetime.strptime(f"{date_str} {time_str}", fmt)
                return (show_dt - datetime.now()).total_seconds() / 3600.0
            except ValueError:
                continue
        return None

    @staticmethod
    def _current_local_hour() -> int:
        """Returns current local hour (0-23) for quiet-hours pacing."""
        return datetime.now().hour

    def compute_cycle_sleep_seconds(self, active_showtime_ids: List[str]) -> int:
        """Computes adaptive jittered sleep duration between cycles based on alert count, horizon & time of day."""
        if not active_showtime_ids:
            return 30

        if not self.adaptive_mode:
            base = float(self.poll_interval)
        else:
            hours_list = [h for h in (self._hours_until_showtime(sid) for sid in active_showtime_ids) if h is not None]
            min_hours = min(hours_list) if hours_list else None
            if min_hours is not None and min_hours <= 3.0:
                base = 90.0
            elif min_hours is not None and min_hours <= 24.0:
                base = 120.0
            elif min_hours is not None and min_hours <= 72.0:
                base = 180.0
            elif min_hours is not None and min_hours <= 168.0:
                base = 300.0
            elif min_hours is not None:
                # Showtime > 7 days out: poll every ~12m (10-14m jittered) to protect IP quota for final 72h
                base = 720.0
            else:
                base = 300.0

            # Let IP rate-limit bucket drain completely during overnight low-cancellation hours (2 AM - 7 AM)
            local_hour = self._current_local_hour()
            if 2 <= local_hour < 7 and (min_hours is None or min_hours > 6.0):
                base = max(base, 600.0)

            # Spread traffic cleanly when monitoring 2-3 showtimes simultaneously
            extra_showtimes = max(0, len(active_showtime_ids) - 1)
            base += extra_showtimes * 30.0

        jitter_factor = random.uniform(0.85, 1.15)
        return max(30, int(round(base * jitter_factor)))

    def compute_inter_showtime_delay(self) -> float:
        """Returns randomized human-like delay (10-18s) between consecutive showtimes in a cycle."""
        return round(random.uniform(self.MIN_INTER_SHOWTIME_DELAY_SEC, self.MAX_INTER_SHOWTIME_DELAY_SEC), 2)

    def get_watched_showtimes(self) -> List[str]:
        """Discovers showtimes that currently have active or auto-rearmable alerts in Redis."""
        if not self._redis_client and self._has_redis_config():
            self._connect_native_redis(initial=False)

        watched: List[str] = []
        if self._redis_client:
            try:
                keys = self._redis_client.keys("prime-seat:watchers:*")
                for k in keys:
                    k_str = k.decode() if isinstance(k, bytes) else str(k)
                    parts = k_str.split(":")
                    if len(parts) < 3 or not parts[2].isdigit():
                        continue
                    sid = parts[2]
                    if sid in watched:
                        continue
                    # Confirm key actually has at least 1 active watcher
                    if len(parts) == 3:
                        if self._redis_client.hlen(k_str) > 0:
                            watched.append(sid)
                    else:
                        raw = self._redis_client.get(k_str)
                        if raw:
                            try:
                                items = json.loads(raw.decode() if isinstance(raw, bytes) else raw)
                                if isinstance(items, list) and len(items) > 0:
                                    watched.append(sid)
                            except Exception:
                                pass

                # Also keep monitoring showtimes with saved DROPPED alerts so they can auto-rearm if re-booked
                alert_keys = self._redis_client.keys("prime-seat:alert:*")
                if alert_keys:
                    # Only fetch alert records whose showtimeId isn't already in watched
                    keys_to_check = []
                    for ak in alert_keys:
                        ak_str = ak.decode() if isinstance(ak, bytes) else str(ak)
                        parts = ak_str.split("_")
                        # Standard format: prime-seat:alert:alert_<userId>_<showtimeId>_<seatKey>
                        # If showtimeId segment is already watched, skip extra fetch
                        if any(p.isdigit() and p in watched for p in parts):
                            continue
                        keys_to_check.append(ak_str)

                    if keys_to_check:
                        vals = self._redis_client.mget(keys_to_check)
                        for raw in vals:
                            if not raw:
                                continue
                            try:
                                alert_data = json.loads(raw.decode() if isinstance(raw, bytes) else raw)
                                sid = str(alert_data.get("showtimeId", ""))
                                status = alert_data.get("status", "ARMED")
                                if sid.isdigit() and status in ("ARMED", "DROPPED") and sid not in watched:
                                    watched.append(sid)
                            except Exception:
                                pass

                self._redis_outage = False
                self._last_known_watched = list(watched)
                return watched
            except Exception as exc:
                self._redis_outage = True
                logger.warning("⚠ Redis error in get_watched_showtimes: %s", exc)
                # Force fresh reconnect next cycle if connection reset/dropped
                self._connect_native_redis(initial=False)
                if self._last_known_watched:
                    logger.warning(
                        "⚠ Retaining last known active showtimes during Redis outage: %s",
                        ", ".join(self._last_known_watched),
                    )
                    return list(self._last_known_watched)
        elif self._last_known_watched:
            return list(self._last_known_watched)
        return watched

    def check_on_demand_queue(self) -> Optional[str]:
        """Pops the newest valid numeric showtime ID from the LIFO Redis scrape queue."""
        if not self._redis_client:
            return None
        try:
            # Prefer LPOP (newest click pushed via LPUSH), draining any stale non-numeric entries
            pop_fn = getattr(self._redis_client, "lpop", None) or self._redis_client.rpop
            for _ in range(10):
                item = pop_fn("prime-seat:scrape-queue")
                if not item:
                    break
                val = item.decode("utf-8") if isinstance(item, bytes) else str(item)
                val = val.strip()
                if val and val.isdigit():
                    return val
        except Exception as e:
            logger.debug("Scrape queue pop: %s", e)
        return None

    async def start(self) -> None:
        """Starts the autonomous daemon loop."""
        self.is_running = True
        monitored_label = (
            ", ".join(self.target_showtimes)
            if self.target_showtimes
            else "Active Redis Watchers Only (no background showtimes)"
        )
        interval_label = (
            "Adaptive (90s-300s <=7d / 720s >7d / 600s+ overnight + jitter, anti-429)"
            if self.adaptive_mode
            else f"{self.poll_interval} seconds (±15% jitter)"
        )
        logger.info("=" * 65)
        logger.info("⚡ PRIMESEAT LIVE SCRAPING & REDIS SYNC DAEMON STARTED")
        logger.info("=" * 65)
        logger.info("Monitored Showtimes : %s", monitored_label)
        logger.info("Poll Interval       : %s", interval_label)
        logger.info("Upstash Redis Bridge: %s", self.redis_url or "Not configured (Local dual-write active)")
        logger.info("Mobile Push Channel : https://ntfy.sh/%s", self.ntfy_topic)
        logger.info("=" * 65)

        config = StealthBrowserConfig(
            headless=True,
            timeout_ms=35000,
            cdp_url=self.cdp_url if self.cdp_url else None,
            block_heavy_assets=True,
        )
        self._session = StealthBrowserSession(config=config)
        await self._session.start()

        try:
            iteration = 0
            while self.is_running:
                iteration += 1
                logger.info("\n--- [Cycle #%d] Starting live AMC telemetry harvest ---", iteration)

                # 1. Process any urgent on-demand UI view requests once (do NOT keep scraping unless user sets an alert)
                urgent = self.check_on_demand_queue()
                if urgent:
                    rem = self.cooldown_remaining(urgent)
                    if rem > 0:
                        logger.info("⏸ Skipping on-demand showtime %s — 429/WAF cooldown active (%ds remaining)", urgent, rem)
                    else:
                        logger.info("⚡ URGENT ON-DEMAND SCRAPE REQUEST: Showtime %s", urgent)
                        try:
                            await self.sync_single_showtime(urgent)
                        except Exception as exc:
                            logger.error("Error on on-demand showtime %s: %s", urgent, exc)

                # 2. Build roster strictly from active armed/dropped alerts in Redis + any explicit CLI --showtimes
                watched = self.get_watched_showtimes()
                cycle_roster = list(watched)
                for sid in self.target_showtimes:
                    if sid not in cycle_roster:
                        cycle_roster.append(sid)

                # Prune stale occupancy baselines for showtimes no longer monitored
                stale_sids = [sid for sid in list(self.previous_occupied.keys()) if sid not in cycle_roster]
                for sid in stale_sids:
                    del self.previous_occupied[sid]

                if not cycle_roster:
                    if self._redis_outage:
                        logger.warning("⚠ Redis unreachable and no cached active alerts yet — retrying next cycle.")
                    else:
                        logger.info("No active alerts set in Redis — skipping AMC scrape this cycle.")

                scraped_in_cycle = 0
                for idx, showtime_id in enumerate(cycle_roster):
                    if not self.is_running:
                        break
                    rem = self.cooldown_remaining(showtime_id)
                    if rem > 0:
                        logger.info("⏸ Skipping showtime %s — 429/WAF cooldown active (%ds remaining)", showtime_id, rem)
                        continue

                    if scraped_in_cycle > 0:
                        delay = self.compute_inter_showtime_delay()
                        logger.info("⏳ Spacing next showtime request by %.1fs...", delay)
                        await asyncio.sleep(delay)

                    try:
                        await self.sync_single_showtime(showtime_id)
                        scraped_in_cycle += 1
                    except Exception as exc:
                        logger.error("Error harvesting showtime %s: %s", showtime_id, exc)

                    # Check urgent queue between showtimes
                    urgent = self.check_on_demand_queue()
                    if urgent:
                        rem_u = self.cooldown_remaining(urgent)
                        if rem_u > 0:
                            logger.info("⏸ Skipping on-demand showtime %s — cooldown active (%ds remaining)", urgent, rem_u)
                        else:
                            await asyncio.sleep(self.compute_inter_showtime_delay())
                            try:
                                await self.sync_single_showtime(urgent)
                            except Exception as exc:
                                logger.error("Error on on-demand showtime %s: %s", urgent, exc)

                sleep_secs = self.compute_cycle_sleep_seconds(cycle_roster)
                heartbeat_ttl = max(300, sleep_secs + 120)

                # Send daemon heartbeat
                await self.publish_heartbeat(ttl_seconds=heartbeat_ttl, interval_seconds=sleep_secs)

                logger.info("--- [Cycle #%d complete] Sleeping for %ds ---", iteration, sleep_secs)
                queue_poll_every = 8 if cycle_roster else 10
                for sleep_idx in range(sleep_secs):
                    if not self.is_running:
                        break
                    # Throttle on-demand queue checks during sleep to conserve Upstash REST quota
                    if sleep_idx > 0 and sleep_idx % queue_poll_every == 0:
                        urgent = self.check_on_demand_queue()
                        if urgent:
                            rem_u = self.cooldown_remaining(urgent)
                            if rem_u > 0:
                                logger.info("⏸ Skipping on-demand showtime %s during sleep — cooldown active (%ds remaining)", urgent, rem_u)
                            else:
                                logger.info("⚡ URGENT ON-DEMAND SCRAPE REQUEST DURING SLEEP: Showtime %s", urgent)
                                try:
                                    await self.sync_single_showtime(urgent)
                                except Exception as exc:
                                    logger.error("Error on on-demand showtime %s: %s", urgent, exc)
                    await asyncio.sleep(1.0)

        finally:
            await self.shutdown()

    async def sync_single_showtime(self, showtime_id: str) -> None:
        """Extracts live seat occupancy directly from AMC DOM for a showtime."""
        url = f"https://www.amctheatres.com/showtimes/{showtime_id}/seats"
        logger.info("Inspecting live AMC seatmap: %s", url)

        page = await self._session.new_page()
        had_error = False
        try:
            resp = await page.goto(url, wait_until="domcontentloaded", timeout=30000)

            # Fail closed immediately on HTTP rate limits or server/WAF blocks
            if resp is not None and resp.status in (429, 403, 503):
                retry_after = None
                try:
                    retry_after = self._parse_retry_after(resp.headers.get("retry-after"))
                except Exception:
                    pass
                wait_s = self.record_rate_limit(showtime_id, retry_after_sec=retry_after)
                logger.warning(
                    "⚠ AMC HTTP %s on showtime %s — fail-closed cooldown for %ds (~%dm)",
                    resp.status,
                    showtime_id,
                    wait_s,
                    max(1, round(wait_s / 60)),
                )
                had_error = True
                return

            is_waf, waf_reason = await self._session.detect_waf_challenge(page)
            if is_waf:
                wait_s = self.record_rate_limit(showtime_id)
                logger.warning(
                    "⚠ Cloudflare/WAF gate on showtime %s (%s) — fail-closed cooldown for %ds (~%dm)",
                    showtime_id,
                    waf_reason or "challenge detected",
                    wait_s,
                    max(1, round(wait_s / 60)),
                )
                had_error = True
                return

            # Wait dynamically for React seat map hydration instead of a fixed blind sleep
            try:
                await page.wait_for_selector(
                    "div[aria-label='Seat Selection Map'], input[type='checkbox'][aria-label]",
                    timeout=10000,
                )
                await asyncio.sleep(0.5)
            except Exception:
                pass

            harvested = await page.evaluate("""() => {
                const map = document.querySelector("div[aria-label='Seat Selection Map']");
                const inputs = map ? Array.from(map.querySelectorAll('input')) : Array.from(document.querySelectorAll('input[type="checkbox"][aria-label]'));
                
                let movieTitle = '';
                const titleSelectors = [
                    '[class*="ShowtimeInformation-movie"]',
                    '[class*="movieTitle"]',
                    '[data-testid="movie-title"]',
                    'h1',
                    'h2',
                    'h3'
                ];
                for (const sel of titleSelectors) {
                    const el = document.querySelector(sel);
                    if (el && el.innerText.trim() && !el.innerText.trim().toLowerCase().includes('select seat')) {
                        movieTitle = el.innerText.trim();
                        break;
                    }
                }
                
                const infoEl = document.querySelector('[class*="ShowtimeInformation"], [class*="showtimeInfo"]');
                const infoText = infoEl ? infoEl.innerText : '';
                
                // Auto-detect auditorium number from DOM or script tags
                const fullText = (infoText + ' ' + (document.body ? document.body.innerText : '')).slice(0, 4000);
                let detectedAud = null;
                const audMatch = fullText.match(/\\b(?:Auditorium|Aud|Screen)\\s*#?\\s*(\\d+)\\b/i);
                if (audMatch) {
                    detectedAud = parseInt(audMatch[1], 10);
                }
                
                if (!detectedAud) {
                    const scripts = Array.from(document.querySelectorAll('script:not([src])'));
                    for (const s of scripts) {
                        const m = s.innerText.match(/"(?:auditoriumNumber|screenNumber|auditorium|screen)"\\s*:\\s*"?(\\d+)"?/i);
                        if (m) {
                            detectedAud = parseInt(m[1], 10);
                            break;
                        }
                    }
                }
                
                const rawInputs = inputs.map(el => {
                    const label = el.closest('label');
                    const aria = (el.getAttribute('aria-label') || (label ? label.getAttribute('aria-label') : '') || '').trim();
                    const name = el.getAttribute('name') || '';
                    const cls = ((el.className || '') + ' ' + (label ? (label.className || '') : '')).toLowerCase();
                    const disabled = (
                        el.disabled ||
                        el.getAttribute('aria-disabled') === 'true' ||
                        cls.includes('disabled') ||
                        cls.includes('unavailable') ||
                        cls.includes('occupied') ||
                        cls.includes('reserved') ||
                        cls.includes('sold')
                    );
                    const rect = el.getBoundingClientRect();
                    return {
                        name,
                        aria,
                        disabled: disabled || aria.toLowerCase().includes('occupied') || aria.toLowerCase().includes('unavailable'),
                        x: Math.round(rect.x),
                        y: Math.round(rect.y)
                    };
                });
                
                return {
                    movieTitle,
                    infoText,
                    detectedAud,
                    rawInputs
                };
            }""")

            raw_inputs = harvested.get("rawInputs", [])
            movie_title = harvested.get("movieTitle") or ""
            info_text = harvested.get("infoText", "")
            detected_aud = harvested.get("detectedAud")

            if not raw_inputs:
                is_waf, waf_reason = await self._session.detect_waf_challenge(page)
                wait_s = self.record_rate_limit(showtime_id)
                logger.warning(
                    "No seat nodes detected for showtime %s (%s) — backing off for %ds (~%dm)",
                    showtime_id,
                    waf_reason or "AMC Cloudflare Challenge or Ticketing Closed",
                    wait_s,
                    max(1, round(wait_s / 60)),
                )
                had_error = True
                return

            self.record_success(showtime_id)

            st_meta = find_showtime_meta(showtime_id)
            if not movie_title or movie_title.lower() in ["select seats", "amc presentation", "showtime information"]:
                if st_meta and st_meta.get("movieId"):
                    movie_title = st_meta.get("movieTitle") or st_meta.get("movieId").replace("-", " ").title()
                else:
                    movie_title = "AMC Presentation"

            # Infer format
            if st_meta and st_meta.get("format"):
                screen_format = st_meta.get("format")
            else:
                screen_format = "STANDARD"
                if "dolby" in info_text.lower() or "dolby" in movie_title.lower():
                    screen_format = "DOLBY_CINEMA"
                elif "imax" in info_text.lower():
                    screen_format = "IMAX_LASER"
                elif "prime" in info_text.lower():
                    screen_format = "PRIME"
                elif "3d" in info_text.lower():
                    screen_format = "REALD_3D"

            seat_pattern = re.compile(r"\b([A-Z]{1,2})[- ]?(\d+)\b")
            row_seat_pattern = re.compile(r"Row\s+([A-Z]{1,2})\s*,?\s*Seat\s+(\d+)", re.IGNORECASE)
            parsed_seats = []
            rows_found = set()
            occupied_keys = []
            available_keys = []

            for item in raw_inputs:
                aria = item.get("aria", "")
                name = item.get("name", "")
                m = seat_pattern.search(name) or row_seat_pattern.search(aria) or seat_pattern.search(aria)
                if not m:
                    continue
                row = m.group(1).upper()
                num = int(m.group(2))
                seat_key = f"{row}{num}"
                rows_found.add(row)

                is_occupied = item.get("disabled", False) or "occupied" in aria.lower()
                if is_occupied:
                    occupied_keys.append(seat_key)
                else:
                    available_keys.append(seat_key)

                seat_type = "Recliner"
                if "wheelchair" in aria.lower():
                    seat_type = "Wheelchair"
                elif "companion" in aria.lower():
                    seat_type = "Companion"

                parsed_seats.append({
                    "row": row,
                    "number": num,
                    "status": "OCCUPIED" if is_occupied else "AVAILABLE",
                    "seat_type": seat_type,
                    "x": item.get("x", 0),
                    "y": item.get("y", 0),
                })

            sorted_rows = sorted(rows_found)
            row_to_grid = {r: i for i, r in enumerate(sorted_rows)}

            # Group by row and center shorter rows on the widest row span (1 on right, higher numbers left)
            row_max = {}
            row_min = {}
            for s in parsed_seats:
                r = s["row"]
                row_max[r] = max(row_max.get(r, 0), s["number"])
                row_min[r] = min(row_min.get(r, s["number"]), s["number"])

            global_max_span = max(((row_max[r] - row_min[r] + 1) for r in row_max), default=1)

            for s in parsed_seats:
                r = s["row"]
                s["grid_row"] = row_to_grid[r]
                max_num = row_max.get(r, s["number"])
                row_span = max_num - row_min.get(r, s["number"]) + 1
                row_offset = max(0, (global_max_span - row_span) // 2)
                s["grid_col"] = row_offset + (max_num - s["number"])
                row_idx = s["grid_row"]
                total_r = len(sorted_rows)
                is_mid = (total_r >= 4) and (total_r * 0.25 <= row_idx <= total_r * 0.8)
                s["is_prime"] = is_mid and (5 <= s["number"] <= 18)

            total = len(parsed_seats)
            occupied_count = len(occupied_keys)
            available_count = len(available_keys)

            logger.info(
                "✓ Showtime %s (%s - %s): %d Total | %d Available | %d Occupied",
                showtime_id,
                movie_title,
                screen_format,
                total,
                available_count,
                occupied_count,
            )

            current_occupied_set = set(occupied_keys)

            # Resolve auditorium naming before alert dispatch so ntfy notifications include exact location
            # 1. Real DOM detected number takes top priority
            if detected_aud:
                auditorium_name = f"Auditorium {detected_aud} ({screen_format})"
            # 2. Exact physical capacity fingerprint (AMC Tysons architectural layout)
            elif total == 161:
                auditorium_name = "Auditorium 9 (Dolby Cinema)"
            elif total == 262:
                auditorium_name = "Auditorium 11 (Dolby Cinema)"
            elif total == 350:
                auditorium_name = "Auditorium 3 (IMAX with Laser)"
            elif total == 125:
                auditorium_name = "Auditorium 2 (4DX)"
            elif total == 180:
                auditorium_name = "Auditorium 1 (Prime)"
            elif total == 134 or total == 126:
                auditorium_name = "Auditorium 4 (Laser)"
            elif total == 104:
                auditorium_name = "Auditorium 6 (Laser)"
            elif total == 114:
                auditorium_name = "Auditorium 15 (Laser)"
            elif st_meta and st_meta.get("auditoriumName") and "auditorium" in st_meta["auditoriumName"].lower():
                auditorium_name = st_meta["auditoriumName"]
            else:
                auditorium_name = f"Auditorium ({screen_format} - {total} seats)"

            # Check for seat drops (tickets released back into inventory)
            if showtime_id in self.previous_occupied:
                prev_set = self.previous_occupied[showtime_id]
                dropped_seats = prev_set - current_occupied_set
                if dropped_seats:
                    logger.info("🚨 SEAT DROP DETECTED! Seats opened: %s", ", ".join(sorted(dropped_seats)))
                    # Only notify users who have active watchers registered for these specific seats
                    await self.trigger_seat_alerts(
                        showtime_id,
                        sorted(dropped_seats),
                        movie_title,
                        url,
                        parsed_seats=parsed_seats,
                        current_occupied_set=current_occupied_set,
                        auditorium_name=auditorium_name,
                        info_text=info_text,
                    )

            # Auto-rearm any DROPPED alerts whose seats have been re-booked (back to OCCUPIED)
            await self.rearm_occupied_alerts(showtime_id, current_occupied_set, parsed_seats=parsed_seats)

            self.previous_occupied[showtime_id] = current_occupied_set

            # Build canonical payload
            payload = {
                "showtimeId": showtime_id,
                "isLive": True,
                "source": "LIVE_REDIS_DAEMON",
                "movieTitle": movie_title,
                "screenFormat": screen_format,
                "auditoriumName": auditorium_name,
                "totalSeats": total,
                "occupiedSeats": occupied_count,
                "availableSeats": available_count,
                "occupiedSeatKeys": occupied_keys,
                "availableSeatKeys": available_keys,
                "seats": parsed_seats,
                "capturedAt": datetime.now(timezone.utc).isoformat(),
            }

            # 1. Publish to Redis if configured
            if self._redis_client or (self.redis_url and self.redis_token):
                await self.publish_to_redis(showtime_id, payload)

            # 2. Local Dual-Write to live_seat_snapshots.json
            self.update_local_snapshot(showtime_id, payload)

        except Exception:
            had_error = True
            raise
        finally:
            try:
                pages = page.context.pages if page.context else []
                # Keep sole tab warm across healthy cycles to reduce tab-churn & cold challenge triggers
                if had_error or len(pages) > 1:
                    await page.close()
            except Exception:
                pass

    async def publish_to_redis(self, showtime_id: str, payload: Dict[str, Any]) -> None:
        """Publishes the live seat state to Redis."""
        key = f"prime-seat:seats:{showtime_id}"
        body = json.dumps(payload)

        # 1. Unified Redis Client (Upstash HTTPS REST port 443 or native rediss://)
        if self._redis_client:
            try:
                self._redis_client.set(key, body, ex=7200)
                logger.info("⚡ Synced to Redis (%s): key='%s'", self._redis_transport, key)
                return
            except Exception as exc:
                logger.error("Redis set error: %s", exc)

        # 2. Upstash REST API
        if self.redis_url.startswith("http") and self.redis_token:
            try:
                url = f"{self.redis_url}/set/{key}"
                headers = {"Authorization": f"Bearer {self.redis_token}"}
                res = await self._http_client.post(
                    f"{url}?ex=7200",
                    headers=headers,
                    content=body,
                )
                if res.status_code == 200:
                    logger.info("⚡ Synced to Upstash Redis: key='%s'", key)
                else:
                    logger.warning("Upstash Redis response status %d: %s", res.status_code, res.text)
            except Exception as exc:
                logger.error("Failed to publish to Upstash Redis: %s", exc)

    async def publish_heartbeat(self, ttl_seconds: int = 360, interval_seconds: Optional[int] = None) -> None:
        """Publishes daemon heartbeat to Redis so frontend shows active status."""
        now_iso = datetime.now(timezone.utc).isoformat()
        body = json.dumps({
            "status": "ONLINE",
            "timestamp": now_iso,
            "interval": interval_seconds if interval_seconds is not None else self.poll_interval,
            "adaptive": self.adaptive_mode,
        })

        if self._redis_client:
            try:
                self._redis_client.set("prime-seat:meta:daemon_heartbeat", body, ex=ttl_seconds)
            except Exception:
                pass
        elif self.redis_url.startswith("http") and self.redis_token:
            try:
                url = f"{self.redis_url}/set/prime-seat:meta:daemon_heartbeat"
                headers = {"Authorization": f"Bearer {self.redis_token}"}
                await self._http_client.post(
                    f"{url}?ex={ttl_seconds}",
                    headers=headers,
                    content=body,
                )
            except Exception:
                pass

    def update_local_snapshot(self, showtime_id: str, payload: Dict[str, Any]) -> None:
        """Dual-writes to local live_seat_snapshots.json for instant offline zero-latency read."""
        try:
            snaps = {}
            if SNAPSHOTS_PATH.exists():
                with open(SNAPSHOTS_PATH, "r", encoding="utf-8") as f:
                    snaps = json.load(f)
            
            existing = snaps.get(showtime_id, {})
            # Merge with existing layout metadata (screenFormat, auditoriumName, etc.)
            merged = {
                **existing,
                **payload,
                "screenFormat": existing.get("screenFormat", "DOLBY_CINEMA" if "11" in showtime_id else "IMAX_LASER"),
                "auditoriumName": existing.get("auditoriumName", "AMC Tysons Corner 16"),
            }
            snaps[showtime_id] = merged
            
            with open(SNAPSHOTS_PATH, "w", encoding="utf-8") as f:
                json.dump(snaps, f, indent=2)
        except Exception as exc:
            logger.warning("Local dual-write error: %s", exc)

    async def dispatch_drop_notification(
        self, showtime_id: str, movie_title: str, dropped_seats: List[str], checkout_url: str
    ) -> None:
        """Sends instant push notification to iPhone & Apple Watch via ntfy.sh."""
        seats_str = ", ".join(dropped_seats)
        logger.info("📢 Dispatching push alert to ntfy.sh/%s for seats: %s", self.ntfy_topic, seats_str)
        try:
            body = (
                f"🚨 PRIME SEAT DROP ALERT!\n\n"
                f"Movie: {movie_title}\n"
                f"Seats Opened: {seats_str}\n"
                f"Location: AMC Tysons Corner 16\n"
                f"Time: {datetime.now(timezone.utc).strftime('%I:%M %p UTC')}"
            )
            # Post standardized JSON payload to ntfy relay for full Unicode support
            payload = {
                "topic": self.ntfy_topic,
                "title": f"⚡ AMC Seat Drop: {seats_str} Just Opened!",
                "message": body,
                "priority": 5,
                "tags": ["movie_camera", "bell", "tada"],
                "click": checkout_url,
                "actions": [
                    {
                        "action": "view",
                        "label": "🎟️ Book on AMC Now",
                        "url": checkout_url,
                    }
                ],
            }
            res = await self._http_client.post(
                "https://ntfy.sh",
                json=payload,
            )
            if res.status_code == 200:
                logger.info("✓ Push alert successfully delivered to https://ntfy.sh/%s", self.ntfy_topic)
            else:
                logger.warning("Push alert response: %d %s", res.status_code, res.text)
        except Exception as exc:
            logger.error("Failed to deliver push notification: %s", exc)

    async def send_push_to_topic(
        self,
        topic: str,
        movie_title: str,
        dropped_seats: List[str],
        checkout_url: str,
        *,
        custom_title: Optional[str] = None,
        custom_message: Optional[str] = None,
        tags: Optional[List[str]] = None,
    ) -> None:
        """Sends push notification to a specific ntfy topic."""
        seats_str = ", ".join(dropped_seats)
        payload = {
            "topic": topic,
            "title": custom_title or f"⚡ AMC Seat Drop: {seats_str} Just Opened!",
            "message": custom_message
            or (
                f"🚨 PRIME SEAT DROP ALERT!\n\n"
                f"Movie: {movie_title}\n"
                f"Seats Opened: {seats_str}\n"
                f"Location: AMC Tysons Corner 16\n"
                f"Time: {datetime.now(timezone.utc).strftime('%I:%M %p UTC')}"
            ),
            "priority": 5,
            "tags": tags or ["movie_camera", "bell", "tada"],
            "click": checkout_url,
            "actions": [{"action": "view", "label": "🎟️ Book on AMC Now", "url": checkout_url}],
        }
        try:
            await self._http_client.post("https://ntfy.sh", json=payload)
            logger.info("✓ Push alert delivered to watcher topic https://ntfy.sh/%s", topic)
        except Exception as exc:
            logger.error("Failed to deliver watcher push to %s: %s", topic, exc)

    def _load_user_showtime_alerts(
        self,
        showtime_id: str,
        user_id: str,
    ) -> List[Tuple[str, Dict[str, Any]]]:
        """Loads all alert records (key, dict) for a user and showtime from Redis."""
        if not self._redis_client:
            return []

        results: List[Tuple[str, Dict[str, Any]]] = []
        try:
            alert_keys: List[str] = []
            if user_id and hasattr(self._redis_client, "smembers"):
                ids = self._redis_client.smembers(f"prime-seat:user:{user_id}:alerts")
                if ids:
                    alert_keys = [
                        f"prime-seat:alert:{aid.decode() if isinstance(aid, bytes) else aid}"
                        for aid in sorted(ids)
                    ]

            if not alert_keys:
                raw_keys = self._redis_client.keys("prime-seat:alert:*")
                alert_keys = [k.decode() if isinstance(k, bytes) else str(k) for k in (raw_keys or [])]

            if not alert_keys:
                return []

            vals = self._redis_client.mget(alert_keys)
            for ak_str, raw in zip(alert_keys, vals):
                if not raw:
                    continue
                try:
                    data = json.loads(raw.decode() if isinstance(raw, bytes) else raw)
                except Exception:
                    continue
                if str(data.get("showtimeId", "")) != str(showtime_id):
                    continue
                if user_id and str(data.get("userId", "")) != str(user_id):
                    continue
                results.append((ak_str, data))
        except Exception as exc:
            logger.debug("User showtime alert load skipped: %s", exc)

        return results

    def _get_open_dropped_seats_for_user(
        self,
        showtime_id: str,
        user_id: str,
        current_occupied_set: Optional[Set[str]],
    ) -> List[str]:
        """
        Finds ANY_SEAT seats for this user/showtime that previously dropped (status='DROPPED')
        and remain currently available on AMC so staggered drops still highlight groups.
        """
        if not self._redis_client or current_occupied_set is None:
            return []

        norm_occupied = {normalize_seat_key(s) for s in current_occupied_set}
        open_seats: List[str] = []
        for _ak, data in self._load_user_showtime_alerts(showtime_id, user_id):
            if data.get("status") != "DROPPED":
                continue
            if normalize_alert_mode(data.get("alertMode")) != "ANY_SEAT":
                continue
            seat_raw = data.get("seatKey") or f"{data.get('row', '')}{data.get('seatNumber', '')}"
            norm_key = normalize_seat_key(str(seat_raw))
            if norm_key and norm_key not in norm_occupied:
                open_seats.append(norm_key)

        return sort_seat_keys(open_seats)

    def _disarm_seat_watcher(self, showtime_id: str, cand_key: str) -> None:
        """Removes per-seat and hash-map watcher keys for a seat key (clean and dashed forms)."""
        clean_key = cand_key.replace("-", "")
        variants = [clean_key]
        if len(clean_key) >= 2:
            variants.append(f"{clean_key[0]}-{clean_key[1:]}")
        for var in variants:
            self._redis_client.delete(f"prime-seat:watchers:{showtime_id}:{var}")
            self._redis_client.hdel(f"prime-seat:watchers:{showtime_id}", var)

    def _rearm_alert_record(self, showtime_id: str, ak_str: str, alert_data: Dict[str, Any]) -> Optional[str]:
        """Flips a DROPPED alert record back to ARMED and restores its Redis watcher indexes."""
        raw_seat_key = alert_data.get("seatKey") or f"{alert_data.get('row', '')}{alert_data.get('seatNumber', '')}"
        clean_seat_key = str(raw_seat_key).replace("-", "").strip()
        if not clean_seat_key:
            return None

        alert_id = alert_data.get("id") or ak_str.replace("prime-seat:alert:", "", 1)

        alert_data["status"] = "ARMED"
        alert_data.pop("triggeredAt", None)
        self._redis_client.set(ak_str, json.dumps(alert_data))

        watcher_list_key = f"prime-seat:watchers:{showtime_id}:{clean_seat_key}"
        watchers_raw = self._redis_client.get(watcher_list_key)
        watchers: List[str] = []
        if watchers_raw:
            try:
                parsed_w = json.loads(watchers_raw.decode() if isinstance(watchers_raw, bytes) else watchers_raw)
                if isinstance(parsed_w, list):
                    watchers = parsed_w
            except Exception:
                watchers = []
        if alert_id not in watchers:
            watchers.append(alert_id)
        self._redis_client.set(watcher_list_key, json.dumps(watchers))

        watcher_meta: Dict[str, Any] = {
            "alertId": alert_id,
            "topic": alert_data.get("topic") or self.ntfy_topic,
            "userId": alert_data.get("userId", ""),
            "alertMode": normalize_alert_mode(alert_data.get("alertMode")),
        }
        if alert_data.get("minGroupSize") is not None:
            watcher_meta["minGroupSize"] = normalize_min_group_size(alert_data.get("minGroupSize"))
        if alert_data.get("groupId"):
            watcher_meta["groupId"] = alert_data.get("groupId")

        self._redis_client.hset(
            f"prime-seat:watchers:{showtime_id}",
            clean_seat_key,
            json.dumps(watcher_meta),
        )
        return clean_seat_key

    async def trigger_seat_alerts(
        self,
        showtime_id: str,
        dropped_seats: List[str],
        movie_title: str,
        checkout_url: str,
        *,
        parsed_seats: Optional[List[Dict[str, Any]]] = None,
        current_occupied_set: Optional[Set[str]] = None,
        auditorium_name: str = "",
        info_text: str = "",
    ) -> None:
        """
        Evaluates dropped seats against active ARMED watchers in Redis:
          - ANY_SEAT alerts trigger immediately on single or scattered drops.
          - CONSECUTIVE_GROUP alerts stay ARMED and suppress notifications until a physically
            adjacent run of length >= minGroupSize is open simultaneously.
        """
        if not self._redis_client:
            return

        recipient_drops: Dict[Tuple[str, str], List[str]] = {}
        recipient_alert_records: Dict[Tuple[str, str], List[Dict[str, Any]]] = {}
        consecutive_drops: Dict[Tuple[str, str, str], List[Tuple[str, Dict[str, Any], str]]] = {}
        seen_alert_ids: Set[str] = set()

        for seat_key in dropped_seats:
            clean_key = seat_key.replace("-", "")
            candidates = [clean_key]
            if len(clean_key) >= 2:
                candidates.append(f"{clean_key[0]}-{clean_key[1:]}")

            for cand in candidates:
                try:
                    raw = self._redis_client.get(f"prime-seat:watchers:{showtime_id}:{cand}")
                    if not raw:
                        continue
                    alert_ids = json.loads(raw.decode() if isinstance(raw, bytes) else raw)
                    disarmed_any_seat = False
                    for alert_id in alert_ids:
                        if alert_id in seen_alert_ids:
                            continue
                        alert_raw = self._redis_client.get(f"prime-seat:alert:{alert_id}")
                        if not alert_raw:
                            continue
                        alert_data = json.loads(alert_raw.decode() if isinstance(alert_raw, bytes) else alert_raw)
                        if alert_data.get("status") == "DROPPED":
                            continue  # Already notified, do NOT notify again!
                        seen_alert_ids.add(alert_id)

                        user_id = str(alert_data.get("userId") or "")
                        user_topic = alert_data.get("topic") or self.ntfy_topic
                        mode = normalize_alert_mode(alert_data.get("alertMode"))

                        if mode == "CONSECUTIVE_GROUP":
                            group_id = str(alert_data.get("groupId") or "__default__")
                            consecutive_drops.setdefault(
                                (user_id, user_topic, group_id), []
                            ).append((alert_id, alert_data, normalize_seat_key(cand)))
                            continue

                        alert_data["status"] = "DROPPED"
                        alert_data["triggeredAt"] = datetime.now(timezone.utc).isoformat()
                        self._redis_client.set(f"prime-seat:alert:{alert_id}", json.dumps(alert_data))
                        logger.info("✓ Marked alert '%s' as DROPPED in Redis for seat %s", alert_id, cand)

                        bucket_key = (user_id, user_topic)
                        recipient_drops.setdefault(bucket_key, []).append(normalize_seat_key(cand))
                        recipient_alert_records.setdefault(bucket_key, []).append(alert_data)
                        disarmed_any_seat = True

                    # Disarm ANY_SEAT watcher key in Redis so subsequent cycles never re-trigger
                    if disarmed_any_seat:
                        self._redis_client.delete(f"prime-seat:watchers:{showtime_id}:{cand}")
                        self._redis_client.hdel(f"prime-seat:watchers:{showtime_id}", cand)
                        logger.info("✓ Disarmed watcher in Redis for seat %s in showtime %s", cand, showtime_id)
                except Exception as exc:
                    logger.warning("Error checking watchers for seat %s: %s", cand, exc)

        # 1. Dispatch ANY_SEAT notifications (existing default behavior)
        for (user_id, user_topic), newly_dropped_raw in recipient_drops.items():
            newly_dropped = sort_seat_keys(newly_dropped_raw)
            prior_open = self._get_open_dropped_seats_for_user(showtime_id, user_id, current_occupied_set)
            open_pool = sort_seat_keys(set(newly_dropped) | set(prior_open))
            details = resolve_showtime_details(
                showtime_id,
                movie_title=movie_title,
                auditorium_name=auditorium_name,
                info_text=info_text,
                alert_records=recipient_alert_records.get((user_id, user_topic), []),
            )
            title, message, tags = build_seat_highlight_notification(
                details["movie_title"],
                newly_dropped,
                open_pool,
                parsed_seats=parsed_seats,
                show_date=details["show_date"],
                show_time=details["show_time"],
                location=details["location"],
            )
            await self.send_push_to_topic(
                user_topic,
                details["movie_title"],
                newly_dropped,
                checkout_url,
                custom_title=title,
                custom_message=message,
                tags=tags,
            )

        # 2. Evaluate CONSECUTIVE_GROUP buckets strictly against minGroupSize + physical layout
        norm_occupied = (
            {normalize_seat_key(s) for s in current_occupied_set}
            if current_occupied_set is not None
            else None
        )

        for (user_id, user_topic, group_id), dropped_entries in consecutive_drops.items():
            user_alerts = self._load_user_showtime_alerts(showtime_id, user_id)
            group_records: List[Tuple[str, Dict[str, Any], str]] = []
            for ak_str, rec in user_alerts:
                if normalize_alert_mode(rec.get("alertMode")) != "CONSECUTIVE_GROUP":
                    continue
                rec_gid = str(rec.get("groupId") or "__default__")
                if rec_gid != group_id:
                    continue
                if rec.get("status") != "ARMED":
                    continue
                seat_raw = rec.get("seatKey") or f"{rec.get('row', '')}{rec.get('seatNumber', '')}"
                norm_key = normalize_seat_key(str(seat_raw))
                if norm_key:
                    group_records.append((ak_str, rec, norm_key))

            # Fallback if smembers/keys didn't return entries (e.g. partial mock)
            if not group_records:
                group_records = [
                    (f"prime-seat:alert:{aid}", rec, sk)
                    for aid, rec, sk in dropped_entries
                ]

            min_size = max(
                normalize_min_group_size(rec.get("minGroupSize"))
                for _ak, rec, _sk in group_records
            )
            dropped_key_set = {sk for _aid, _rec, sk in dropped_entries}

            if norm_occupied is None:
                open_group_pool = sort_seat_keys(dropped_key_set)
            else:
                open_group_pool = sort_seat_keys(
                    {
                        sk
                        for _ak, _rec, sk in group_records
                        if sk not in norm_occupied or sk in dropped_key_set
                    }
                )

            matching_runs = filter_consecutive_runs(
                open_group_pool, min_group_size=min_size, parsed_seats=parsed_seats
            )
            if not matching_runs:
                logger.info(
                    "⏸ Suppressed CONSECUTIVE_%d+ alert for group '%s' (open seats: %s)",
                    min_size,
                    group_id,
                    ", ".join(open_group_pool) or "none",
                )
                continue

            matched_keys = {k for run in matching_runs for k in run}
            now_iso = datetime.now(timezone.utc).isoformat()
            matched_records_meta: List[Dict[str, Any]] = []
            newly_dropped_in_match = sort_seat_keys(dropped_key_set & matched_keys) or sort_seat_keys(matched_keys)

            for ak_str, rec, sk in group_records:
                if sk not in matched_keys:
                    continue
                rec["status"] = "DROPPED"
                rec["triggeredAt"] = now_iso
                self._redis_client.set(ak_str, json.dumps(rec))
                self._disarm_seat_watcher(showtime_id, sk)
                matched_records_meta.append(rec)

            details = resolve_showtime_details(
                showtime_id,
                movie_title=movie_title,
                auditorium_name=auditorium_name,
                info_text=info_text,
                alert_records=matched_records_meta,
            )
            title, message, tags = build_seat_highlight_notification(
                details["movie_title"],
                newly_dropped_in_match,
                sort_seat_keys(matched_keys),
                parsed_seats=parsed_seats,
                show_date=details["show_date"],
                show_time=details["show_time"],
                location=details["location"],
                alert_mode="CONSECUTIVE_GROUP",
                min_group_size=min_size,
            )
            await self.send_push_to_topic(
                user_topic,
                details["movie_title"],
                newly_dropped_in_match,
                checkout_url,
                custom_title=title,
                custom_message=message,
                tags=tags,
            )

    async def rearm_occupied_alerts(
        self,
        showtime_id: str,
        current_occupied_set: Set[str],
        *,
        parsed_seats: Optional[List[Dict[str, Any]]] = None,
    ) -> None:
        """
        Auto-rearms any DROPPED alerts whose seat has become OCCUPIED again (re-booked by another patron).
        For CONSECUTIVE_GROUP alerts, if re-booking breaks the remaining contiguous run below minGroupSize,
        re-arms the remaining open seats in that group so future adjacent openings can match again.
        """
        if not self._redis_client or not current_occupied_set:
            return

        try:
            alert_keys = self._redis_client.keys("prime-seat:alert:*")
            if not alert_keys:
                return

            key_strs = [ak.decode() if isinstance(ak, bytes) else str(ak) for ak in alert_keys]
            vals = self._redis_client.mget(key_strs)

            rearmed_groups: Set[Tuple[str, str]] = set()
            remaining_group_dropped: Dict[Tuple[str, str], List[Tuple[str, Dict[str, Any], str]]] = {}

            for ak_str, raw in zip(key_strs, vals):
                if not raw:
                    continue
                try:
                    alert_data = json.loads(raw.decode() if isinstance(raw, bytes) else raw)
                except Exception:
                    continue

                if str(alert_data.get("showtimeId", "")) != str(showtime_id):
                    continue
                if alert_data.get("status") != "DROPPED":
                    continue

                raw_seat_key = alert_data.get("seatKey") or f"{alert_data.get('row', '')}{alert_data.get('seatNumber', '')}"
                clean_seat_key = str(raw_seat_key).replace("-", "").strip()
                if not clean_seat_key:
                    continue

                dashed_key = f"{clean_seat_key[0]}-{clean_seat_key[1:]}" if len(clean_seat_key) >= 2 else clean_seat_key
                mode = normalize_alert_mode(alert_data.get("alertMode"))
                uid = str(alert_data.get("userId") or "")
                gid = str(alert_data.get("groupId") or "__default__")

                if clean_seat_key in current_occupied_set or dashed_key in current_occupied_set:
                    rearmed = self._rearm_alert_record(showtime_id, ak_str, alert_data)
                    if rearmed:
                        logger.info(
                            "🔄 Auto-rearmed alert '%s' in Redis — seat %s is OCCUPIED again",
                            alert_data.get("id") or ak_str,
                            rearmed,
                        )
                        if mode == "CONSECUTIVE_GROUP":
                            rearmed_groups.add((uid, gid))
                elif mode == "CONSECUTIVE_GROUP":
                    remaining_group_dropped.setdefault((uid, gid), []).append(
                        (ak_str, alert_data, normalize_seat_key(clean_seat_key))
                    )

            # Re-arm remaining open seats in a broken CONSECUTIVE_GROUP if no >= minGroupSize run remains
            for grp_key in rearmed_groups:
                leftover = remaining_group_dropped.get(grp_key, [])
                if not leftover:
                    continue
                min_size = max(
                    normalize_min_group_size(rec.get("minGroupSize"))
                    for _ak, rec, _sk in leftover
                )
                runs = filter_consecutive_runs(
                    [sk for _ak, _rec, sk in leftover],
                    min_group_size=min_size,
                    parsed_seats=parsed_seats,
                )
                if not runs:
                    for ak_str, rec, _sk in leftover:
                        rearmed = self._rearm_alert_record(showtime_id, ak_str, rec)
                        if rearmed:
                            logger.info(
                                "🔄 Auto-rearmed sibling CONSECUTIVE_GROUP seat %s after neighbor re-book",
                                rearmed,
                            )
        except Exception as exc:
            logger.warning("Error during auto-rearm check for showtime %s: %s", showtime_id, exc)

    async def shutdown(self) -> None:
        """Cleanly closes browser session and HTTP clients."""
        logger.info("Shutting down live scraping daemon...")
        self.is_running = False
        if self._session:
            await self._session.close()
            self._session = None
        await self._http_client.aclose()
        logger.info("Live daemon stopped cleanly.")


def main():
    parser = argparse.ArgumentParser(description="PrimeSeat Autonomous Live Scraping Daemon")
    parser.add_argument(
        "--interval",
        type=int,
        default=None,
        help="Base poll interval in seconds (default: adaptive 90-300s daytime / 600s overnight)",
    )
    parser.add_argument("--redis-url", type=str, default="", help="Upstash Redis REST URL")
    parser.add_argument("--redis-token", type=str, default="", help="Upstash Redis REST Token")
    parser.add_argument("--topic", type=str, default="", help="ntfy.sh push alert topic (defaults to NTFY_TOPIC env or 'prime-seat-alerts')")
    parser.add_argument("--showtimes", nargs="+", help="Specific showtime IDs to monitor")
    parser.add_argument("--cdp", type=str, default="", help="Optional Chrome DevTools Protocol URL (e.g. http://localhost:9222) to attach to real Chrome")
    args = parser.parse_args()

    daemon = LiveRedisDaemon(
        redis_url=args.redis_url,
        redis_token=args.redis_token,
        poll_interval=args.interval,
        ntfy_topic=args.topic,
        target_showtimes=args.showtimes,
        cdp_url=args.cdp,
    )

    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)

    def sig_handler():
        logger.info("Interrupt received, stopping...")
        daemon.is_running = False

    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, sig_handler)
        except NotImplementedError:
            # Signal handlers not implemented on Windows event loop
            pass

    try:
        loop.run_until_complete(daemon.start())
    except KeyboardInterrupt:
        logger.info("Keyboard interrupt received.")
        loop.run_until_complete(daemon.shutdown())


if __name__ == "__main__":
    main()
