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
import re
import signal
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Set

import httpx
import redis

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    datefmt="%H:%M:%S",
)
logger = logging.getLogger("LiveRedisDaemon")

# Paths
REPO_ROOT = Path(__file__).resolve().parents[4]
WEB_DATA_DIR = REPO_ROOT / "apps" / "web" / "src" / "data"
SNAPSHOTS_PATH = WEB_DATA_DIR / "live_seat_snapshots.json"
SCHEDULE_DB_PATH = WEB_DATA_DIR / "tysons_schedule_db.json"
ENV_LOCAL_PATH = REPO_ROOT / "apps" / "web" / ".env.local"

# Add scraper path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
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


class LiveRedisDaemon:
    def __init__(
        self,
        redis_url: Optional[str] = None,
        redis_token: Optional[str] = None,
        poll_interval: int = 45,
        ntfy_topic: str = "prime-seat-tysons-vishnu",
        target_showtimes: Optional[List[str]] = None,
        cdp_url: Optional[str] = None,
    ):
        env = load_env_local()
        self.cdp_url = cdp_url or os.getenv("CHROME_CDP_URL") or env.get("CHROME_CDP_URL") or ""
        self.redis_url = (
            redis_url
            or os.getenv("REDIS_URL")
            or env.get("REDIS_URL")
            or os.getenv("UPSTASH_REDIS_REST_URL")
            or os.getenv("KV_REST_API_URL")
            or env.get("UPSTASH_REDIS_REST_URL")
            or env.get("KV_REST_API_URL")
            or ""
        ).rstrip("/")
        self.redis_token = (
            redis_token
            or os.getenv("UPSTASH_REDIS_REST_TOKEN")
            or os.getenv("KV_REST_API_TOKEN")
            or env.get("UPSTASH_REDIS_REST_TOKEN")
            or env.get("KV_REST_API_TOKEN")
            or ""
        )
        self.poll_interval = poll_interval
        self.ntfy_topic = ntfy_topic or env.get("NTFY_TOPIC", "prime-seat-tysons-vishnu")
        # Strictly monitor only explicitly requested showtimes (if passed via CLI) + active Redis alerts
        self.target_showtimes = list(target_showtimes) if target_showtimes else []

        self._redis_client: Optional[redis.Redis] = None
        if self.redis_url.startswith("redis://") or self.redis_url.startswith("rediss://"):
            try:
                self._redis_client = redis.from_url(self.redis_url, socket_timeout=5.0)
                logger.info("⚡ Native Redis client connected to %s", self.redis_url.split("@")[-1])
            except Exception as e:
                logger.warning("Could not initialize native Redis client: %s", e)

        self.previous_occupied: Dict[str, Set[str]] = {}
        self.is_running = False
        self._session: Optional[StealthBrowserSession] = None
        self._http_client = httpx.AsyncClient(timeout=10.0)

    def get_watched_showtimes(self) -> List[str]:
        """Discovers showtimes that currently have active or auto-rearmable alerts in Redis."""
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
            except Exception:
                pass
        return watched

    def check_on_demand_queue(self) -> Optional[str]:
        """Pops an on-demand requested showtime ID from Redis queue if available."""
        if self._redis_client:
            try:
                item = self._redis_client.rpop("prime-seat:scrape-queue")
                if item:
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
        logger.info("=" * 65)
        logger.info("⚡ PRIMESEAT LIVE SCRAPING & REDIS SYNC DAEMON STARTED")
        logger.info("=" * 65)
        logger.info("Monitored Showtimes : %s", monitored_label)
        logger.info("Poll Interval       : %d seconds", self.poll_interval)
        logger.info("Upstash Redis Bridge: %s", self.redis_url or "Not configured (Local dual-write active)")
        logger.info("Mobile Push Channel : https://ntfy.sh/%s", self.ntfy_topic)
        logger.info("=" * 65)

        config = StealthBrowserConfig(
            headless=True,
            timeout_ms=35000,
            cdp_url=self.cdp_url if self.cdp_url else None,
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
                    logger.info("⚡ URGENT ON-DEMAND SCRAPE REQUEST: Showtime %s", urgent)
                    try:
                        await self.sync_single_showtime(urgent)
                    except Exception as exc:
                        logger.error("Error on on-demand showtime %s: %s", urgent, exc)

                # 2. Build roster strictly from active armed alerts in Redis + any explicit CLI --showtimes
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
                    logger.info("No active alerts set in Redis — skipping AMC scrape this cycle.")

                for showtime_id in cycle_roster:
                    if not self.is_running:
                        break
                    try:
                        await self.sync_single_showtime(showtime_id)
                    except Exception as exc:
                        logger.error("Error harvesting showtime %s: %s", showtime_id, exc)

                    # Check queue between showtimes
                    urgent = self.check_on_demand_queue()
                    if urgent:
                        try:
                            await self.sync_single_showtime(urgent)
                        except Exception as exc:
                            logger.error("Error on on-demand showtime %s: %s", urgent, exc)

                    # Polite human pacing between showtime requests
                    await asyncio.sleep(2.0)

                # Send daemon heartbeat
                await self.publish_heartbeat()

                logger.info("--- [Cycle #%d complete] Sleeping for %ds ---", iteration, self.poll_interval)
                for _ in range(self.poll_interval):
                    if not self.is_running:
                        break
                    # Poll queue during sleep so UI seatmap opens don't wait for cycle to end
                    urgent = self.check_on_demand_queue()
                    if urgent:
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
        try:
            await page.goto(url, wait_until="domcontentloaded", timeout=30000)
            # Wait for client-side seat map rendering
            await asyncio.sleep(4.5)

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
                    const disabled = el.disabled || el.getAttribute('aria-disabled') === 'true' || (label && label.className.includes('disabled'));
                    const rect = el.getBoundingClientRect();
                    return {
                        name,
                        aria,
                        disabled: disabled || aria.toLowerCase().includes('occupied'),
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
                logger.warning("No seat nodes detected for showtime %s (AMC Cloudflare Challenge or Ticketing Closed)", showtime_id)
                return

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

            seat_pattern = re.compile(r"([A-Z])(\d+)")
            parsed_seats = []
            rows_found = set()
            occupied_keys = []
            available_keys = []

            for item in raw_inputs:
                aria = item.get("aria", "")
                name = item.get("name", "")
                m = seat_pattern.search(name) or seat_pattern.search(aria)
                if not m:
                    continue
                row = m.group(1)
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

            # Group by row to determine column layout (1 on the right, higher numbers to the left)
            row_max = {}
            for s in parsed_seats:
                row_max[s["row"]] = max(row_max.get(s["row"], 0), s["number"])

            for s in parsed_seats:
                s["grid_row"] = row_to_grid[s["row"]]
                max_num = row_max.get(s["row"], s["number"])
                s["grid_col"] = max_num - s["number"]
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

            # Check for seat drops (tickets released back into inventory)
            if showtime_id in self.previous_occupied:
                prev_set = self.previous_occupied[showtime_id]
                dropped_seats = prev_set - current_occupied_set
                if dropped_seats:
                    logger.info("🚨 SEAT DROP DETECTED! Seats opened: %s", ", ".join(sorted(dropped_seats)))
                    # Only notify users who have active watchers registered for these specific seats
                    await self.trigger_seat_alerts(showtime_id, sorted(dropped_seats), movie_title, url)

            # Auto-rearm any DROPPED alerts whose seats have been re-booked (back to OCCUPIED)
            await self.rearm_occupied_alerts(showtime_id, current_occupied_set)

            self.previous_occupied[showtime_id] = current_occupied_set

            # Auditorium naming:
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

        finally:
            try:
                await page.close()
            except Exception:
                pass

    async def publish_to_redis(self, showtime_id: str, payload: Dict[str, Any]) -> None:
        """Publishes the live seat state to Redis."""
        key = f"prime-seat:seats:{showtime_id}"
        body = json.dumps(payload)

        # 1. Native Redis Client (REDIS_URL / rediss://)
        if self._redis_client:
            try:
                self._redis_client.set(key, body, ex=7200)
                logger.info("⚡ Synced to Redis via TLS connection: key='%s'", key)
                return
            except Exception as exc:
                logger.error("Native Redis set error: %s", exc)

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

    async def publish_heartbeat(self) -> None:
        """Publishes daemon heartbeat to Redis so frontend shows active status."""
        now_iso = datetime.now(timezone.utc).isoformat()
        body = json.dumps({"status": "ONLINE", "timestamp": now_iso, "interval": self.poll_interval})

        if self._redis_client:
            try:
                self._redis_client.set("prime-seat:meta:daemon_heartbeat", body, ex=180)
            except Exception:
                pass
        elif self.redis_url.startswith("http") and self.redis_token:
            try:
                url = f"{self.redis_url}/set/prime-seat:meta:daemon_heartbeat"
                headers = {"Authorization": f"Bearer {self.redis_token}"}
                await self._http_client.post(
                    f"{url}?ex=180",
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
        self, topic: str, movie_title: str, dropped_seats: List[str], checkout_url: str
    ) -> None:
        """Sends push notification to a specific ntfy topic."""
        seats_str = ", ".join(dropped_seats)
        payload = {
            "topic": topic,
            "title": f"⚡ AMC Seat Drop: {seats_str} Just Opened!",
            "message": (
                f"🚨 PRIME SEAT DROP ALERT!\n\n"
                f"Movie: {movie_title}\n"
                f"Seats Opened: {seats_str}\n"
                f"Location: AMC Tysons Corner 16\n"
                f"Time: {datetime.now(timezone.utc).strftime('%I:%M %p UTC')}"
            ),
            "priority": 5,
            "tags": ["movie_camera", "bell", "tada"],
            "click": checkout_url,
            "actions": [{"action": "view", "label": "🎟️ Book on AMC Now", "url": checkout_url}],
        }
        try:
            await self._http_client.post("https://ntfy.sh", json=payload)
            logger.info("✓ Push alert delivered to watcher topic https://ntfy.sh/%s", topic)
        except Exception as exc:
            logger.error("Failed to deliver watcher push to %s: %s", topic, exc)

    async def trigger_seat_alerts(
        self, showtime_id: str, dropped_seats: List[str], movie_title: str, checkout_url: str
    ) -> None:
        """Updates alert records in Redis to DROPPED and notifies registered user topics."""
        if not self._redis_client:
            return

        for seat_key in dropped_seats:
            clean_key = seat_key.replace("-", "")
            candidates = [clean_key]
            if len(clean_key) >= 2:
                candidates.append(f"{clean_key[0]}-{clean_key[1:]}")

            for cand in candidates:
                try:
                    raw = self._redis_client.get(f"prime-seat:watchers:{showtime_id}:{cand}")
                    if raw:
                        alert_ids = json.loads(raw.decode() if isinstance(raw, bytes) else raw)
                        notified_any = False
                        for alert_id in alert_ids:
                            alert_raw = self._redis_client.get(f"prime-seat:alert:{alert_id}")
                            if alert_raw:
                                alert_data = json.loads(alert_raw.decode() if isinstance(alert_raw, bytes) else alert_raw)
                                if alert_data.get("status") == "DROPPED":
                                    continue  # Already notified, do NOT notify again!

                                alert_data["status"] = "DROPPED"
                                alert_data["triggeredAt"] = datetime.now(timezone.utc).isoformat()
                                self._redis_client.set(f"prime-seat:alert:{alert_id}", json.dumps(alert_data))
                                logger.info("✓ Marked alert '%s' as DROPPED in Redis for seat %s", alert_id, cand)

                                user_topic = alert_data.get("topic") or self.ntfy_topic
                                await self.send_push_to_topic(user_topic, movie_title, [cand], checkout_url)
                                notified_any = True

                        # Disarm watcher key in Redis so subsequent cycles never re-trigger
                        if notified_any:
                            self._redis_client.delete(f"prime-seat:watchers:{showtime_id}:{cand}")
                            self._redis_client.hdel(f"prime-seat:watchers:{showtime_id}", cand)
                            logger.info("✓ Disarmed watcher in Redis for seat %s in showtime %s", cand, showtime_id)
                except Exception as exc:
                    logger.warning("Error checking watchers for seat %s: %s", cand, exc)

    async def rearm_occupied_alerts(self, showtime_id: str, current_occupied_set: Set[str]) -> None:
        """Auto-rearms any DROPPED alerts whose seat has become OCCUPIED again (re-booked by another patron)."""
        if not self._redis_client or not current_occupied_set:
            return

        try:
            alert_keys = self._redis_client.keys("prime-seat:alert:*")
            if not alert_keys:
                return

            key_strs = [ak.decode() if isinstance(ak, bytes) else str(ak) for ak in alert_keys]
            vals = self._redis_client.mget(key_strs)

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
                if clean_seat_key not in current_occupied_set and dashed_key not in current_occupied_set:
                    continue

                alert_id = alert_data.get("id") or ak_str.replace("prime-seat:alert:", "", 1)

                # 1. Flip alert status back to ARMED in Redis
                alert_data["status"] = "ARMED"
                alert_data.pop("triggeredAt", None)
                self._redis_client.set(ak_str, json.dumps(alert_data))

                # 2. Re-register per-seat watcher list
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

                # 3. Re-register hash entry for /api/alerts & /api/cron/poll
                self._redis_client.hset(
                    f"prime-seat:watchers:{showtime_id}",
                    clean_seat_key,
                    json.dumps({
                        "alertId": alert_id,
                        "topic": alert_data.get("topic") or self.ntfy_topic,
                        "userId": alert_data.get("userId", ""),
                    }),
                )

                logger.info(
                    "🔄 Auto-rearmed alert '%s' in Redis — seat %s is OCCUPIED again",
                    alert_id,
                    clean_seat_key,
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
    parser.add_argument("--interval", type=int, default=45, help="Poll interval in seconds (default: 45)")
    parser.add_argument("--redis-url", type=str, default="", help="Upstash Redis REST URL")
    parser.add_argument("--redis-token", type=str, default="", help="Upstash Redis REST Token")
    parser.add_argument("--topic", type=str, default="prime-seat-tysons-vishnu", help="ntfy.sh push alert topic")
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
