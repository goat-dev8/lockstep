/**
 * Dashboard tabs on /app (30 Nov 2026): one flow per tab, deep-linkable.
 *
 * - Overview is the default tab: flow stepper + proof band visible, the
 *   Vault tab's panels hidden (still in the DOM — panels stay mounted so
 *   wallet input and action forms keep their state across switches).
 * - Clicking a tab updates the URL hash; a deep link opens its tab;
 *   back/forward moves between tabs; arrow keys move between tabs.
 * - A flow-stepper link opens the tab holding its section and scrolls to it.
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

test('the tab bar stays visible while scrolling and tabs fit at 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await gotoApp(page);
  await page.getByRole('tab', { name: 'Proof' }).click();
  await expect(page.getByRole('heading', { name: 'Audit trail' })).toBeVisible();
  // Scroll to the bottom: the sticky tab bar must still be on screen.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(page.locator('.lk-tabs')).toBeInViewport();
  await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  expect(errors).toEqual([]);
});
