// Tile screenshots of the LIVE Vercel site — no wallet, no transaction, read-only.
// Uses the VM's existing Chrome-for-Testing instance over CDP (port 9226),
// because Playwright's bundled Chromium cannot tunnel through this VM's
// egress proxy. Opens a FRESH tab per shot, screenshots, closes the tab;
// existing tabs/sessions are never touched.
// Run: node web/shot-tiles.mjs — writes docs/screenshots/tile-*.png
// (1440x900 viewports, fullPage FALSE — one real screen per tile).
// Then convert each PNG to WebP under 180 KB and move the PNGs to backup:
//   python3 -c "from PIL import Image; [Image.open(f'docs/screenshots/{n}.png').save(f'docs/screenshots/{n}.webp','WebP',quality=82,method=6) for n in ['tile-hero','tile-overview','tile-vault','tile-actions','tile-proof']"
// Live gates (logged per shot, LIVE_OK / LIVE_FAIL):
//   hero:     Diana block reads LIVE from evm-testnet (current height).
//   overview: vault address + 16 requests on the page, live block.
//   vault:    sidebar "Vault" clicked, live block.
//   actions:  sidebar "Actions" clicked.
//   proof:    sidebar "Proof" clicked, vault address + 9,179 bytes.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const OUT = new URL('../docs/screenshots/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const BASE = 'https://lockstep-app.vercel.app';
const VAULT = '0x51aa71dea80f6cc75209a4926f8ec8dd029a2ee4';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9226');
const context = browser.contexts()[0];
let failures = 0;
let liveBlock = null;

function gate(name, ok, detail) {
  console.log(`${ok ? 'LIVE_OK ' : 'LIVE_FAIL'} ${name} ${detail || ''}`);
  if (!ok) failures++;
}
async function newPage(path) {
  const page = await context.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(BASE + path, { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('h1', { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(6000);
  return page;
}
async function clickNav(page, text) {
  // The dashboard is a sidebar shell: the content area scrolls inside its
  // own container, so window.scrollTo does nothing. Click the sidebar item.
  const loc = page.getByText(text, { exact: false }).first();
  await loc.waitFor({ timeout: 15000 });
  await loc.click();
  await page.waitForTimeout(2500);
  return true;
}
function readState(page) {
  return page.evaluate((vault) => {
    const t = document.body.textContent || '';
    const blocks = [...t.matchAll(/11,\d{3},\d{3}/g)].map(m => m[0]);
    return {
      liveBlockTag: document.querySelectorAll('[title="Read from evm-testnet.qore.host on this visit"]').length,
      block: blocks[0] || null,
      hasVault: t.includes(vault),
      has16: /16 requests/.test(t),
      has9179: t.includes('9,179'),
    };
  }, VAULT);
}

// 1. hero — landing top viewport
{
  const page = await newPage('/');
  const p = await readState(page);
  liveBlock = p.block;
  gate('tile-hero live Diana block', p.liveBlockTag >= 1 && !!p.block, JSON.stringify(p));
  await page.screenshot({ path: OUT + 'tile-hero.png', fullPage: false });
  await page.close();
}

// 2. overview — /app top viewport
{
  const page = await newPage('/app');
  const p = await readState(page);
  gate('tile-overview live vault state', p.hasVault && p.has16 && !!p.block, JSON.stringify(p));
  await page.screenshot({ path: OUT + 'tile-overview.png', fullPage: false });
  await page.close();
}

// 3. vault — /app, sidebar "Vault" (Wallet + live state)
{
  const page = await newPage('/app');
  const found = await clickNav(page, 'Wallet + live state');
  const p = await readState(page);
  gate('tile-vault section live', found && p.hasVault && !!p.block, JSON.stringify({ found, ...p }));
  await page.screenshot({ path: OUT + 'tile-vault.png', fullPage: false });
  await page.close();
}

// 4. actions — /app, sidebar "Actions" (Create · request · release)
{
  const page = await newPage('/app');
  const found = await clickNav(page, 'Create · request · release');
  const p = await readState(page);
  gate('tile-actions section live', found && !!p.block, JSON.stringify({ found, ...p }));
  await page.screenshot({ path: OUT + 'tile-actions.png', fullPage: false });
  await page.close();
}

// 5. proof — /app, sidebar "Proof" (Audit trail + registry)
{
  const page = await newPage('/app');
  const found = await clickNav(page, 'Audit trail + registry');
  const p = await readState(page);
  gate('tile-proof registry live', found && p.hasVault && p.has9179, JSON.stringify({ found, ...p }));
  await page.screenshot({ path: OUT + 'tile-proof.png', fullPage: false });
  await page.close();
}

await browser.close();
console.log('liveBlock at capture:', liveBlock);
if (failures) { console.error(`LIVE GATES FAILED: ${failures}`); process.exit(1); }
console.log('ALL TILE GATES PASSED');
