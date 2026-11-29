/**
 * Unit tests for web/src/lib/wallet.ts — provider picking, human error
 * messages, live pqcKeyStatus decoding, live vault-state decoding and
 * live my-membership reads.
 *
 * This page is READ-ONLY: there is deliberately no signing test here.
 * An approval counts only as an ML-DSA-87 signature checked by pqcVerify
 * on chain; no classical signature from this page is ever presented as
 * an approval.
 *
 * The pqcKeyStatus / vault vectors are ABI-encoded with ethers from known
 * values, so the decode path is tested against the same encoding the
 * chain produces.
 */
import { describe, expect, it, vi, afterEach } from 'vitest';
import { getAddress, Interface } from 'ethers';
import {
  fetchMyMembership,
  pickQorexDetail,
  readPqcKeyStatus,
  fetchVaultState,
  fetchMyCard,
  fetchApproveMessageData,
  buildCardData,
  requestSignArbitrary,
  SIGN_ARBITRARY_PREFIX,
  shortAddress,
  walletErrorMessage,
  type ProviderDetail,
  type VaultState,
} from './wallet';

afterEach(() => {
  vi.unstubAllGlobals();
});

const SECRET_ID = '0x27b594bbfe1553f428c35faf30e2526507571c82d9054d5c2eba170e0001a43a';
const REQUESTER = '0x33b977ca5cab003fada974ef2fa2bb8aa0702de2';
const MEMBER_2 = '0xDb91e4D9A3A8dC33Bd757717f4ed23baDEABD804';

describe('pickQorexDetail', () => {
  const fake = (rdns: string, name: string): ProviderDetail => ({
    info: { uuid: rdns, name, icon: '', rdns },
    provider: { request: async () => undefined },
  });

  it('picks rdns network.qore.qorex out of several announced wallets', () => {
    const details = [fake('io.metamask', 'MetaMask'), fake('network.qore.qorex', 'QoreX'), fake('com.coinbase.wallet', 'Coinbase')];
    expect(pickQorexDetail(details)?.info.name).toBe('QoreX');
  });

  it('returns undefined when QoreX was not announced', () => {
    expect(pickQorexDetail([fake('io.metamask', 'MetaMask')])).toBeUndefined();
  });
});

describe('readPqcKeyStatus', () => {
  const iface = new Interface([
    'function pqcKeyStatus(address account) view returns (bool registered, uint8 algorithmId, bytes pubkey, bool possessionProven)',
  ]);

  function mockRpc(resultHex: string) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ jsonrpc: '2.0', id: 1, result: resultHex }) })),
    );
  }

  it('decodes a registered ML-DSA-87 key (2,592-byte pubkey, possession proven) as eligible', async () => {
    const pubkey = '0x' + 'ab'.repeat(2592);
    mockRpc(iface.encodeFunctionResult('pqcKeyStatus', [true, 1, pubkey, true]));
    const s = await readPqcKeyStatus(REQUESTER);
    expect(s.registered).toBe(true);
    expect(s.algorithmId).toBe(1);
    expect(s.algorithmName).toBe('ML-DSA-87');
    expect(s.pubkeyBytes).toBe(2592);
    expect(s.possessionProven).toBe(true);
    expect(s.eligible).toBe(true);
    expect(s.source).toBe('live');
  });

  it('an unregistered address is not eligible', async () => {
    mockRpc(iface.encodeFunctionResult('pqcKeyStatus', [false, 0, '0x', false]));
    const s = await readPqcKeyStatus(REQUESTER);
    expect(s.registered).toBe(false);
    expect(s.eligible).toBe(false);
  });

  it('a registered key with the wrong algorithm or short pubkey is not eligible', async () => {
    mockRpc(iface.encodeFunctionResult('pqcKeyStatus', [true, 2, '0x' + 'ab'.repeat(100), true]));
    const s = await readPqcKeyStatus(REQUESTER);
    expect(s.eligible).toBe(false);
    expect(s.algorithmName).toBe('unknown algorithm 2');
  });
});

