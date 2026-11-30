/**
 * Dashboard full redesign on /app (30 Nov 2026): RELAY-model app shell.
 * Replaces the rejected sidebar build — no site header, no hero, no
 * footer inside the dashboard; the shell is 100dvh, the document never
 * scrolls, sidebar left, summary rail right (wide screens), bottom nav
 * on phones. One huge headline + one primary action per view.
 *
 * - Overview is the default view: flow stepper + proof band visible, the
 *   Vault view's panels hidden (still in the DOM — panels stay mounted so
 *   wallet input and action forms keep their state across switches).
 * - Clicking a sidebar item updates the URL hash; a deep link opens its
 *   view; back/forward moves between views; arrow keys move between items.
 * - A flow-stepper link opens the view holding its target and scrolls
 *   to it inside the content column.
 * - Copy-density fixes (kept): the Detection code identifiers never break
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
  // The tablist lives in the sidebar, which is display:none on phones —
  // wait for it in the DOM, not for visibility.
  await page.waitForSelector('[role="tablist"]', { state: 'attached', timeout: 30_000 });
}

test('the shell replaces header + hero: no nav, no hero, document never scrolls', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await gotoApp(page);
  await expect(page.locator('header.lk-nav, .lk-nav')).toHaveCount(0);
  await expect(page.locator('.lk-apphero')).toHaveCount(0);
  await expect(page.locator('.lk-shell')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'The vault is live.' })).toBeVisible();
  await expect(page.locator('.lk-shell__side')).toBeVisible();
  await expect(page.locator('.lk-shell__rail')).toBeVisible();
  // The shell is 100dvh: the document itself is exactly one viewport tall.
  const doc = await page.evaluate(() => ({ sh: document.documentElement.scrollHeight, ih: window.innerHeight, sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  expect(doc.sh).toBe(doc.ih);
  expect(doc.sw).toBe(doc.iw);
  // …but the content column may scroll when a view is taller than the viewport.
  await expect(page.locator('.lk-shell__content')).toBeVisible();
});

test('Overview is the default view and the Vault panels are hidden, not gone', async ({ page }) => {
  await gotoApp(page);
  await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Check it in one minute' })).toBeVisible();
  await expect(page.locator('#proof-band')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Live vault state' })).toBeHidden();
  await expect(page.locator('#live-vault')).toHaveCount(1);
});

test('clicking a sidebar item switches the view and updates the hash', async ({ page }) => {
  await gotoApp(page);
  await page.getByRole('tab', { name: 'Vault' }).click();
  await expect(page).toHaveURL(/\/app#vault$/);
  await expect(page.getByRole('tab', { name: 'Vault' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Your vault, live.' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Live vault state' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Check it in one minute' })).toBeHidden();
  await page.getByRole('tab', { name: 'Proof' }).click();
  await expect(page).toHaveURL(/\/app#proof$/);
  await expect(page.getByRole('heading', { name: 'Every move, on chain.' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Audit trail' })).toBeVisible();
  await page.getByRole('tab', { name: 'Actions' }).click();
  await expect(page).toHaveURL(/\/app#act$/);
  await expect(page.getByRole('heading', { name: 'Do something real.' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Do something real — create, request, release' })).toBeVisible();
});

test('deep links open their view: #proof, #act, and section anchors', async ({ page }) => {
  await gotoApp(page, '#proof');
  await expect(page.getByRole('tab', { name: 'Proof' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Audit trail' })).toBeVisible();

  await gotoApp(page, '#act');
  await expect(page.getByRole('tab', { name: 'Actions' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Key file — your decryption key' })).toBeVisible();

  // A section anchor opens the view holding the section and scrolls to it.
  await gotoApp(page, '#wallet');
  await expect(page.getByRole('tab', { name: 'Vault' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Connect wallet' })).toBeVisible();
  await expect(page.locator('#wallet')).toBeInViewport();
});

test('back and forward move between views', async ({ page }) => {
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

test('a flow-stepper link opens the view holding its section', async ({ page }) => {
  await gotoApp(page);
  await page.getByText('2 · See the live vault state', { exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Vault' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Live vault state' })).toBeVisible();
  await expect(page.locator('#live-vault')).toBeInViewport();
  await expect(page).toHaveURL(/\/app#live-vault$/);
});

test('arrow keys move between sidebar items', async ({ page }) => {
  await gotoApp(page);
  const overview = page.getByRole('tab', { name: 'Overview' });
  await overview.click();
  await overview.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Vault' })).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/\/app#vault$/);
  await page.getByRole('tab', { name: 'Vault' }).press('ArrowLeft');
  await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
});

test('the summary rail shows the same live counts as the Vault view', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await gotoApp(page);
  // The live vault read is 11+ sequential eth_calls — give it a minute.
  await expect(page.locator('.lk-shell__rail-rows')).toContainText('Requests on chain', { timeout: 60_000 });
  const rail = await page.locator('.lk-shell__rail-rows').evaluate((el) => {
    const get = (label: string) => {
      const row = [...el.querySelectorAll('div')].find((d) => d.querySelector('dt')?.textContent?.trim() === label);
      return Number(row?.querySelector('dd')?.textContent?.trim() ?? NaN);
    };
    return { total: get('Requests on chain'), pending: get('Pending'), delay: get('In delay'), released: get('Released'), vetoed: get('Vetoed') };
  });
  expect(rail.total, `rail: ${JSON.stringify(rail)}`).toBeGreaterThan(0);
  expect(rail.total).toBe(rail.pending + rail.delay + rail.released + rail.vetoed);
  // The Vault view's own counts agree with the rail — one live read, two presentations.
  await page.getByRole('tab', { name: 'Vault' }).click();
  await expect(page.locator('#live-vault')).toContainText('requests on chain', { timeout: 60_000 });
  const vaultTotal = await page.locator('#live-vault .lk-facts__row').evaluateAll((rows) => {
    const row = rows.find((r) => r.querySelector('.lk-facts__label')?.textContent?.trim() === 'Requests');
    return Number(row?.querySelector('.lk-facts__value')?.textContent?.match(/\d+/)?.[0] ?? NaN);
  });
  expect(vaultTotal).toBe(rail.total);
});

test('primary actions work: Overview connects, Proof opens the explorer', async ({ page }) => {
  await gotoApp(page);
  await page.getByRole('button', { name: 'Connect QoreX', exact: true }).first().click();
  await expect(page).toHaveURL(/\/app#vault$/);
  await expect(page.getByRole('heading', { name: 'Connect wallet' })).toBeVisible();
  await expect(page.locator('#wallet')).toBeInViewport();
  // The wallet's own Connect button receives focus — the action leads somewhere real.
  await expect(page.locator('#wallet .lk-btn--primary')).toBeFocused();
  await page.getByRole('tab', { name: 'Proof' }).click();
  // Scoped to the view head: the registry panel links the same words.
  const explorer = page.locator('header.lk-viewhead').getByRole('link', { name: 'Open the Diana explorer' });
  await expect(explorer).toBeVisible();
  await expect(explorer).toHaveAttribute('href', /https:\/\/explore\.qore\.network\/address\/0x51aa71dea80f6cc75209a4926f8ec8dd029a2ee4/);
});

test('mobile: bottom nav switches views, no hamburger, no horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await gotoApp(page);
  await expect(page.locator('.lk-shell__side')).toBeHidden();
  await expect(page.locator('.lk-sidebartoggle')).toHaveCount(0);
  const bar = page.locator('.lk-shell__mobilebar');
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: 'Proof' }).click();
  await expect(page).toHaveURL(/\/app#proof$/);
  await expect(page.getByRole('heading', { name: 'Audit trail' })).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Proof' })).toHaveAttribute('aria-current', 'page');
  await bar.getByRole('button', { name: 'Vault' }).click();
  await expect(page).toHaveURL(/\/app#vault$/);
  await expect(page.getByRole('heading', { name: 'Live vault state' })).toBeVisible();
  await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  expect(errors).toEqual([]);
});

test('tablet 820: sidebar visible, rail hidden, document never scrolls', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 900 });
  await gotoApp(page);
  await expect(page.locator('.lk-shell__side')).toBeVisible();
  await expect(page.locator('.lk-shell__rail')).toBeHidden();
  await expect(page.locator('.lk-shell__mobilebar')).toBeHidden();
  const doc = await page.evaluate(() => ({ sh: document.documentElement.scrollHeight, ih: window.innerHeight, sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  expect(doc.sh).toBe(doc.ih);
  expect(doc.sw).toBe(doc.iw);
});

test('panel text passes WCAG contrast on the dark shell (paper-on-paper regression)', async ({ page }) => {
  await gotoApp(page, '#vault');
  await expect(page.locator('#live-vault')).toContainText('requests on chain', { timeout: 60_000 });
  // The shell sets paper text on a dark ground; the light panels must reset
  // it to ink, or headings, fact values and table cells render
  // paper-on-paper and vanish. Caught by the live screenshots, 30 Nov 2026.
  const ratios = await page.evaluate(() => {
    const lum = (rgb: string) => {
      const m = rgb.match(/[\d.]+/g)!.map(Number);
      const f = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
      return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]);
    };
    const ratio = (fg: string, bg: string) => {
      const l1 = lum(fg), l2 = lum(bg);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };
    const bgOf = (el: Element) => {
      let n: Element | null = el;
      while (n) {
        const bg = getComputedStyle(n).backgroundColor;
        if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') return bg;
        n = n.parentElement;
      }
      return 'rgb(255, 255, 255)';
    };
    const out: Record<string, number> = {};
    for (const [name, sel] of [
      ['panel h2', '#live-vault h2'],
      ['fact value', '#live-vault .lk-facts__value'],
      ['panel lead', '#wallet .lk-panel__lead'],
      ['table cell', '#live-vault .lk-table td'],
    ] as const) {
      const el = document.querySelector(sel);
      if (!el) { out[name] = -1; continue; }
      out[name] = Math.round(ratio(getComputedStyle(el).color, bgOf(el)) * 10) / 10;
    }
    return out;
  });
  for (const [name, r] of Object.entries(ratios)) {
    expect(r, `${name} contrast ${r}`).toBeGreaterThanOrEqual(4.5);
  }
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
