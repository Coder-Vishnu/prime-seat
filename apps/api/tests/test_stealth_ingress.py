"""
apps/api/tests/test_stealth_ingress.py
Verification suite for Playwright Stealth Ingress Engine & Cloudflare Clearance (Task 6).
"""

import pytest
from scraper.stealth_engine import (
    CloudflareChallengeDetected,
    StealthBrowserConfig,
    StealthBrowserSession,
    StealthIngressError,
)

AMC_TYSONS_SHOWTIMES_URL = (
    "https://www.amctheatres.com/movie-theatres/washington-d-c/amc-tysons-corner-16/showtimes"
)


def test_stealth_config_defaults():
    """Validates default stealth configuration parameters."""
    cfg = StealthBrowserConfig()
    assert cfg.headless is True
    assert "Chrome/" in cfg.user_agent
    assert "Windows NT 10.0" in cfg.user_agent
    assert cfg.viewport_width == 1920
    assert cfg.viewport_height == 1080
    assert cfg.timeout_ms >= 30000
    assert cfg.locale == "en-US"
    assert cfg.block_heavy_assets is True
    assert "Sec-Ch-Ua" in cfg.extra_headers
    assert cfg.extra_headers["Upgrade-Insecure-Requests"] == "1"


def test_asset_route_filtering_rules():
    """Verifies images/fonts/media/trackers are aborted while seatmap APIs & Cloudflare clearance pass through."""
    should_abort = StealthBrowserSession.should_abort_request

    # Aborted heavy/tracker traffic
    assert should_abort("image", "https://cdn.amctheatres.com/posters/doomsday.jpg") is True
    assert should_abort("font", "https://www.amctheatres.com/assets/font.woff2") is True
    assert should_abort("media", "https://www.amctheatres.com/trailers/clip.mp4") is True
    assert should_abort("script", "https://www.googletagmanager.com/gtag/js?id=G-123") is True
    assert should_abort("xhr", "https://region1.google-analytics.com/g/collect") is True

    # Allowed essential seatmap & Cloudflare clearance traffic
    assert should_abort("document", "https://www.amctheatres.com/showtimes/145280219/seats") is False
    assert should_abort("script", "https://www.amctheatres.com/_next/static/chunks/main.js") is False
    assert should_abort("xhr", "https://www.amctheatres.com/api/v2/seating-layouts/1201/145280219") is False
    assert should_abort("fetch", "https://www.amctheatres.com/cdn-cgi/challenge-platform/h/b/orchestrate") is False
    assert should_abort("image", "https://www.amctheatres.com/cdn-cgi/images/verify.png") is False
    assert should_abort("script", "https://challenges.cloudflare.com/turnstile/v0/api.js") is False


@pytest.mark.asyncio
async def test_route_filter_attached_once_per_warm_page():
    """Verifies heavy-asset route interception is attached once per persistent warm tab."""
    async with StealthBrowserSession(StealthBrowserConfig(headless=True, block_heavy_assets=True)) as session:
        p1 = await session.new_page()
        p2 = await session.new_page()
        assert p1 is p2
        assert len(session._routed_pages) == 1
        await p1.close()


@pytest.mark.asyncio
async def test_stealth_session_lifecycle():
    """Verifies clean initialization, context creation, and teardown."""
    session = StealthBrowserSession()
    async with session:
        # Default mode launches a persistent context directly (no separate Browser handle);
        # _browser is only set when attaching over CDP.
        assert session._context is not None
        page = await session.new_page()
        assert page is not None
        await page.close()

    assert session._browser is None
    assert session._context is None


@pytest.mark.asyncio
async def test_navigator_webdriver_evasion():
    """Verifies that navigator.webdriver is effectively neutralized (evasion active)."""
    async with StealthBrowserSession() as session:
        page = await session.new_page()
        await page.goto("about:blank")
        is_webdriver = await page.evaluate("() => navigator.webdriver")
        assert is_webdriver in (False, None), f"navigator.webdriver was detected as {is_webdriver}"
        user_agent = await page.evaluate("() => navigator.userAgent")
        assert "Chrome" in user_agent
        await page.close()


@pytest.mark.asyncio
async def test_waf_challenge_detection():
    """Verifies the detection engine identifies Cloudflare challenge pages."""
    async with StealthBrowserSession() as session:
        page = await session.new_page()
        await page.set_content("<html><head><title>Just a moment...</title></head><body>Verification</body></html>")
        is_challenge, reason = await StealthBrowserSession.detect_waf_challenge(page)
        assert is_challenge is True
        assert "Just a moment..." in str(reason)

        await page.set_content("<html><head><title>AMC Tysons Corner 16 Showtimes</title></head><body>Normal Content</body></html>")
        is_challenge_clean, _ = await StealthBrowserSession.detect_waf_challenge(page)
        assert is_challenge_clean is False
        await page.close()


@pytest.mark.asyncio
async def test_amc_tysons_showtimes_ingress_live():
    """
    Verification Gate: Headless browser successfully loads AMC Tysons showtime page
    with HTTP 200 (no 403 / Cloudflare captcha block).
    """
    async with StealthBrowserSession() as session:
        page = await session.new_page()
        response = await session.navigate_with_clearance(
            page,
            AMC_TYSONS_SHOWTIMES_URL,
            wait_until="domcontentloaded",
            settle_ms=2500,
        )

        assert response.status == 200, f"Expected HTTP 200, got {response.status}"
        title = await page.title()
        assert "AMC Tysons Corner 16" in title, f"Unexpected page title: {title}"
        assert "Showtimes" in title, f"Title does not mention Showtimes: {title}"

        # Ensure no challenge was active
        is_challenge, _ = await session.detect_waf_challenge(page)
        assert is_challenge is False, "WAF Challenge should not be active"

        # Check that showtime links or content populated
        showtimes_count = await page.eval_on_selector_all(
            "a[href*='/showtimes/']",
            "els => els.length"
        )
        assert showtimes_count > 0, f"Expected showtime links on live schedule, found {showtimes_count}"
        await page.close()
