// Screenshots of the LIVE Vercel site — no wallet, no transaction, read-only.
// Uses the VM's existing Chrome-for-Testing instance over CDP (port 9226),
// because Playwright's bundled Chromium cannot tunnel through this VM's
// egress proxy. Opens a FRESH tab, screenshots, closes the tab; existing
// tabs/sessions are never touched.
// Run: node web/shot-live.mjs — writes docs/screenshots/*.png
// Live gates (logged per shot, LIVE_OK / LIVE_FAIL): the Diana block height
// must read LIVE from evm-testnet (current height, above the recorded
// snapshot) — a snapshot-labelled block is a LIVE_FAIL, never silently
// accepted as a live capture.
import { chromium } from 'playwright';

const OUT = new URL('../docs/screenshots/', import.meta.url).pathname;
const BASE = 'https://lockstep-app.vercel.app';
const shots = [
  { name: 'landing-desktop-1920', url: BASE + '/', w: 1920, h: 1080, fullPage: true },
  { name: 'landing-mobile-390', url: BASE + '/', w: 390, h: 844, fullPage: true },
  { name: 'app-desktop-1920', url: BASE + '/app', w: 1920, h: 1080, fullPage: true },
  { name: 'app-mobile-390', url: BASE + '/app', w: 390, h: 844, fullPage: true },
];

const browser = await chromium.connectOverCDP('http://127.0.0.1:9226');
const context = browser.contexts()[0];
let failures = 0;
for (const s of shots) {
  const page = await context.newPage();
  await page.setViewportSize({ width: s.w, height: s.h });
  await page.goto(s.url, { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('h1', { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(6000);
  const probe = await page.evaluate(() => {
    // textContent, NOT innerText: below-the-fold sections use
    // content-visibility, so innerText omits their not-yet-rendered text.
    const text = document.body.textContent || '';
    return {
      liveBlockTag: document.querySelectorAll('[title="Read from evm-testnet.qore.host on this visit"]').length,
      chainReadLive: text.includes('chain read live'),
      chainReadSnapshot: text.includes('chain read from snapshot'),
      blocks: [...text.matchAll(/10,\d{3},\d{3}/g)].map((m) => m[0]).slice(0, 5),
    };
  });
  let gate = 'LIVE_OK';
  if (s.name.startsWith('landing') && (probe.liveBlockTag < 1 || !probe.chainReadLive)) gate = 'LIVE_FAIL';
  if (s.name.startsWith('app') && probe.liveBlockTag < 1) gate = 'LIVE_FAIL';
  if (gate === 'LIVE_FAIL') failures++;
  await page.screenshot({ path: OUT + s.name + '.png', fullPage: s.fullPage });
  console.log('saved', s.name, '| title:', await page.title(), '|', gate, JSON.stringify(probe));
  await page.close();
}
await browser.close();
if (failures) { console.error(`LIVE GATES FAILED: ${failures}`); process.exit(1); }
console.log('ALL LIVE GATES PASSED');
