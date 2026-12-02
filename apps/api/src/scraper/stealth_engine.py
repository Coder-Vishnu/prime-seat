"""
apps/api/src/scraper/stealth_engine.py
Playwright Stealth Ingress Engine & Cloudflare Clearance Handler.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse
from weakref import WeakSet
from playwright.async_api import (
    Browser,
    BrowserContext,
    Page,
    Response,
    Route,
    async_playwright,
)
from playwright_stealth import Stealth


class StealthIngressError(Exception):
    """Base exception for stealth ingress operations."""
    pass


class CloudflareChallengeDetected(StealthIngressError):
    """
    Raised when a WAF anti-bot challenge (e.g. Cloudflare Turnstile, Managed Challenge)
    is detected on the target page. Fail-closed defense boundary.
    """
    pass


@dataclass
class StealthBrowserConfig:
    """Configuration parameters for the Playwright stealth browser."""
    headless: bool = True
    user_data_dir: Optional[str] = None
    cdp_url: Optional[str] = None
    block_heavy_assets: bool = True
    user_agent: str = (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/124.0.0.0 Safari/537.36"
    )
    viewport_width: int = 1920
    viewport_height: int = 1080
    timeout_ms: int = 35000
    locale: str = "en-US"
    timezone_id: str = "America/New_York"
    extra_headers: Dict[str, str] = field(
        default_factory=lambda: {
            "Accept": (
                "text/html,application/xhtml+xml,application/xml;q=0.9,"
                "image/avif,image/webp,image/apng,*/*;q=0.8"
            ),
            "Accept-Language": "en-US,en;q=0.9",
            "Sec-Ch-Ua": '"Chromium";v="124", "Google Chrome";v="124", "Not-A.Brand";v="99"',
            "Sec-Ch-Ua-Mobile": "?0",
            "Sec-Ch-Ua-Platform": '"Windows"',
            "Sec-Fetch-Dest": "document",
            "Sec-Fetch-Mode": "navigate",
            "Sec-Fetch-Site": "same-origin",
            "Sec-Fetch-User": "?1",
            "Upgrade-Insecure-Requests": "1",
        }
    )


class StealthBrowserSession:
    """
    Asynchronous session manager managing Playwright Chromium instances
    hardened with browser fingerprint evasion techniques.
    """

    BLOCKED_RESOURCE_TYPES = frozenset({"image", "media", "font"})
    BLOCKED_TRACKER_DOMAINS = (
        "google-analytics.com",
        "googletagmanager.com",
        "doubleclick.net",
        "facebook.net",
        "connect.facebook.net",
        "hotjar.com",
        "segment.io",
        "segment.com",
        "amplitude.com",
        "nr-data.net",
        "newrelic.com",
        "omtrdc.net",
        "adobedtm.com",
        "demdex.net",
        "quantummetric.com",
        "fullstory.com",
        "clarity.ms",
        "bing.com",
        "tiktok.com",
        "snapchat.com",
        "scorecardresearch.com",
        "branch.io",
        "braze.com",
    )

    def __init__(self, config: Optional[StealthBrowserConfig] = None) -> None:
        self.config = config or StealthBrowserConfig()
        self._stealth = Stealth()
        self._playwright_cm: Any = None
        self._playwright: Any = None
        self._browser: Optional[Browser] = None
        self._context: Optional[BrowserContext] = None
        self._routed_pages: WeakSet[Page] = WeakSet()

    async def __aenter__(self) -> StealthBrowserSession:
        await self.start()
        return self

    async def __aexit__(self, exc_type: Any, exc_val: Any, exc_tb: Any) -> None:
        await self.close()

    async def start(self) -> None:
        """Launches the instrumented Chromium browser with persistent session context."""
        if self._context is not None:
            return

        self._playwright_cm = self._stealth.use_async(async_playwright())
        self._playwright = await self._playwright_cm.__aenter__()

        if self.config.cdp_url:
            self._browser = await self._playwright.chromium.connect_over_cdp(self.config.cdp_url)
            self._context = self._browser.contexts[0] if self._browser.contexts else await self._browser.new_context()
            return

        session_dir = self.config.user_data_dir or str(
            Path(__file__).resolve().parents[4] / "state" / "browser_session"
        )
        Path(session_dir).mkdir(parents=True, exist_ok=True)

        self._context = await self._playwright.chromium.launch_persistent_context(
            user_data_dir=session_dir,
            headless=self.config.headless,
            user_agent=self.config.user_agent,
            viewport={
                "width": self.config.viewport_width,
                "height": self.config.viewport_height,
            },
            locale=self.config.locale,
            timezone_id=self.config.timezone_id,
            extra_http_headers=self.config.extra_headers,
            args=[
                "--disable-blink-features=AutomationControlled",
                "--no-sandbox",
                "--disable-setuid-sandbox",
                "--disable-infobars",
                "--window-position=0,0",
                f"--window-size={self.config.viewport_width},{self.config.viewport_height}",
            ],
        )

    @classmethod
    def should_abort_request(cls, resource_type: str, url: str) -> bool:
        """
        Determines whether an outgoing browser request is non-essential media/font/tracker traffic.
        Always preserves core HTML/JS/CSS/API calls and Cloudflare challenge/cdn-cgi requests.
        """
        lower_url = (url or "").lower()
        if "/cdn-cgi/" in lower_url:
            return False

        host = ""
        try:
            host = (urlparse(lower_url).hostname or "").lower()
        except Exception:
            host = ""

        if host == "challenges.cloudflare.com" or host.endswith(".cloudflare.com") or host == "cloudflare.com":
            return False

        if (resource_type or "").lower() in cls.BLOCKED_RESOURCE_TYPES:
            return True

        if host and any(host == dom or host.endswith(f".{dom}") for dom in cls.BLOCKED_TRACKER_DOMAINS):
            return True

        return False

    async def _handle_route(self, route: Route) -> None:
        """Aborts non-essential static assets & analytics while passing seatmap traffic through."""
        req = route.request
        if self.should_abort_request(req.resource_type, req.url):
            try:
                await route.abort()
            except Exception:
                pass
            return
        try:
            await route.continue_()
        except Exception:
            pass

    async def new_page(self) -> Page:
        """Creates and returns a new page within the stealth context."""
        if self._context is None:
            raise StealthIngressError("StealthBrowserSession is not started. Use 'async with' or call start().")
        if self._context.pages:
            page = self._context.pages[0]
        else:
            page = await self._context.new_page()

        if self.config.block_heavy_assets and not self.config.cdp_url and page not in self._routed_pages:
            await page.route("**/*", self._handle_route)
            self._routed_pages.add(page)

        return page

    async def navigate_with_clearance(
        self,
        page: Page,
        url: str,
        wait_until: str = "domcontentloaded",
        settle_ms: int = 3000,
    ) -> Response:
        """
        Navigates to the specified URL, verifies HTTP status, and conducts
        defensive checks against Cloudflare/WAF challenge gates with clearance settling.
        """
        try:
            response = await page.goto(
                url,
                wait_until=wait_until,
                timeout=self.config.timeout_ms,
            )
        except Exception as exc:
            raise StealthIngressError(f"Navigation to {url} failed: {exc}") from exc

        if response is None:
            raise StealthIngressError(f"Navigation to {url} returned no response object.")

        if settle_ms > 0:
            await page.wait_for_timeout(settle_ms)

        # WAF Challenge Detection Gate with automated clearance settling
        is_challenge, reason = await self.detect_waf_challenge(page)
        if is_challenge:
            # Persistent context allows Cloudflare JS/Turnstile to auto-verify
            for _ in range(6):
                await page.wait_for_timeout(1000)
                is_challenge, reason = await self.detect_waf_challenge(page)
                if not is_challenge:
                    break

            if is_challenge:
                raise CloudflareChallengeDetected(
                    f"Defensive fail-safe: Cloudflare challenge detected at {url}. Reason: {reason}"
                )

        if response.status >= 400:
            raise StealthIngressError(
                f"HTTP {response.status} returned from {url}"
            )

        return response

    @staticmethod
    async def detect_waf_challenge(page: Page) -> tuple[bool, Optional[str]]:
        """
        Defensively checks if the page is a Cloudflare or WAF challenge screen.
        Returns (is_challenge: bool, reason: str | None).
        """
        try:
            title = (await page.title()).strip()
        except Exception:
            title = ""

        challenge_titles = [
            "Just a moment...",
            "Attention Required! | Cloudflare",
            "Security Check",
            "Cloudflare",
        ]
        if any(ct.lower() in title.lower() for ct in challenge_titles):
            return True, f"Challenge title detected: '{title}'"

        try:
            # Check for Cloudflare Turnstile or challenge DOM markers
            markers = await page.eval_on_selector_all(
                "#challenge-running, #challenge-stage, .cf-turnstile-wrapper, div[id*='turnstile']",
                "els => els.length"
            )
            if markers > 0:
                return True, "Cloudflare challenge DOM elements detected"
        except Exception:
            pass

        return False, None

    async def close(self) -> None:
        """Closes context, browser, and playwright manager."""
        if self._context:
            await self._context.close()
            self._context = None
        if self._browser:
            await self._browser.close()
            self._browser = None
        if self._playwright_cm:
            await self._playwright_cm.__aexit__(None, None, None)
            self._playwright_cm = None
            self._playwright = None