describe('fetchVaultState', () => {
  it('decodes nextRequestId + getRequest + getSecret from eth_call results', async () => {
    const iface = new Interface([
      'function nextRequestId() view returns (uint256)',
      'function getRequest(uint256 requestId) view returns (bytes32 secretId, address requester, uint256 expiryBlock, uint256 approvalCount, uint256 resealCount, uint256 releaseBlock, uint8 status)',
      'function getSecret(bytes32 secretId) view returns (address[] members, uint8 k, uint16 delayBlocks, bytes32[] shareCommits, bytes32 ciphertextHash)',
    ]);
    const members = [REQUESTER, MEMBER_2, '0x36326F7c7E66f03caDAc25e873BdE506FE0c8fD0'];
    const calls = [
      iface.encodeFunctionResult('nextRequestId', [1n]),
      iface.encodeFunctionResult('getRequest', [SECRET_ID, REQUESTER, 10947413n, 2n, 2n, 10947260n, 2]),
      iface.encodeFunctionResult('getSecret', [
        members,
        2,
        10,
        ['0x' + '11'.repeat(32), '0x' + '22'.repeat(32), '0x' + '33'.repeat(32)],
        '0x1ce227242b104c4a7916a9a65823d4109b18309e02d80050810e2ebd63781c96',
      ]),
    ];
    let i = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ jsonrpc: '2.0', id: 1, result: calls[i++] }) })),
    );
    const state = await fetchVaultState();
    expect(state.requestCount).toBe(1);
    expect(state.requests[0]).toMatchObject({ id: 0, approvalCount: 2, resealCount: 2, status: 2, statusName: 'RELEASED' });
    expect(state.secrets[SECRET_ID]).toMatchObject({ k: 2, delayBlocks: 10, members: members.map((m) => getAddress(m)) });
  });
});

