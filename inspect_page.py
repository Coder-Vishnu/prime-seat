import asyncio
import traceback
from playwright.async_api import async_playwright

async def main():
    try:
        async with async_playwright() as p:
            browser = await p.chromium.launch(headless=True)
            page = await browser.new_page(viewport={'width': 1280, 'height': 900})
            print("Navigating to http://localhost:3000...")
            await page.goto("http://localhost:3000", wait_until="networkidle")
            print("Page title:", await page.title())

            today_btn = page.locator('[data-testid="shortcut-today"]')
            if await today_btn.count() > 0:
                print("Clicking Today...")
                await today_btn.click()
                await page.wait_for_timeout(1000)

            pills = await page.locator('[data-testid^="showtime-pill-"]').all()
            print("Found total pills:", len(pills))
            for pill in pills[:5]:
                txt = (await pill.text_content() or "").replace("\n", " ")
                print(" - Pill:", txt.strip())

            hg_btn = page.locator('[data-testid="showtime-pill-148208153"]')
            if await hg_btn.count() > 0:
                print("Found Hunger Games 4:20 PM pill (148208153)! Clicking...")
                await hg_btn.click()
                await page.wait_for_timeout(2000)

                await page.screenshot(path="current_seatmap.png")
                print("Saved screenshot to current_seatmap.png")

                green_count = await page.locator('rect[fill="#10b981"]').count()
                dark_count = await page.locator('rect[fill="#334155"], rect[fill="#475569"]').count()
                print(f"SEATS RENDERED: Green(Available)={green_count}, Dark(Occupied)={dark_count}")

                # Let's check Row A
                a_nodes = await page.locator('[data-testid^="seat-node-A-"]').all()
                print(f"Row A total seats rendered: {len(a_nodes)}")
                a_avail = 0
                for a in a_nodes:
                    rect = a.locator('rect').nth(0)
                    fill = await rect.get_attribute('fill')
                    if fill == '#10b981':
                        a_avail += 1
                print(f"Row A available seats: {a_avail} out of {len(a_nodes)}")

                # Check Row E
                e_nodes = await page.locator('[data-testid^="seat-node-E-"]').all()
                e_avail = []
                for e in e_nodes:
                    tid = await e.get_attribute('data-testid')
                    num = int(tid.split('-')[-1])
                    rect = e.locator('rect').nth(0)
                    fill = await rect.get_attribute('fill')
                    if fill == '#10b981':
                        e_avail.append(num)
                print(f"Row E available seats: {sorted(e_avail)}")

            else:
                print("Pill 148208153 NOT found! Looking for any 4:20 PM...")
                all_text = await page.content()
                print("Is 4:20 in content?", "4:20" in all_text)

            await browser.close()
    except Exception:
        traceback.print_exc()

if __name__ == "__main__":
    asyncio.run(main())
