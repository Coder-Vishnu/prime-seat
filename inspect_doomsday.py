import asyncio
import traceback
from playwright.async_api import async_playwright

async def main():
    try:
        async with async_playwright() as p:
            browser = await p.chromium.launch(headless=True)
            page = await browser.new_page(viewport={'width': 1400, 'height': 950})
            print("Navigating to http://localhost:3000...")
            await page.goto("http://localhost:3000", wait_until="networkidle")

            # Look for Dec 18 button in Calendar
            dec18 = page.locator('button:has-text("18")')
            for i in range(await dec18.count()):
                btn = dec18.nth(i)
                txt = await btn.text_content()
                if "18" in txt:
                    await btn.click()
                    print(f"Clicked day 18 button: {txt}")
                    await page.wait_for_timeout(1000)
                    break

            # Find 6:30 PM pill for Doomsday
            pill = page.locator('[data-testid="showtime-pill-145280219"]')
            if await pill.count() > 0:
                print("Found Doomsday 6:30 PM pill! Clicking...")
                await pill.click()
            else:
                pills = await page.locator('button:has-text("6:30 PM")').all()
                print("Found 6:30 PM buttons:", len(pills))
                if pills:
                    await pills[0].click()

            await page.wait_for_timeout(2500)
            await page.screenshot(path="prime-seat/updated_doomsday_seatmap.png")
            print("Saved screenshot to prime-seat/updated_doomsday_seatmap.png")

            green_count = await page.locator('rect[fill="#10b981"]').count()
            dark_count = await page.locator('rect[fill="#334155"], rect[fill="#475569"]').count()
            print(f"RENDERED SEATS: Green(Available)={green_count}, Dark(Reserved)={dark_count}")

            badge = page.locator('text=/Live AMC Patron Seats/')
            if await badge.count() > 0:
                print("Badge:", await badge.text_content())

            await browser.close()
    except Exception:
        traceback.print_exc()

if __name__ == "__main__":
    asyncio.run(main())