describe('fetchMyMembership', () => {
  it('finds my member index and reads hasApproved for pending requests', async () => {
    const iface = new Interface(['function hasApproved(uint256 requestId, uint8 memberIdx) view returns (bool)']);
    const vaultState: VaultState = {
      requestCount: 1,
      requests: [
        {
          id: 2,
          secretId: SECRET_ID,
          requester: REQUESTER,
          expiryBlock: 10947472,
          approvalCount: 0,
          resealCount: 0,
          releaseBlock: 0,
          status: 0,
          statusName: 'PENDING',
        },
      ],
      secrets: {
        [SECRET_ID]: {
          members: [REQUESTER, MEMBER_2, '0x36326F7c7E66f03caDAc25e873BdE506FE0c8fD0'],
          k: 2,
          delayBlocks: 10,
          ciphertextHash: '0x1ce227242b104c4a7916a9a65823d4109b18309e02d80050810e2ebd63781c96',
        },
      },
      fetchedAt: new Date().toISOString(),
      source: 'live',
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ jsonrpc: '2.0', id: 1, result: iface.encodeFunctionResult('hasApproved', [false]) }),
      })),
    );
    const mine = await fetchMyMembership(MEMBER_2, vaultState);
    expect(mine).toHaveLength(1);
    expect(mine[0].isMember).toBe(true);
    expect(mine[0].memberIndex).toBe(1);
    expect(mine[0].pending).toHaveLength(1);
    expect(mine[0].pending[0]).toMatchObject({ id: 2, hasApproved: false, requestedByMe: false });
  });

  it('a non-member gets memberIndex null and no hasApproved read', async () => {
    const fetchSpy = vi.fn(async () => ({ ok: true, json: async () => ({ jsonrpc: '2.0', id: 1, result: '0x' }) }));
    vi.stubGlobal('fetch', fetchSpy);
    const vaultState: VaultState = {
      requestCount: 1,
      requests: [
        {
          id: 2,
          secretId: SECRET_ID,
          requester: REQUESTER,
          expiryBlock: 10947472,
          approvalCount: 0,
          resealCount: 0,
          releaseBlock: 0,
          status: 0,
          statusName: 'PENDING',
        },
      ],
      secrets: { [SECRET_ID]: { members: [REQUESTER], k: 1, delayBlocks: 10, ciphertextHash: '0x' + '00'.repeat(32) } },
      fetchedAt: new Date().toISOString(),
      source: 'live',
    };
    const mine = await fetchMyMembership('0x0000000000000000000000000000000000000001', vaultState);
    expect(mine[0].isMember).toBe(false);
    expect(mine[0].memberIndex).toBeNull();
    expect(mine[0].pending[0].hasApproved).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('helpers', () => {
  it('shortAddress keeps the start and end', () => {
    expect(shortAddress('0x33b977ca5cab003fada974ef2fa2bb8aa0702de2')).toBe('0x33b9…2de2');
  });

  it('walletErrorMessage speaks in words: a refusal is the user closing the wallet', () => {
    expect(walletErrorMessage({ code: 4001 })).toBe('You closed the wallet without connecting. Nothing changed.');
    expect(walletErrorMessage({ code: 4100 })).toContain('4100');
    expect(walletErrorMessage({ code: 4902 })).toContain('4902');
    expect(walletErrorMessage(new Error('boom'))).toContain('boom');
  });
});

describe('B4: Pattern A gate + card data', () => {
  it('the signArbitrary prefix is exactly what the vault verifies', () => {
    expect(SIGN_ARBITRARY_PREFIX).toBe('qorechain-msg-v1|qorechain-diana|');
  });

  it('buildCardData matches the contract cardMessage format', () => {
    expect(
      buildCardData(
        '0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
        '0xBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
        `0x${'33'.repeat(32)}`,
      ),
    ).toBe(
      'lockstep-card-v1|9800|aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa|' +
        'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb|' +
        '33'.repeat(32),
    );
  });

  it('requestSignArbitrary without QoreX reports unavailable (no crash, no claim)', async () => {
    const res = await requestSignArbitrary('0x1111111111111111111111111111111111111111', new TextEncoder().encode('x'));
    expect(res.status).toBe('unavailable');
    if (res.status === 'unavailable') expect(res.message).toContain('not installed');
  });

  it('fetchMyCard decodes getCard (exists + hash + block)', async () => {
    const iface = new Interface([
      'function getCard(address member) view returns (bytes32 kemPubkeyHash, uint256 registeredAt, bool exists)',
    ]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          jsonrpc: '2.0',
          id: 1,
          result: iface.encodeFunctionResult('getCard', [`0x${'33'.repeat(32)}`, 10950000n, true]),
        }),
      })),
    );
    const card = await fetchMyCard('0x1111111111111111111111111111111111111111');
    expect(card).toMatchObject({ kemPubkeyHash: `0x${'33'.repeat(32)}`, registeredAt: 10950000, exists: true, source: 'live' });
  });

  it('fetchApproveMessageData decodes approveMessage bytes', async () => {
    const iface = new Interface(['function approveMessage(uint256 requestId) view returns (bytes)']);
    const data = 'lockstep-approve-v1|9800|207b05a55f740b238c649a9aa799b792536d046a|27b594bbfe1553f428c35faf30e2526507571c82d9054d5c2eba170e0001a43a|0|33b977ca5cab003fada974ef2fa2bb8aa0702de2|10947413';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          jsonrpc: '2.0',
          id: 1,
          result: iface.encodeFunctionResult('approveMessage', [`0x${Buffer.from(data).toString('hex')}`]),
        }),
      })),
    );
    const out = await fetchApproveMessageData(0);
    expect(Buffer.from(out.slice(2), 'hex').toString('utf8')).toBe(data);
  });
});
