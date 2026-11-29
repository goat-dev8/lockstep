/**
 * Unit tests for web/src/lib/wallet.ts — provider picking, human error
 * messages, live pqcKeyStatus decoding, live vault-state decoding, live
 * my-membership reads, and the Pattern A signArbitrary path (native-lane
 * bech32 signer, hybrid-signature parsing, classical-only refusal).
 *
 * The signing tests use a fake window.qorex.native — no wallet, no chain.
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
  fetchVetoMessageData,
  fetchResealMessageData,
  buildCardData,
  requestSignArbitrary,
  normalizeQorexSignature,
  evmAddressToBech32,
  qorBech32ToEvmAddress,
  describePqcIneligibility,
  duplicateSecretGroups,
  isRequestExpired,
  QorexSignatureShapeError,
  SIGN_ARBITRARY_PREFIX,
  SIGN_ARBITRARY_GATE,
  shortAddress,
  walletErrorMessage,
  type ProviderDetail,
  type PqcKeyStatus,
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
          shareCommits: ['0x' + '11'.repeat(32), '0x' + '22'.repeat(32), '0x' + '33'.repeat(32)],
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
      secrets: { [SECRET_ID]: { members: [REQUESTER], k: 1, delayBlocks: 10, ciphertextHash: '0x' + '00'.repeat(32), shareCommits: [] } },
      fetchedAt: new Date().toISOString(),
      source: 'live',
    };
    const mine = await fetchMyMembership('0x0000000000000000000000000000000000000001', vaultState);
    expect(mine[0].isMember).toBe(false);
    expect(mine[0].memberIndex).toBeNull();
    expect(mine[0].pending[0].hasApproved).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('lists DELAY requests in inDelay with hasApproved + hasResealed', async () => {
    const iface = new Interface([
      'function hasApproved(uint256 requestId, uint8 memberIdx) view returns (bool)',
      'function hasResealed(uint256 requestId, uint8 memberIdx) view returns (bool)',
    ]);
    const vaultState: VaultState = {
      requestCount: 1,
      requests: [
        {
          id: 5,
          secretId: SECRET_ID,
          requester: REQUESTER,
          expiryBlock: 10947472,
          approvalCount: 2,
          resealCount: 0,
          releaseBlock: 10947460,
          status: 1,
          statusName: 'DELAY',
        },
      ],
      secrets: {
        [SECRET_ID]: {
          members: [REQUESTER, MEMBER_2, '0x36326F7c7E66f03caDAc25e873BdE506FE0c8fD0'],
          k: 2,
          delayBlocks: 10,
          ciphertextHash: '0x1ce227242b104c4a7916a9a65823d4109b18309e02d80050810e2ebd63781c96',
          shareCommits: ['0x' + '11'.repeat(32), '0x' + '22'.repeat(32), '0x' + '33'.repeat(32)],
        },
      },
      fetchedAt: new Date().toISOString(),
      source: 'live',
    };
    const calls = [
      iface.encodeFunctionResult('hasApproved', [true]),
      iface.encodeFunctionResult('hasResealed', [false]),
    ];
    let i = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ jsonrpc: '2.0', id: 1, result: calls[i++] }) })),
    );
    const mine = await fetchMyMembership(MEMBER_2, vaultState, undefined, 10947473);
    expect(mine[0].pending).toHaveLength(0);
    expect(mine[0].inDelay).toHaveLength(1);
    expect(mine[0].inDelay[0]).toMatchObject({ id: 5, statusName: 'DELAY', hasApproved: true, hasResealed: false, expired: true });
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
  it('isRequestExpired: past expiry is expired, expiry block itself is not', () => {
    // The contract reverts only when block.number > expiryBlock.
    expect(isRequestExpired(10952895, 10984104)).toBe(true);
    expect(isRequestExpired(10952895, 10952895)).toBe(false);
    expect(isRequestExpired(10952895, 10952894)).toBe(false);
    expect(isRequestExpired(10952895, null)).toBe(false);
  });

  it('duplicateSecretGroups: same ciphertext hash + share commits is one payload re-sealed', () => {
    const commits = ['0x' + '11'.repeat(32), '0x' + '22'.repeat(32), '0x' + '33'.repeat(32)];
    const secrets = {
      '0x07ab012c': { members: [], k: 2, delayBlocks: 10, ciphertextHash: '0x2ef460b0', shareCommits: commits },
      '0xe627ff8e': { members: [], k: 2, delayBlocks: 10, ciphertextHash: '0x2ef460b0', shareCommits: commits },
      '0xa5d632e5': { members: [], k: 2, delayBlocks: 10, ciphertextHash: '0xd90dcd32', shareCommits: ['0x' + '44'.repeat(32)] },
    };
    expect(duplicateSecretGroups(secrets)).toEqual([['0x07ab012c', '0xe627ff8e']]);
    expect(duplicateSecretGroups({ '0xa5d632e5': secrets['0xa5d632e5'] })).toEqual([]);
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

  it('the Pattern A gate is LIVE: probe A passed 29 Nov 2026', () => {
    expect(SIGN_ARBITRARY_GATE).toBe('LIVE');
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

  it('fetchVetoMessageData decodes vetoMessage bytes', async () => {
    const iface = new Interface(['function vetoMessage(uint256 requestId) view returns (bytes)']);
    const data = 'lockstep-veto-v1|9800|207b05a55f740b238c649a9aa799b792536d046a|27b594bbfe1553f428c35faf30e2526507571c82d9054d5c2eba170e0001a43a|0|33b977ca5cab003fada974ef2fa2bb8aa0702de2|10947413';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          jsonrpc: '2.0',
          id: 1,
          result: iface.encodeFunctionResult('vetoMessage', [`0x${Buffer.from(data).toString('hex')}`]),
        }),
      })),
    );
    const out = await fetchVetoMessageData(0);
    expect(Buffer.from(out.slice(2), 'hex').toString('utf8')).toBe(data);
  });

  it('fetchResealMessageData decodes resealMessage bytes', async () => {
    const iface = new Interface(['function resealMessage(uint256 requestId, uint8 memberIdx, bytes32 envelopeHash) view returns (bytes)']);
    const envelopeHash = '0x' + 'ab'.repeat(32);
    const data = 'lockstep-reseal-v1|9800|207b05a55f740b238c649a9aa799b792536d046a|27b594bbfe1553f428c35faf30e2526507571c82d9054d5c2eba170e0001a43a|0|1|abababababababababababababababababababababababababababababababab';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          jsonrpc: '2.0',
          id: 1,
          result: iface.encodeFunctionResult('resealMessage', [`0x${Buffer.from(data).toString('hex')}`]),
        }),
      })),
    );
    const out = await fetchResealMessageData(0, 1, envelopeHash);
    expect(Buffer.from(out.slice(2), 'hex').toString('utf8')).toBe(data);
  });
});

describe('bech32 address conversion', () => {
  it('the connected account maps EVM ↔ qor1 and back (L-1 signer)', () => {
    expect(evmAddressToBech32('0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48')).toBe('qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz');
    expect(qorBech32ToEvmAddress('qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz')).toBe('0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48');
  });

  it('a non-qor prefix throws instead of guessing', async () => {
    const { bech32 } = await import('@scure/base');
    const other = bech32.encode('cosmos', bech32.toWords(new Uint8Array(20).fill(1)));
    expect(() => qorBech32ToEvmAddress(other)).toThrow(/qor1/);
    expect(() => qorBech32ToEvmAddress('not-an-address')).toThrow();
  });
});

describe('normalizeQorexSignature (probe-A hybrid shape)', () => {
  const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
  const hybrid = () => ({
    signatureType: 'ml-dsa-87-hybrid',
    classical: { keyType: 'secp256k1', publicKey: b64(new Uint8Array(33)), signature: b64(new Uint8Array(64).fill(1)) },
    pq: { algorithmId: 1, signature: b64(new Uint8Array(4627).fill(2)) },
    pub_key: { type: 'tendermint/PubKeySecp256k1', value: b64(new Uint8Array(33)) },
    signature: b64(new Uint8Array(64).fill(1)),
  });

  it('takes the PQ half (4,627 bytes) from the hybrid object, not the 64-byte classical half', () => {
    const hex = normalizeQorexSignature(hybrid());
    expect(hex.startsWith('0x')).toBe(true);
    expect((hex.length - 2) / 2).toBe(4627);
    expect(hex).toBe('0x' + '02'.repeat(4627));
  });

  it('a classical-only answer throws classical-only, never a usable signature', () => {
    const classicalOnly = { signatureType: 'secp256k1', signature: b64(new Uint8Array(64).fill(1)) };
    let caught: unknown;
    try {
      normalizeQorexSignature(classicalOnly);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(QorexSignatureShapeError);
    expect((caught as QorexSignatureShapeError).reason).toBe('classical-only');
    expect((caught as Error).message).toContain('no ML-DSA-87 half');
  });

  it('a 0x hex string of 4,627 bytes passes through', () => {
    expect(normalizeQorexSignature('0x' + 'ab'.repeat(4627))).toBe('0x' + 'ab'.repeat(4627));
  });

  it('a wrong-length signature throws wrong-length', () => {
    let caught: unknown;
    try {
      normalizeQorexSignature('0x' + 'ab'.repeat(100));
    } catch (e) {
      caught = e;
    }
    expect((caught as QorexSignatureShapeError).reason).toBe('wrong-length');
  });

  it('garbage throws unexpected-shape', () => {
    expect(() => normalizeQorexSignature('hello world')).toThrow(QorexSignatureShapeError);
    expect(() => normalizeQorexSignature(42)).toThrow(QorexSignatureShapeError);
  });
});

describe('requestSignArbitrary with a fake QoreX native lane', () => {
  const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
  const hybrid = () => ({
    signatureType: 'ml-dsa-87-hybrid',
    classical: { keyType: 'secp256k1', publicKey: b64(new Uint8Array(33)), signature: b64(new Uint8Array(64).fill(1)) },
    pq: { algorithmId: 1, signature: b64(new Uint8Array(4627).fill(2)) },
    signature: b64(new Uint8Array(64).fill(1)),
  });
  const CONNECTED_EVM = '0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48';
  const CONNECTED_BECH32 = 'qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz';

  function installFakeQorex(native: unknown) {
    // getQorexNative() gates on window.addEventListener existing (hasWindow).
    vi.stubGlobal('window', { qorex: { native }, addEventListener: () => {}, removeEventListener: () => {} });
  }

  function fakeNative(overrides: Record<string, unknown> = {}) {
    return {
      isQoreX: true,
      capabilities: ['signArbitrary'],
      enable: vi.fn(async () => undefined),
      getKey: vi.fn(async () => ({
        name: 'QoreX',
        algo: 'secp256k1',
        pubKey: [],
        address: [],
        bech32Address: CONNECTED_BECH32,
        isNanoLedger: false,
      })),
      signDirect: vi.fn(async () => undefined),
      signArbitrary: vi.fn(async () => hybrid()),
      ...overrides,
    };
  }

  it('L-1: calls signArbitrary with the bech32 signer, never the EVM address', async () => {
    // The signer here IS the coin-60 account (qor1h8zf7…) — and the hybrid
    // PQ half still yields a signed 4,627-byte result. Coin type is never
    // a reason to refuse; only a missing ML-DSA-87 half is (T-2).
    const native = fakeNative();
    installFakeQorex(native);
    const res = await requestSignArbitrary(CONNECTED_EVM, new TextEncoder().encode('lockstep-card-v1|9800|…'));
    expect(res.status).toBe('signed');
    if (res.status !== 'signed') throw new Error('expected signed');
    expect(res.signerBech32).toBe(CONNECTED_BECH32);
    expect(res.signatureBytes).toBe(4627);
    expect(native.signArbitrary).toHaveBeenCalledWith('qorechain-diana', CONNECTED_BECH32, expect.any(Uint8Array));
    const signerArg = (native.signArbitrary as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][1];
    expect(signerArg).not.toContain('0x');
  });

  it('T-2: a different active account refuses without signing (wrong-signer)', async () => {
    const native = fakeNative({
      getKey: vi.fn(async () => ({
        name: 'QoreX',
        algo: 'secp256k1',
        pubKey: [],
        address: [],
        bech32Address: 'qor1lx7d8zz9dqe9gypag5ff6ku3695n78f6lrzqng',
        isNanoLedger: false,
      })),
    });
    installFakeQorex(native);
    const res = await requestSignArbitrary(CONNECTED_EVM, new TextEncoder().encode('x'));
    expect(res.status).toBe('refused');
    if (res.status !== 'refused') throw new Error('expected refused');
    expect(res.reason).toBe('wrong-signer');
    expect(native.signArbitrary).not.toHaveBeenCalled();
  });

  it('T-2: a 64-byte classical-only answer refuses as classical-only (no ML-DSA-87 half)', async () => {
    const native = fakeNative({
      signArbitrary: vi.fn(async () => ({ signatureType: 'secp256k1', signature: b64(new Uint8Array(64).fill(1)) })),
    });
    installFakeQorex(native);
    const res = await requestSignArbitrary(CONNECTED_EVM, new TextEncoder().encode('x'));
    expect(res.status).toBe('refused');
    if (res.status !== 'refused') throw new Error('expected refused');
    expect(res.reason).toBe('classical-only');
    expect(res.message).toContain('no ML-DSA-87 half');
  });

  it('KEY_NOT_REGISTERED refuses as not-registered', async () => {
    const native = fakeNative({
      signArbitrary: vi.fn(async () => {
        throw new Error('QoreX: KEY_NOT_REGISTERED');
      }),
    });
    installFakeQorex(native);
    const res = await requestSignArbitrary(CONNECTED_EVM, new TextEncoder().encode('x'));
    expect(res.status).toBe('refused');
    if (res.status !== 'refused') throw new Error('expected refused');
    expect(res.reason).toBe('not-registered');
  });

  it('an "unknown signer address" refusal is mapped to wrong-signer in words', async () => {
    const native = fakeNative({
      signArbitrary: vi.fn(async () => {
        throw new Error('QoreX: unknown signer address');
      }),
    });
    installFakeQorex(native);
    const res = await requestSignArbitrary(CONNECTED_EVM, new TextEncoder().encode('x'));
    expect(res.status).toBe('refused');
    if (res.status !== 'refused') throw new Error('expected refused');
    expect(res.reason).toBe('wrong-signer');
    expect(res.message).toContain('qor1');
  });
});

describe('describePqcIneligibility', () => {
  const eligible: PqcKeyStatus = {
    registered: true,
    algorithmId: 1,
    algorithmName: 'ML-DSA-87',
    pubkeyHex: '0x' + 'ab'.repeat(2592),
    pubkeyBytes: 2592,
    possessionProven: true,
    eligible: true,
    source: 'live',
  };

  it('an eligible key has nothing to complain about', () => {
    expect(describePqcIneligibility(eligible)).toBe('key status is eligible');
  });

  it('an unregistered address says so', () => {
    expect(describePqcIneligibility({ ...eligible, registered: false, algorithmId: 0, pubkeyHex: '0x', pubkeyBytes: 0, possessionProven: false, eligible: false })).toContain(
      'no post-quantum key registered',
    );
  });

  it('a registered key without possession proven names the missing proof', () => {
    expect(describePqcIneligibility({ ...eligible, possessionProven: false, eligible: false })).toContain('possession NOT proven');
  });
});
