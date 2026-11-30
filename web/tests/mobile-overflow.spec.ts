/**
 * Mobile-overflow regressions (nightly QA 29 Nov 2026, L-1/L-2/L-3).
 *
 * - L-1: /app at 390px used to stretch to 693px because the 7-column
 *   "Live vault state" table and the 380px-min-width Vault input forced
 *   the page wider. The table now scrolls inside its own container and
 *   the input is fluid — the page itself must stay 390px wide.
 * - L-2: the live-vault summary line forgot the two DELAY requests.
 * - L-3: the Shatter hex lines drifted past the card edge on scroll, and
 *   the "veto"/"away" matrix labels overflowed their cells.
 */
import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 } });

test('/app stays 390px wide and the summary counts every request', async ({ page }) => {
  await page.goto('/app');
  // The live vault table lives in the Vault section — on mobile the
  // sidebar is replaced by the bottom nav.
  await page.locator('.lk-shell__mobilebar').getByRole('button', { name: 'Vault' }).click();
  // The live vault panel reads Diana with eth_call; give the chain read time.
  await page.waitForSelector('.lk-table', { timeout: 60_000 });
  await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth), { timeout: 10_000 }).toBe(390);
  const counts = await page.locator('#live-vault .lk-facts__row').evaluateAll((rows) => {
    const get = (label: string) => {
      const row = rows.find((r) => r.querySelector('.lk-facts__label')?.textContent?.trim() === label);
      return Number(row?.querySelector('.lk-facts__value')?.textContent?.match(/\d+/)?.[0] ?? NaN);
    };
    return { total: get('Requests'), pending: get('Pending'), delay: get('In delay'), released: get('Released'), vetoed: get('Vetoed') };
  });
  expect(counts.total, `counts: ${JSON.stringify(counts)}`).toBe(counts.pending + counts.delay + counts.released + counts.vetoed);
  // The table itself is wider than the phone — it must scroll inside its
  // container, not stretch the page.
  const wrap = page.locator('.lk-tablewrap');
  await expect(wrap).toBeVisible();
  expect(await wrap.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  // The Pattern C "Vault address" input lives on the Actions tab, under
  // the third card and inside the member-tools fold.
  await page.locator('.lk-shell__mobilebar').getByRole('button', { name: 'Actions' }).click();
  await page.locator('.lk-actcard', { hasText: 'Approve · Veto · Re-seal' }).click();
  await page.locator('#member-tools > summary').click();
  const vaultInput = page.getByLabel('Vault address');
  const box = await vaultInput.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
});

test('landing Shatter lines stay inside the card and veto/away fit', async ({ page }) => {
  await page.goto('/');
  // The sweep below scrolls with window.scrollTo itself; no
  // scrollIntoViewIfNeeded — the shatter grid never settles (its
  // scroll-linked transforms keep it moving) and Playwright would wait
  // for stability forever.
  // Sweep the whole scroll range of the shatter animation and record the
  // worst excursion of any hex line relative to its card.
  const worst = await page.evaluate(async () => {
    const card = document.querySelector('.lk-shatter__card--old')!;
    const spans = [...document.querySelectorAll<HTMLElement>('.lk-shatter__key span')];
    const top = document.querySelector('.lk-shatter__grid')!.getBoundingClientRect().top + window.scrollY;
    const w = { minLeft: Infinity, maxBottom: -Infinity, maxRight: -Infinity };
    for (let y = top - 700; y <= top + 900; y += 100) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 120));
      const cr = card.getBoundingClientRect();
      spans.forEach((s) => {
        const r = s.getBoundingClientRect();
        w.minLeft = Math.min(w.minLeft, r.left - cr.left);
        w.maxBottom = Math.max(w.maxBottom, r.bottom - cr.bottom);
        w.maxRight = Math.max(w.maxRight, r.right - cr.right);
      });
    }
    return w;
  });
  expect(worst.minLeft).toBeGreaterThanOrEqual(0);
  expect(worst.maxBottom).toBeLessThanOrEqual(0);
  expect(worst.maxRight).toBeLessThanOrEqual(0);
  // The 4-letter labels must fit inside their own cells.
  for (const label of ['veto', 'away']) {
    const cell = page.locator('.lk-shatter__cell', { hasText: new RegExp(`^${label}$`) });
    const { scrollWidth, clientWidth } = await cell.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    expect(scrollWidth, `${label} overflows its cell`).toBeLessThanOrEqual(clientWidth);
  }
  await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});
