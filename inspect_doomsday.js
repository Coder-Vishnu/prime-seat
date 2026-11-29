const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1400, height: 950 } });
  console.log('Navigating to http://localhost:3000...');
  await page.goto('http://localhost:3000', { waitUntil: 'networkidle' });

  // Look for date buttons or search Doomsday
  // Let's find Dec 18 on calendar or pick date
  const dateBtn = page.locator('button:has-text("Dec 18"), [data-testid="date-cell-2026-12-18"]').first();
  if (await dateBtn.count() > 0) {
    console.log('Clicking Dec 18...');
    await dateBtn.click();
    await page.waitForTimeout(1000);
  }

  // Look for Doomsday section or 6:30 PM pill
  const pill = page.locator('[data-testid="showtime-pill-145280219"], button:has-text("6:30 PM")').first();
  if (await pill.count() > 0) {
    console.log('Clicking 6:30 PM pill...');
    await pill.click();
    await page.waitForTimeout(2000);
  } else {
    console.log('Looking for any showtime pill...');
    const allPills = await page.locator('[data-testid^="showtime-pill-"]').all();
    console.log('Found pills:', allPills.length);
  }

  await page.screenshot({ path: 'prime-seat/updated_doomsday_seatmap.png' });
  console.log('Screenshot saved to prime-seat/updated_doomsday_seatmap.png');

  // Check seat badge text
  const badge = page.locator('text=/Live AMC Patron Seats/');
  if (await badge.count() > 0) {
    console.log('Badge text:', await badge.textContent());
  }

  // Count green vs dark seats
  const greenCount = await page.locator('rect[fill="#10b981"]').count();
  const darkCount = await page.locator('rect[fill="#334155"], rect[fill="#475569"]').count();
  console.log(`Rendered seats: Available(Green)=${greenCount}, Reserved(Dark)=${darkCount}`);

  await browser.close();
})();
