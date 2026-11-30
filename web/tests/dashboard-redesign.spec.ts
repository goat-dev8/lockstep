/**
 * Dashboard full redesign on /app (30 Nov 2026): RELAY-model app shell.
 * Replaces the rejected sidebar build — no site header, no hero, no
 * footer inside the dashboard; the shell is a dark vault room.
 * Round 4 (30 Nov 2026): ONE clean document scroll, NO inner scrolling
 * columns ever — the sidebar is sticky, the topbar is sticky, the
 * content column and the live table wrap never scroll internally, so
 * nothing is ever clipped from below. Sidebar left ONLY (round 3: the
 * right summary rail is gone — the summary is a dark card in the
 * Overview content), bottom nav on phones. One huge headline + one
 * primary action per view.
 *
 * - Overview is the default view: flow stepper + proof band visible, the
 *   Vault view's panels hidden (still in the DOM — panels stay mounted so
 *   wallet input and action forms keep their state across switches).
 * - Clicking a sidebar item updates the URL hash; a deep link opens its
 *   view; back/forward moves between views; arrow keys move between items.
 * - A flow-stepper link opens the view holding its target and scrolls
 *   to it inside the content column.
 * - The Actions tab is a deck of three dark selection cards (round 3) —
 *   Create / Request / Approve · Veto · Re-seal — the form opens below
 *   the selected card; the key file + no-QoreX member fold closed in
 *   member tools under the third card.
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

test('the shell replaces header + hero: no nav, no hero, one document scroll', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await gotoApp(page);
  await expect(page.locator('header.lk-nav, .lk-nav')).toHaveCount(0);
  await expect(page.locator('.lk-apphero')).toHaveCount(0);
  await expect(page.locator('.lk-shell')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'The vault is live.' })).toBeVisible();
  await expect(page.locator('.lk-shell__side')).toBeVisible();
  // Round 3: ONE sidebar only — the right summary rail is gone; the
  // summary is a dark card in the Overview content instead.
  await expect(page.locator('.lk-shell__rail')).toHaveCount(0);
  await expect(page.locator('.lk-sumcard')).toBeVisible();
  // Round 4: ONE clean document scroll, NO inner scrolling columns —
  // the content column, the sticky sidebar and the table wrap never
  // overflow vertically, so nothing is clipped from below.
  const m = await page.evaluate(() => {
    const at = (sel: string) => {
      const el = document.querySelector(sel);
      return el ? el.scrollHeight - el.clientHeight : null;
    };
    return {
      docW: document.documentElement.scrollWidth, iw: window.innerWidth,
      contentV: at('.lk-shell__content'), sideV: at('.lk-shell__side'), wrapV: at('.lk-shell .lk-tablewrap'),
    };
  });
  expect(m.docW).toBe(m.iw);
  expect(m.contentV).toBe(0);
  expect(m.sideV).toBe(0);
  await expect(page.locator('.lk-shell__content')).toBeVisible();
});

test('sidebar status card: big number + one-line meta, selected tab is a hairline not a block', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await gotoApp(page);
  await expect(page.locator('.lk-sumcard__stats')).toContainText('Requests on chain', { timeout: 60_000 });
  // The status meta ("Diana · 11,005,935") is one line, never wrapped:
  // nowrap + no horizontal overflow inside the card.
  const meta = await page.locator('.lk-shell__status-meta').evaluate((el) => ({
    ws: getComputedStyle(el).whiteSpace,
    over: el.scrollWidth - el.clientWidth,
    text: el.textContent ?? '',
  }));
  expect(meta.ws).toBe('nowrap');
  expect(meta.over, `status meta overflows: "${meta.text}"`).toBe(0);
  expect(meta.text).toMatch(/Diana · [\d,]+/);
  // The big number row shows the live request count on one line.
  const big = await page.locator('.lk-shell__status-big b').textContent();
  expect(Number(big?.trim()), `status big number "${big}"`).toBeGreaterThan(0);
  // The vault facts strip fills the sidebar's dead space with real constants.
  await expect(page.locator('.lk-shell__fact', { hasText: 'Quorum' })).toContainText('2 of 3');
  await expect(page.locator('.lk-shell__fact', { hasText: 'Delay blocks' })).toContainText('10');
  await expect(page.locator('.lk-shell__fact', { hasText: 'Diana chain' })).toContainText('9800');
  // The selected tab is NOT a filled block: a seal-red gradient wash +
  // a 2px inset hairline on the left edge, with a seal number chip.
  const sel = await page.getByRole('tab', { name: 'Overview' }).evaluate((el) => {
    const cs = getComputedStyle(el);
    return { bgImage: cs.backgroundImage, boxShadow: cs.boxShadow, bgColor: cs.backgroundColor };
  });
  expect(sel.bgImage).toContain('linear-gradient');
  expect(sel.boxShadow).toContain('inset');
  expect(sel.boxShadow).toContain('2px');
  expect(sel.bgColor, 'selected tab must not be a solid fill').toBe('rgba(0, 0, 0, 0)');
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
  // The Actions tab is a deck of three dark cards — the create form is
  // open below the selected (first) card.
  await expect(page.locator('.lk-actcard')).toHaveCount(3);
  await expect(page.locator('.lk-actcard').first()).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('heading', { name: 'Create a secret' })).toBeVisible();
});

test('tab switch is instant: a scrolled view returns to the top at once', async ({ page }) => {
  // Round 5: Lenis runs on the landing only — /app scrolls natively, so a
  // tab switch must land at scrollY 0 immediately, not glide there.
  await page.setViewportSize({ width: 1440, height: 900 });
  await gotoApp(page, '#vault');
  await expect(page.locator('#live-vault')).toContainText('requests on chain', { timeout: 60_000 });
  // Scroll to the bottom of the tall Vault view, then wait for the scroll
  // position to settle well past the top.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(200);
  await page.getByRole('tab', { name: 'Overview' }).click();
  // The scroll must already be at the top 300 ms after the click: an
  // instant jump lands in one frame, while a Lenis glide from this far
  // down is still mid-flight at 300 ms. (A wall-clock bound on the whole
  // click→top round trip flaked under suite load — the click itself can
  // take hundreds of ms to dispatch on a busy VM — so the assertion is
  // on the scroll position at a fixed delay after the click, not on the
  // round-trip time.)
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.getByRole('heading', { name: 'The vault is live.' })).toBeVisible();
});

test('deep links open their view: #proof, #act, and section anchors', async ({ page }) => {
  await gotoApp(page, '#proof');
  await expect(page.getByRole('tab', { name: 'Proof' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Audit trail' })).toBeVisible();

  await gotoApp(page, '#act');
  await expect(page.getByRole('tab', { name: 'Actions' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.lk-actcard')).toHaveCount(3);
  await expect(page.getByRole('heading', { name: 'Create a secret' })).toBeVisible();

  // A B4 section anchor selects the third card and opens member tools.
  await gotoApp(page, '#b4-keyfile');
  await expect(page.getByRole('tab', { name: 'Actions' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.lk-actcard', { hasText: 'Approve · Veto · Re-seal' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('heading', { name: 'Key file — your decryption key' })).toBeVisible();
  await expect(page.locator('#b4-keyfile')).toBeInViewport();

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

test('the summary card shows the same live counts as the Vault view', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await gotoApp(page);
  // The live vault read is 11+ sequential eth_calls — give it a minute.
  await expect(page.locator('.lk-sumcard__stats')).toContainText('Requests on chain', { timeout: 60_000 });
  const card = await page.locator('.lk-sumcard').evaluate((el) => {
    const stats = [...el.querySelectorAll('.lk-sumcard__stat')].map((s) => Number(s.querySelector('b')?.textContent?.trim() ?? NaN));
    const foot = el.querySelector('.lk-sumcard__foot')?.textContent ?? '';
    const get = (label: string) => Number(foot.match(new RegExp(`${label} (\\d+)`))?.[1] ?? NaN);
    return { total: stats[0], pending: stats[1], actionable: stats[2], delay: get('In delay'), released: get('Released'), vetoed: get('Vetoed') };
  });
  expect(card.total, `card: ${JSON.stringify(card)}`).toBeGreaterThan(0);
  expect(card.total).toBe(card.pending + card.delay + card.released + card.vetoed);
  expect(card.pending).toBeGreaterThanOrEqual(card.actionable);
  // The Vault view's own counts agree with the card — one live read, two presentations.
  await page.getByRole('tab', { name: 'Vault' }).click();
  await expect(page.locator('#live-vault')).toContainText('requests on chain', { timeout: 60_000 });
  const vaultTotal = await page.locator('#live-vault .lk-facts__row').evaluateAll((rows) => {
    const row = rows.find((r) => r.querySelector('.lk-facts__label')?.textContent?.trim() === 'Requests');
    return Number(row?.querySelector('.lk-facts__value')?.textContent?.match(/\d+/)?.[0] ?? NaN);
  });
  expect(vaultTotal).toBe(card.total);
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

test('tablet 820: sidebar visible, no second sidebar, no inner scroll', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 900 });
  await gotoApp(page);
  await expect(page.locator('.lk-shell__side')).toBeVisible();
  await expect(page.locator('.lk-shell__rail')).toHaveCount(0);
  await expect(page.locator('.lk-shell__mobilebar')).toBeHidden();
  const m = await page.evaluate(() => {
    const at = (sel: string) => {
      const el = document.querySelector(sel);
      return el ? el.scrollHeight - el.clientHeight : null;
    };
    return {
      docW: document.documentElement.scrollWidth, iw: window.innerWidth,
      contentV: at('.lk-shell__content'), sideV: at('.lk-shell__side'),
    };
  });
  expect(m.docW).toBe(m.iw);
  expect(m.contentV).toBe(0);
  expect(m.sideV).toBe(0);
});

test('panel text passes WCAG contrast on the dark shell (paper-on-paper regression)', async ({ page }) => {
  // Round 2 shipped light panels with paper text — headings, fact values
  // and table cells rendered paper-on-paper and vanished. Round 3 makes
  // every panel dark, so the same selectors must now pass on dark grounds.
  // Caught by the live screenshots, 30 Nov 2026.
  const ratiosFor = async (selectors: ReadonlyArray<readonly [string, string]>) =>
    page.evaluate((sels) => {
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
        // Composite translucent backgrounds over their parents: a 14% seal
        // wash over the dark panel is dark maroon-navy, not solid seal red
        // (the old version returned the wash's own rgb and ignored alpha,
        // so it measured the caption against pure seal red).
        const layers: Array<[number, number, number, number]> = [];
        let n: Element | null = el;
        while (n) {
          const bg = getComputedStyle(n).backgroundColor;
          const m = bg?.match(/[\d.]+/g)?.map(Number);
          if (m && m.length >= 3) layers.push([m[0], m[1], m[2], m.length === 4 ? m[3] : 1]);
          n = n.parentElement;
        }
        let r = 255, g = 255, b = 255;
        // Outermost first: every layer paints OVER the one below it, opaque
        // or not — never stop at an opaque outer layer, the inner panel
        // still paints over the page background.
        for (const [cr, cg, cb, a] of layers.reverse()) {
          r = cr * a + r * (1 - a);
          g = cg * a + g * (1 - a);
          b = cb * a + b * (1 - a);
        }
        return `rgb(${r}, ${g}, ${b})`;
      };
      const out: Record<string, number> = {};
      for (const [name, sel] of sels) {
        const el = document.querySelector(sel);
        if (!el) { out[name] = -1; continue; }
        out[name] = Math.round(ratio(getComputedStyle(el).color, bgOf(el)) * 10) / 10;
      }
      return out;
    }, selectors);
  const check = (ratios: Record<string, number>) => {
    for (const [name, r] of Object.entries(ratios)) {
      expect(r, `${name} contrast ${r}`).toBeGreaterThanOrEqual(4.5);
    }
  };

  await gotoApp(page, '#vault');
  await expect(page.locator('#live-vault')).toContainText('requests on chain', { timeout: 60_000 });
  check(await ratiosFor([
    ['panel h2', '#live-vault h2'],
    ['fact value', '#live-vault .lk-facts__value'],
    ['panel lead', '#wallet .lk-panel__lead'],
    ['table cell', '#live-vault .lk-table td'],
  ]));

  // The action deck and the summary card are dark too — same bar.
  await gotoApp(page, '#act');
  check(await ratiosFor([
    ['action card title', '.lk-actcard__title'],
    ['action card caption', '.lk-actcard__cap'],
    ['action card meta', '.lk-actcard__meta'],
    ['create panel lead', '#vault-actions .lk-panel__lead'],
  ]));
  await gotoApp(page);
  await expect(page.locator('.lk-sumcard__stats')).toContainText('Requests on chain', { timeout: 60_000 });
  check(await ratiosFor([
    ['summary stat number', '.lk-sumcard__stat b'],
    ['summary stat label', '.lk-sumcard__stat span'],
    ['summary foot', '.lk-sumcard__foot'],
  ]));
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

test('action cards select: aria-pressed, check badge, form opens below the card', async ({ page }) => {
  await gotoApp(page, '#act');
  const cards = page.locator('.lk-actcard');
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await expect(cards.nth(1)).toHaveAttribute('aria-pressed', 'false');
  await expect(cards.nth(2)).toHaveAttribute('aria-pressed', 'false');
  // The selected card shows its seal check badge; the others do not.
  await expect(cards.nth(0).locator('.lk-actcard__check')).toBeVisible();
  await expect(cards.nth(1).locator('.lk-actcard__check')).toBeHidden();
  // The create form is open below the selected card; the request form is hidden.
  await expect(page.getByRole('heading', { name: 'Create a secret' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Request a release' })).toBeHidden();
  // Selecting the second card opens the request form and hides create.
  await cards.nth(1).click();
  await expect(cards.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(cards.nth(0)).toHaveAttribute('aria-pressed', 'false');
  await expect(cards.nth(1).locator('.lk-actcard__check')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Request a release' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Create a secret' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Open request on chain' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Release on chain' })).toBeVisible();
  // Selecting the third card shows the QoreX panel; member tools stay folded.
  await cards.nth(2).click();
  await expect(page.getByRole('heading', { name: 'Member card & approvals with QoreX' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Key file — your decryption key' })).toBeHidden();
  await page.locator('#member-tools > summary').click();
  await expect(page.getByRole('heading', { name: 'Key file — your decryption key' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Member without QoreX — this browser' })).toBeVisible();
});

test('no paper card anywhere in the dark shell', async ({ page }) => {
  // Round 3: the white paper card pasted into the dark shell is gone —
  // every panel, card and fact row inside .lk-shell is dark.
  for (const hash of ['', '#vault', '#act', '#proof']) {
    await gotoApp(page, hash);
    const paper = await page.evaluate(() => {
      const bad: string[] = [];
      const lum = (rgb: string) => {
        const m = rgb.match(/[\d.]+/g)!.map(Number);
        const f = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
        return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]);
      };
      document.querySelectorAll('.lk-shell .lk-panel, .lk-shell .lk-card, .lk-shell .lk-actcard, .lk-shell .lk-sumcard').forEach((el) => {
        const bg = getComputedStyle(el).backgroundColor;
        if (bg && lum(bg) > 0.5) bad.push(`${el.className} bg=${bg}`);
      });
      return bad;
    });
    expect(paper, `paper backgrounds on ${hash || '#overview'}`).toEqual([]);
  }
});

test('single document scroll: first paint shows headline + CTA + first panel, nothing clipped', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  // Round 4: the document scrolls; no column ever scrolls internally.
  // Every view's content column, sidebar and table wrap have zero
  // vertical overflow — the "Create a secret" panel can no longer be
  // cut off at the bottom of an inner column.
  for (const [hash, firstPanel] of [
    ['', '#flow-stepper'],
    ['#vault', '#wallet'],
    ['#act', '#vault-actions'],
    ['#proof', '#walkthrough'],
  ] as const) {
    await gotoApp(page, hash);
    const m = await page.evaluate(() => {
      const at = (sel: string) => {
        const el = document.querySelector(sel);
        return el ? el.scrollHeight - el.clientHeight : null;
      };
      return {
        docH: document.documentElement.scrollHeight, ih: window.innerHeight,
        docW: document.documentElement.scrollWidth, iw: window.innerWidth,
        contentV: at('.lk-shell__content'), sideV: at('.lk-shell__side'), wrapV: at('.lk-shell .lk-tablewrap'),
      };
    });
    expect(m.docW, `${hash || '#overview'} horizontal overflow`).toBe(m.iw);
    expect(m.contentV, `${hash || '#overview'} content column overflow`).toBe(0);
    expect(m.sideV, `${hash || '#overview'} sidebar overflow`).toBe(0);
    if (m.wrapV !== null) expect(m.wrapV, `${hash || '#overview'} table wrap overflow`).toBe(0);
    // First paint: the view headline, its primary action and the first
    // panel are all in the viewport without scrolling the document.
    await expect(page.locator('header.lk-viewhead h1')).toBeInViewport();
    await expect(page.locator('header.lk-viewhead .lk-viewhead__cta')).toBeInViewport();
    await expect(page.locator(firstPanel)).toBeInViewport();
  }
  // The whole Actions form is reachable by scrolling the document to
  // the bottom — the submit button lands fully in view, not clipped.
  await gotoApp(page, '#act');
  await page.getByRole('button', { name: 'Create secret on chain' }).scrollIntoViewIfNeeded();
  await expect(page.getByRole('button', { name: 'Create secret on chain' })).toBeInViewport();
  const clipped = await page.getByRole('button', { name: 'Create secret on chain' }).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.bottom > window.innerHeight || r.top < 0;
  });
  expect(clipped, 'create button clipped by the viewport').toBe(false);
  // The sidebar foot stays in view at 1440×900: the sticky sidebar
  // fits the viewport (it has no scroll of its own).
  const foot = await page.locator('.lk-shell__foot').evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, ih: window.innerHeight };
  });
  expect(foot.bottom, `sidebar foot bottom ${foot.bottom} vs viewport ${foot.ih}`).toBeLessThanOrEqual(foot.ih);
});
