/**
 * Dashboard sidebar on /app (30 Nov 2026): left nav, one flow per section,
 * deep-linkable. Replaces the top tab bar (ed30b54).
 *
 * - Overview is the default section: flow stepper + proof band visible, the
 *   Vault section's panels hidden (still in the DOM — panels stay mounted so
 *   wallet input and action forms keep their state across switches).
 *   Sidebar stays visible while scrolling on desktop; on mobile it is a
 *   hamburger drawer.
 * - Clicking a sidebar item updates the URL hash; a deep link opens its
 *   section; back/forward moves between sections; arrow keys move between
 *   items.
 * - A flow-stepper link opens the section holding its target and scrolls
 *   to it.
 * - Copy-density fixes: the Detection code identifiers never break
 *   mid-token (scrollable chips), expired requests are one structured row,
 *   and the Actions form is label-above-input with 48px fields.
 */
import { expect, test, type Page } from '@playwright/test';

/* The dashboard chunk is lazy-loaded (the browserWallet chunk is ~4.4 MB),
   so on a fresh page under VM load the app can take a while to mount —
   wait for the h1 before asserting on tabs, never rely on the 5 s default. */
async function gotoApp(page: Page, hash = '') {
  await page.goto(`/app${hash}`);
  await page.waitForSelector('h1', { timeout: 30_000 });
  await page.waitForSelector('[role="tablist"]', { timeout: 30_000 });
}

