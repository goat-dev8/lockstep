/**
 * Pattern C live end-to-end on Diana (B4) — the browser half.
 *
 * 1. The PAGE generates a fresh browser identity (ML-DSA-87 + ML-KEM-1024)
 *    and exports the encrypted key file (download).
 * 2. The Node half (probes/npm/pattern-c-live.mjs) funds that identity
 *    from member0, registers its ML-DSA-87 key with PoP, deploys a
 *    THROWAWAY B4 test vault, and creates a 2-of-3 secret + request in
 *    which the fresh identity is member 3 (index 2).
 * 3. The PAGE registers the identity's KEM card and approves the request
 *    with its own ML-DSA-87 key — both as live EVM txs from the page.
 * 4. The test asserts on chain (eth_call): getCard exists, getRequest
 *    approvalCount == 1.
 *
 * The production vault (0x207b05a5…) is NOT touched: it still runs the
 * old bytecode, which verifies raw messages, while the B4 page signs
 * prefixed bytes — so the live proof runs against the throwaway B4 vault
 * and says so. No mocks anywhere in this file: every step is a live
 * Diana tx or eth_call.
 */
import { expect, test } from '@playwright/test';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

test.setTimeout(420_000);

const PROBES = '/home/hatch/workspace/qorechain-friend/lockstep/probes/npm';
const EVM_RPC = 'https://evm-testnet.qore.host';

async function ethCall(to: string, data: string): Promise<string> {
  const res = await fetch(EVM_RPC, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }),
  });
  const json = await res.json();
  if (json.error) throw new Error(`eth_call failed: ${json.error.message}`);
  return json.result as string;
}

test('Pattern C: fresh browser identity registers, cards, and approves live on Diana', async ({ page }) => {
  await page.goto('/app#act');

  // The key file lives under the third action card, inside member tools.
  await page.locator('.lk-actcard', { hasText: 'Approve · Veto · Re-seal' }).click();
  await page.locator('#member-tools > summary').click();
  await expect(page.getByRole('heading', { name: 'Key file — your decryption key' })).toBeVisible();

  // 1. Generate the identity in the page and export the key file.
  await page.getByLabel('Key file passphrase').fill('test-passphrase-123');
  await page.getByRole('button', { name: 'Generate my browser identity' }).click();
  await expect(page.locator('#b4-keyfile [role="status"]')).toContainText('Browser identity generated in this page', { timeout: 60_000 });
  // The status line carries the full generated address (the Identity row
  // also shows it, but its label is ambiguous in a hasText match: the
  // Recovery row mentions "identity" too).
  const statusText = (await page.locator('#b4-keyfile [role="status"]').textContent()) ?? '';
  const cosmos = statusText.match(/qor1[0-9a-z]+/)?.[0];
  expect(cosmos, 'page shows a qor1 address').toBeTruthy();

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download key file' }).click();
  const download = await downloadPromise;
  const keyfilePath = '/tmp/pattern-c-e2e-keyfile.json';
  await download.saveAs(keyfilePath);
  const kf = JSON.parse(readFileSync(keyfilePath, 'utf8'));
  expect(kf.magic).toBe('lockstep-keyfile-v1');

  // 2. Node half: fund + register + throwaway B4 vault + secret + request.
  const outPath = '/tmp/pattern-c-e2e.json';
  execSync(
    `node ${PROBES}/pattern-c-live.mjs --keyfile ${keyfilePath} --passphrase 'test-passphrase-123' --out ${outPath}`,
    { timeout: 300_000, stdio: 'inherit' },
  );
  const out = JSON.parse(readFileSync(outPath, 'utf8'));
  expect(out.fresh.cosmos).toBe(cosmos);
  expect(out.steps.pqcStatus.registered).toBe(true);
  expect(out.steps.pqcStatus.possessionProven).toBe(true);
  const testVault: string = out.testVault.address;
  const requestId: number = out.requestId;
  expect(out.memberIdx).toBe(2);
  console.log(`test vault ${testVault} request ${requestId} memberIdx 2`);

  // 3a. The page registers its KEM card on the test vault (live EVM tx).
  await page.getByLabel('Vault address').fill(testVault);
  await page.getByRole('button', { name: 'Register my KEM card' }).click();
  await expect(page.locator('#b4-pattern-c [role="status"]')).toContainText('Card registered on chain: tx 0x', { timeout: 120_000 });

  // 3b. The page approves the request with its own ML-DSA-87 key (live EVM tx).
  // exact: the Actions panel also has a "Request id to release" input.
  await page.getByLabel('Request id', { exact: true }).fill(String(requestId));
  await page.getByLabel('Member index').fill('2');
  await page.getByRole('button', { name: 'Approve with this browser' }).click();
  await expect(page.locator('#b4-pattern-c [role="status"]')).toContainText('Approved on chain: tx 0x', { timeout: 120_000 });

  // 4. On-chain assertions (eth_call, no page involved).
  const { Interface } = await import('ethers');
  const iface = new Interface([
    'function getRequest(uint256 requestId) view returns (bytes32 secretId, address requester, uint256 expiryBlock, uint256 approvalCount, uint256 resealCount, uint256 releaseBlock, uint8 status)',
    'function getCard(address member) view returns (bytes32 kemPubkeyHash, uint256 registeredAt, bool exists)',
  ]);
  const reqRaw = await ethCall(testVault, iface.encodeFunctionData('getRequest', [requestId]));
  const [, , , approvalCount] = iface.decodeFunctionResult('getRequest', reqRaw) as unknown as [string, string, bigint, bigint];
  expect(Number(approvalCount)).toBe(1);
  const cardRaw = await ethCall(testVault, iface.encodeFunctionData('getCard', [out.fresh.evm]));
  const [kemHash, , exists] = iface.decodeFunctionResult('getCard', cardRaw) as unknown as [string, bigint, boolean];
  expect(exists).toBe(true);
  expect(kemHash.toLowerCase()).toBe(out.fresh.kemPubkeyHash.toLowerCase());
});
