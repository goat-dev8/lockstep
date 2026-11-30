/**
 * B4 key-file tests — the Pattern C key file in the real browser.
 *
 * No wallet is installed, so these tests prove the browser half only:
 * the page generates an ML-KEM-1024 key with @qorechain/qoreseal, wraps
 * it in a passphrase-encrypted key file, downloads it, re-imports it,
 * and seals/opens a test share. The live Diana half is pattern-c.spec.ts.
 */
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

/** Open the third action card (Approve · Veto · Re-seal) and the
    member-tools fold — the key file lives inside both (round 3). */
async function openMemberTools(page: Page) {
  await page.locator('.lk-actcard', { hasText: 'Approve · Veto · Re-seal' }).click();
  await page.locator('#member-tools > summary').click();
  await expect(page.getByRole('heading', { name: 'Key file — your decryption key' })).toBeVisible();
}

test('key file: generate identity, decryption check, download, re-import', async ({ page }) => {
  await page.goto('/app#act');
  await openMemberTools(page);

  await page.getByLabel('Key file passphrase').fill('test-passphrase-123');
  await page.getByRole('button', { name: 'Generate my browser identity' }).click();
  await expect(page.locator('#b4-keyfile [role="status"]')).toContainText('Browser identity generated in this page', { timeout: 30_000 });
  await expect(page.getByText(/KEM public key hash/)).toBeVisible();

  await page.getByRole('button', { name: 'Decryption check' }).click();
  await expect(page.locator('#b4-keyfile [role="status"]')).toContainText('Decryption check passed', { timeout: 30_000 });

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download key file' }).click();
  const download = await downloadPromise;
  const path = '/tmp/b4-keyfile-playwright.json';
  await download.saveAs(path);
  const kf = JSON.parse(readFileSync(path, 'utf8'));
  expect(kf.magic).toBe('lockstep-keyfile-v1');
  expect(kf.evmAddress).toMatch(/^0x[0-9a-fA-F]{40}$/);
  expect(kf.kemPublicKey).toBeTruthy();
  expect(kf.encrypted.ciphertext).toBeTruthy();
  expect(JSON.stringify(kf)).not.toContain('abandon');

  // Re-import the file we just downloaded (same passphrase) — the page
  // must recover the same identity.
  await page.setInputFiles('input[aria-label="Import key file"]', path);
  await expect(page.locator('#b4-keyfile [role="status"]')).toContainText('Key file opened:', { timeout: 30_000 });
});

test('key file: a wrong passphrase does not open the file', async ({ page }) => {
  await page.goto('/app#act');
  await openMemberTools(page);
  await page.getByLabel('Key file passphrase').fill('test-passphrase-123');
  await page.getByRole('button', { name: 'Generate my browser identity' }).click();
  await expect(page.locator('#b4-keyfile [role="status"]')).toContainText('Browser identity generated', { timeout: 30_000 });
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download key file' }).click();
  const download = await downloadPromise;
  const path = '/tmp/b4-keyfile-wrong-pass.json';
  await download.saveAs(path);

  await page.getByLabel('Key file passphrase').fill('a totally different passphrase');
  await page.setInputFiles('input[aria-label="Import key file"]', path);
  await expect(page.locator('#b4-keyfile [role="alert"]')).toContainText('Wrong passphrase', { timeout: 30_000 });
});

test('Pattern A panel states the live gate and the native lane honestly', async ({ page }) => {
  await page.goto('/app#act');
  await page.locator('.lk-actcard', { hasText: 'Approve · Veto · Re-seal' }).click();
  await expect(page.getByRole('heading', { name: 'Member card & approvals with QoreX' })).toBeVisible();
  await expect(page.getByText('signArbitrary advertised: no')).toBeVisible();
  // Probe A passed live 29 Nov 2026 — the gate is LIVE, not PROBE-GATED.
  await expect(page.getByText('Gate: LIVE')).toBeVisible();
  await expect(page.getByText('probe A passed 29 Nov 2026')).toBeVisible();
  // No wallet is connected, so the card button stays disabled rather than
  // pretending a signature is possible.
  await expect(page.getByRole('button', { name: 'Sign my card with QoreX' })).toBeDisabled();
});
