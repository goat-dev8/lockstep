/**
 * LockstepVault ABI tests — the CLI's VAULT_ABI must match
 * contracts/LockstepVault.sol selector-for-selector.
 *
 * The old CLI ABI was wrong in SIX places (every broadcast reverted):
 * - createSecret had a spurious `uint8 n` parameter
 * - request was declared to return bytes32 (contract: sequential uint256)
 * - approve/veto had 4 params (bytes32 id, deadline) (contract: 3 params, uint256 id)
 * - release took bytes32 (contract: uint256)
 * - resealCommit took a bytes32 requestId (contract: uint256)
 * - events were mis-declared (Requested vs RequestOpened, missing fields)
 *
 * These tests pin the CORRECT selectors (computed from the contract source
 * signatures) and assert the old selectors are GONE, plus encode/decode
 * round-trips for every vault call. The deployed vault's runtime code was
 * also checked live to contain the new selectors and none of the old ones
 * (see docs/CLI_E2E_LIVE.md).
 */
import { describe, it, expect } from 'vitest';
import { id, Interface, AbiCoder } from 'ethers';
import { VAULT_ABI, vaultInterface, encodeCall, secretIdBytes32, requestIdFromReceipt } from '../src/chain.js';

const EXPECTED_SELECTORS: Record<string, string> = {
  'createSecret(bytes32,address[],uint8,uint16,bytes32[],bytes32)': '0x384bc513',
  'request(bytes32,address,bytes32,uint256)': '0x33002517',
  'approve(uint256,uint8,bytes)': '0x859df50e',
  'veto(uint256,uint8,bytes)': '0xb9bbe7b3',
  'resealCommit(uint256,uint8,bytes32,bytes)': '0x66c12828',
  'release(uint256)': '0x37bdc99b',
  'approveMessage(uint256)': '0xd0c03592',
  'vetoMessage(uint256)': '0xf5af75c4',
  'resealMessage(uint256,uint8,bytes32)': '0x9aeacb6a',
  'signedMessage(bytes)': '0x80361971',
  'approveSignedMessage(uint256)': '0x59e751cc',
  'vetoSignedMessage(uint256)': '0xdadf6692',
  'resealSignedMessage(uint256,uint8,bytes32)': '0xb54f752b',
  'cardMessage(address,bytes32)': '0xff8258e2',
  'cardSignedMessage(address,bytes32)': '0xa69eec73',
  'registerCard(address,bytes32,bytes)': '0xe35b1383',
  'getCard(address)': '0xceafb18d',
  'getSecret(bytes32)': '0x8259436d',
  'getRequest(uint256)': '0xc58343ef',
  'hasApproved(uint256,uint8)': '0xcd264ad5',
  'hasResealed(uint256,uint8)': '0x2c546350',
  'nextRequestId()': '0x6a84a985',
};

// Selectors of the OLD (broken) CLI ABI — must NOT appear anywhere.
const OLD_SELECTORS = [
  '0xfb431767', // createSecret with spurious `n`
  '0x3f6af87f', // approve(bytes32,uint8,uint256,bytes)
  '0xe73e9032', // veto(bytes32,uint8,uint256,bytes)
  '0xf09458fa', // resealCommit(bytes32,...)
  '0x67d42a8b', // release(bytes32)
];

