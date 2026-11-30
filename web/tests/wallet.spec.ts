/**
 * Smoke tests for the QoreX wallet delivery on /app.
 *
 * No wallet is installed in the test browser, so the honest expectations
 * are the no-wallet paths: the Connect button is visible, clicking it
 * reports that no wallet was detected, the live vault panel (read from
 * Diana with eth_call through the same-origin proxy, no wallet needed)
 * renders, and the page states its no-keys rule. This test never claims
 * a live QoreX connection — that path needs the real extension and is not
 * covered here (see the delivery report).
 *
 * There is deliberately no signing test here: the member-card panel below
 * can ask QoreX to sign (Pattern A, live since probe A passed), but only
 * with the real extension installed; the wallet panel itself never asks
 * for a signature. An approval counts only as an ML-DSA-87 signature
 * checked by pqcVerify on chain, signed in the CLI / QoreX.
 */
import { expect, test } from '@playwright/test';

test('wallet connect button is present and reports no wallet when none is installed', async ({ page }) => {
  await page.goto('/app');
  await page.getByRole('tab', { name: 'Vault' }).click();
  // Scoped to #wallet: the Vault view's headline also offers a Connect
  // QoreX primary action — same job, different button.
  const connect = page.locator('#wallet').getByRole('button', { name: /Connect (QoreX|wallet)/ });
  await expect(connect).toBeVisible();
  await connect.click();
  await expect(page.getByRole('alert')).toContainText('No wallet detected on this page');
});

test('page states its no-keys rule and shows the one-minute judge path', async ({ page }) => {
  await page.goto('/app');
  await expect(page.getByRole('heading', { name: 'Check it in one minute' })).toBeVisible();
  await expect(page.getByText('1 · Connect QoreX', { exact: true })).toBeVisible();
  await expect(page.getByText('2 · See the live vault state', { exact: true })).toBeVisible();
  await expect(page.getByText('3 · Check my membership', { exact: true })).toBeVisible();
  await expect(page.getByText('4 · Do something real', { exact: true })).toBeVisible();
  // The wallet panel lives on the Vault tab.
  await page.getByRole('tab', { name: 'Vault' }).click();
  await expect(page.getByText('This panel never asks for your keys.')).toBeVisible();
});

test('vault actions panel renders and asks to connect first', async ({ page }) => {
  await page.goto('/app');
  await page.getByRole('tab', { name: 'Actions' }).click();
  // The deck: three dark cards, the create form open below the selected card.
  const cards = page.locator('.lk-actcard');
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('heading', { name: 'Create a secret' })).toBeVisible();
  // Scoped to the create panel: the same note also renders in the
  // (hidden) request panel — both panels stay mounted.
  await expect(page.getByLabel('Create a secret').getByText('Connect a wallet above to use these actions.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create secret on chain' })).toBeVisible();
  // The request + release forms live under the second card.
  await cards.nth(1).click();
  await expect(cards.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('heading', { name: 'Request a release' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open request on chain' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Release on chain' })).toBeVisible();
});

test('live vault panel renders live requests and the membership panel asks to connect', async ({ page }) => {
  await page.goto('/app');
  await page.getByRole('tab', { name: 'Vault' }).click();
  await expect(page.getByRole('heading', { name: 'Live vault state' })).toBeVisible();
  // Live read from Diana: requests on chain at delivery time. If the vault
  // gains requests this number grows — assert only that a count rendered.
  // Scoped to #live-vault: the same phrase also appears in the one-minute
  // step ("every request on chain") and in the Vault actions buttons.
  await expect(page.locator('#live-vault').getByText(/request(s)? on chain/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'My membership' })).toBeVisible();
  await expect(page.getByText('Connect QoreX above to see your membership and pending requests.')).toBeVisible();
});