test('Overview is the default tab and the Vault panels are hidden, not gone', async ({ page }) => {
  await gotoApp(page);
  await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Check it in one minute' })).toBeVisible();
  await expect(page.locator('#proof-band')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Live vault state' })).toBeHidden();
  await expect(page.locator('#live-vault')).toHaveCount(1);
});

test('clicking a tab switches the panel and updates the hash', async ({ page }) => {
  await gotoApp(page);
  await page.getByRole('tab', { name: 'Vault' }).click();
  await expect(page).toHaveURL(/\/app#vault$/);
  await expect(page.getByRole('tab', { name: 'Vault' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Live vault state' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Check it in one minute' })).toBeHidden();
  await page.getByRole('tab', { name: 'Proof' }).click();
  await expect(page).toHaveURL(/\/app#proof$/);
  await expect(page.getByRole('heading', { name: 'Audit trail' })).toBeVisible();
  await page.getByRole('tab', { name: 'Actions' }).click();
  await expect(page).toHaveURL(/\/app#act$/);
  await expect(page.getByRole('heading', { name: 'Do something real — create, request, release' })).toBeVisible();
});

test('deep links open their tab: #proof, #act, and section anchors', async ({ page }) => {
  await gotoApp(page, '#proof');
  await expect(page.getByRole('tab', { name: 'Proof' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Audit trail' })).toBeVisible();

  await gotoApp(page, '#act');
  await expect(page.getByRole('tab', { name: 'Actions' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Key file — your decryption key' })).toBeVisible();

  // A section anchor opens the tab holding the section and scrolls to it.
  await gotoApp(page, '#wallet');
  await expect(page.getByRole('tab', { name: 'Vault' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Connect wallet' })).toBeVisible();
  await expect(page.locator('#wallet')).toBeInViewport();
});

test('back and forward move between tabs', async ({ page }) => {
  await gotoApp(page);
  await page.getByRole('tab', { name: 'Vault' }).click();
  await expect(page).toHaveURL(/\/app#vault$/);
  await page.getByRole('tab', { name: 'Proof' }).click();
  await expect(page).toHaveURL(/\/app#proof$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/app#vault$/);
  await expect(page.getByRole('tab', { name: 'Vault' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Live vault state' })).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(/\/app#proof$/);
  await expect(page.getByRole('tab', { name: 'Proof' })).toHaveAttribute('aria-selected', 'true');
});

test('a flow-stepper link opens the tab holding its section', async ({ page }) => {
  await gotoApp(page);
  await page.getByText('2 · See the live vault state', { exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Vault' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Live vault state' })).toBeVisible();
  await expect(page.locator('#live-vault')).toBeInViewport();
  await expect(page).toHaveURL(/\/app#live-vault$/);
});

test('arrow keys move between tabs', async ({ page }) => {
  await gotoApp(page);
  const overview = page.getByRole('tab', { name: 'Overview' });
  await overview.click();
  await overview.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Vault' })).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/\/app#vault$/);
  await page.getByRole('tab', { name: 'Vault' }).press('ArrowLeft');
  await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
});

test('the sidebar stays visible while scrolling on desktop', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await gotoApp(page);
  await expect(page.locator('.lk-sidebar')).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(page.locator('.lk-sidebar')).toBeInViewport();
  await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1920);
});

test('mobile: hamburger opens the drawer, picking a section closes it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await gotoApp(page);
  // Drawer is off-canvas (translated left), not display:none — poll the
  // x position across the 0.3s slide transition.
  const sidebarX = () => page.locator('.lk-sidebar').evaluate((el) => el.getBoundingClientRect().x);
  await expect.poll(sidebarX).toBeLessThan(0);
  await page.locator('.lk-sidebartoggle').click();
  await expect(page.locator('.lk-sidebar')).toBeVisible();
  await expect.poll(sidebarX).toBeGreaterThanOrEqual(0);
  await expect(page.locator('.lk-sidebartoggle')).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('tab', { name: 'Proof' }).click();
  await expect(page).toHaveURL(/\/app#proof$/);
  await expect.poll(sidebarX).toBeLessThan(0);
  await expect(page.getByRole('heading', { name: 'Audit trail' })).toBeVisible();
  await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  expect(errors).toEqual([]);
});

test('Detection code identifiers never break mid-token', async ({ page }) => {
  await gotoApp(page, '#vault');
  const chips = page.locator('.lk-codechip');
  await expect(chips.first()).toBeVisible();
  // Chips are nowrap + horizontally scrollable: the text is one unbroken
  // token even when the chip is narrower than its content.
  const wraps = await page.evaluate(() => {
    const bad: string[] = [];
    document.querySelectorAll('.lk-codechip').forEach((el) => {
      const cs = getComputedStyle(el);
      if (cs.whiteSpace !== 'nowrap') bad.push(`${(el.textContent || '').slice(0, 30)} white-space=${cs.whiteSpace}`);
    });
    return bad;
  });
  expect(wraps).toEqual([]);
  await expect(page.getByText('rdns network.qore.qorex')).toBeVisible();
});

test('expired requests are one structured row, not a wall of text', async ({ page }) => {
  await gotoApp(page, '#vault');
  // The live vault read is 11 sequential eth_calls — give it a minute.
  await expect(page.locator('#live-vault')).toContainText('Expired requests', { timeout: 60_000 });
  await expect(page.locator('#live-vault')).not.toContainText('passed their expiry block');
  await expect(page.locator('#live-vault')).not.toContainText('The contract has no EXPIRED state');
});

test('Actions form: labels above inputs, fields at least 44px tall', async ({ page }) => {
  await gotoApp(page, '#act');
  // [visible label text, input aria-label] — the visible label is the
  // full phrase; the input's aria-label is the short name.
  const fields: [string, string][] = [
    ['Member 1 address', 'Member 1 address'],
    ['Member 2 address', 'Member 2 address'],
    ['Member 3 address', 'Member 3 address'],
    ['Quorum k — members needed', 'Quorum k'],
    ['Delay — blocks before release', 'Delay in blocks'],
    ['Secret id', 'Secret id'],
  ];
  for (const [visible, aria] of fields) {
    await expect(page.locator('.lk-field__label', { hasText: visible }).first()).toBeVisible();
    const input = page.getByLabel(aria, { exact: true });
    await expect(input).toBeVisible();
    const h = await input.evaluate((el) => el.getBoundingClientRect().height);
    expect(h).toBeGreaterThanOrEqual(44);
  }
  await expect(page.getByRole('button', { name: 'Create secret on chain' })).toBeVisible();
});