describe('vault selectors match the contract', () => {
  it('every contract function selector is exactly as in LockstepVault.sol', () => {
    for (const [sig, sel] of Object.entries(EXPECTED_SELECTORS)) {
      expect(id(sig).slice(0, 10), sig).toBe(sel);
    }
  });

  it('the CLI Interface exposes the correct selectors (and none of the old ones)', () => {
    const fragments = vaultInterface.fragments.map((f) => (f as { format: (t: string) => string }).format('sighash'));
    for (const sel of Object.values(EXPECTED_SELECTORS)) {
      const found = vaultInterface.fragments.some((f) => {
        try {
          return vaultInterface.getFunction((f as { name: string }).name)?.selector === sel;
        } catch {
          return false;
        }
      });
      expect(found, `selector ${sel} missing from VAULT_ABI`).toBe(true);
    }
    const allSelectors = new Set(
      vaultInterface.fragments
        .filter((f) => f.type === 'function')
        .map((f) => vaultInterface.getFunction((f as { name: string }).name)!.selector),
    );
    for (const old of OLD_SELECTORS) {
      expect(allSelectors.has(old), `old broken selector ${old} still present`).toBe(false);
    }
    void fragments;
  });

  it('function arities match the contract (approve/veto take 3 args, not 4)', () => {
    expect(vaultInterface.getFunction('approve')!.inputs.length).toBe(3);
    expect(vaultInterface.getFunction('veto')!.inputs.length).toBe(3);
    expect(vaultInterface.getFunction('approve')!.inputs[0].type).toBe('uint256');
    expect(vaultInterface.getFunction('createSecret')!.inputs.length).toBe(6);
    expect(vaultInterface.getFunction('createSecret')!.inputs.map((i) => i.type)).toEqual([
      'bytes32',
      'address[]',
      'uint8',
      'uint16',
      'bytes32[]',
      'bytes32',
    ]);
    expect(vaultInterface.getFunction('request')!.outputs[0].type).toBe('uint256');
    expect(vaultInterface.getFunction('release')!.inputs[0].type).toBe('uint256');
  });
});

describe('vault call encoding round-trips', () => {
  const secretId = secretIdBytes32('demo-1');
  const members = ['0x1111111111111111111111111111111111111111', '0x2222222222222222222222222222222222222222'];
  const commits = [`0x${'11'.repeat(32)}`, `0x${'22'.repeat(32)}`];
  const ctHash = `0x${'33'.repeat(32)}`;
  const sig = `0x${'ab'.repeat(4627)}`;

  it('createSecret encodes without the spurious n parameter', () => {
    const data = encodeCall('createSecret', [secretId, members, 2, 10, commits, ctHash]);
    expect(data.slice(0, 10)).toBe('0x384bc513');
    const decoded = vaultInterface.decodeFunctionData('createSecret', data);
    expect(decoded[0]).toBe(secretId);
    expect([...decoded[1]]).toEqual(members.map((m) => m.toLowerCase()));
    expect(decoded[2]).toBe(2n);
    expect(decoded[3]).toBe(10n);
  });

  it('request encodes with expiryBlock and decodes a uint256 requestId', () => {
    const data = encodeCall('request', [secretId, members[0], `0x${'44'.repeat(32)}`, 10946500]);
    expect(data.slice(0, 10)).toBe('0x33002517');
    const decoded = vaultInterface.decodeFunctionData('request', data);
    expect(decoded[3]).toBe(10946500n);
    // request() returns uint256 — decode a sample return value.
    const ret = vaultInterface.decodeFunctionResult('request', AbiCoder.defaultAbiCoder().encode(['uint256'], [7]));
    expect(ret[0]).toBe(7n);
  });

  it('approve / veto encode 3 args with a uint256 requestId', () => {
    for (const fn of ['approve', 'veto'] as const) {
      const data = encodeCall(fn, [7, 1, sig]);
      expect(data.slice(0, 10)).toBe(EXPECTED_SELECTORS[`${fn}(uint256,uint8,bytes)`]);
      const decoded = vaultInterface.decodeFunctionData(fn, data);
      expect(decoded[0]).toBe(7n);
      expect(decoded[1]).toBe(1n);
      expect(decoded[2]).toBe(sig);
    }
  });

  it('resealCommit and release encode with a uint256 requestId', () => {
    const data = encodeCall('resealCommit', [7, 0, `0x${'55'.repeat(32)}`, sig]);
    expect(data.slice(0, 10)).toBe('0x66c12828');
    const decoded = vaultInterface.decodeFunctionData('resealCommit', data);
    expect(decoded[0]).toBe(7n);
    expect(encodeCall('release', [7]).slice(0, 10)).toBe('0x37bdc99b');
  });

  it('message-builder calls encode to the view selectors', () => {
    expect(encodeCall('approveMessage', [7]).slice(0, 10)).toBe('0xd0c03592');
    expect(encodeCall('vetoMessage', [7]).slice(0, 10)).toBe('0xf5af75c4');
    expect(encodeCall('resealMessage', [7, 0, `0x${'55'.repeat(32)}`]).slice(0, 10)).toBe('0x9aeacb6a');
    expect(encodeCall('getRequest', [7]).slice(0, 10)).toBe('0xc58343ef');
    expect(encodeCall('nextRequestId', []).slice(0, 10)).toBe('0x6a84a985');
  });
});

describe('events match the contract', () => {
  it('RequestOpened (not Requested) with expiryBlock; SecretCreated with creator + ciphertextHash', () => {
    const opened = vaultInterface.getEvent('RequestOpened')!;
    expect(opened.inputs.map((i) => `${i.name}:${i.type}`)).toEqual([
      'requestId:uint256',
      'secretId:bytes32',
      'requester:address',
      'expiryBlock:uint256',
    ]);
    const created = vaultInterface.getEvent('SecretCreated')!;
    expect(created.inputs.map((i) => `${i.name}:${i.type}`)).toEqual([
      'secretId:bytes32',
      'creator:address',
      'k:uint8',
      'n:uint8',
      'delayBlocks:uint16',
      'ciphertextHash:bytes32',
    ]);
    expect(vaultInterface.getEvent('Requested')).toBeNull();
    expect(vaultInterface.getEvent('DelayStarted')).not.toBeNull();
    expect(vaultInterface.getEvent('Approved')!.inputs.map((i) => i.name)).toEqual(['requestId', 'memberIdx', 'approvalCount']);
  });

  it('requestIdFromReceipt parses RequestOpened from a receipt', () => {
    const iface = new Interface(VAULT_ABI);
    const log = iface.encodeEventLog('RequestOpened', [42, `0x${'11'.repeat(32)}`, '0x2222222222222222222222222222222222222222', 10946500]);
    expect(requestIdFromReceipt({ logs: [log] })).toBe(42);
    expect(requestIdFromReceipt({ logs: [] })).toBeNull();
  });
});

describe('secretId derivation', () => {
  it('is a stable 32-byte keccak of the human id', () => {
    const a = secretIdBytes32('demo-1');
    expect(a).toBe(secretIdBytes32('demo-1'));
    expect(a).not.toBe(secretIdBytes32('demo-2'));
    expect(a).toMatch(/^0x[0-9a-f]{64}$/);
  });
});

describe('B4: member card (registerCard / getCard / CardRegistered)', () => {
  it('registerCard encodes with the B4 selector and decodes its args', () => {
    const member = '0x1111111111111111111111111111111111111111';
    const kemHash = `0x${'33'.repeat(32)}`;
    const sig = `0x${'44'.repeat(4627)}`;
    const data = encodeCall('registerCard', [member, kemHash, sig]);
    expect(data.slice(0, 10)).toBe('0xe35b1383');
    const decoded = vaultInterface.decodeFunctionData('registerCard', data);
    expect(decoded[0].toLowerCase()).toBe(member);
    expect(decoded[1]).toBe(kemHash);
    expect(decoded[2]).toBe(sig);
  });

  it('getCard and CardRegistered match the contract', () => {
    const fn = vaultInterface.getFunction('getCard')!;
    expect(fn.inputs.map((i) => i.type)).toEqual(['address']);
    expect(fn.outputs.map((i) => `${i.name}:${i.type}`)).toEqual([
      'kemPubkeyHash:bytes32',
      'registeredAt:uint256',
      'exists:bool',
    ]);
    const evt = vaultInterface.getEvent('CardRegistered')!;
    expect(evt.inputs.map((i) => `${i.name}:${i.type}`)).toEqual([
      'member:address',
      'kemPubkeyHash:bytes32',
      'registeredAt:uint256',
    ]);
  });
});
