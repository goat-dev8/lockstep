import { describe, expect, it, vi, afterEach } from 'vitest';
import { Interface } from 'ethers';
import { decodeVaultLog, fetchVaultEvents, VAULT_EVENTS_ABI, type RawLog } from './vaultEvents';

const iface = new Interface([...VAULT_EVENTS_ABI]);

function makeLog(event: string, args: unknown[], block: number, logIndex = 0, tx = '0x' + 'ab'.repeat(32)): RawLog {
  const encoded = iface.encodeEventLog(iface.getEvent(event)!, args as never);
  return {
    topics: [...encoded.topics],
    data: encoded.data,
    blockNumber: `0x${block.toString(16)}`,
    transactionHash: tx,
    logIndex: `0x${logIndex.toString(16)}`,
  };
}

describe('decodeVaultLog', () => {
  it('decodes an Approved log with request, member and count', () => {
    const ev = decodeVaultLog(makeLog('Approved', [3, 1, 2], 10952883, 1, '0x' + '2e'.repeat(32)));
    expect(ev).not.toBeNull();
    expect(ev!.name).toBe('Approved');
    expect(ev!.requestId).toBe(3);
    expect(ev!.memberIdx).toBe(1);
    expect(ev!.block).toBe(10952883);
    expect(ev!.detail).toBe('req-3 · member 2 approved · 2 of 3');
  });

  it('decodes a Vetoed log — the veto that ended request 8 live', () => {
    const ev = decodeVaultLog(makeLog('Vetoed', [8, 2], 10953071, 0, '0x2a3ca8ada21377fd'));
    expect(ev!.name).toBe('Vetoed');
    expect(ev!.requestId).toBe(8);
    expect(ev!.memberIdx).toBe(2);
    expect(ev!.detail).toBe('req-8 · member 3 vetoed — request ended');
  });

  it('decodes a Released log with the requester shortened, never full', () => {
    const ev = decodeVaultLog(makeLog('Released', [7, '0x33B977CA5cAb003Fada974Ef2fa2bB8aa0702dE2'], 10953057));
    expect(ev!.name).toBe('Released');
    expect(ev!.detail).toBe('req-7 · released to 0x33B9…2dE2');
    expect(ev!.detail).not.toContain('0x33B977CA5cAb003Fada974Ef2fa2bB8aa0702dE2');
  });

  it('decodes SecretCreated and CardRegistered without a request id', () => {
    const created = decodeVaultLog(
      makeLog('SecretCreated', ['0x' + '07'.repeat(32), '0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48', 2, 3, 10, '0x' + '2e'.repeat(32)], 10952788),
    );
    expect(created!.requestId).toBeNull();
    expect(created!.detail).toContain('k of 3 members'.replace('k', '2'));
    const card = decodeVaultLog(
      makeLog('CardRegistered', ['0x33B977CA5cAb003Fada974Ef2fa2bB8aa0702dE2', '0x' + '8a'.repeat(32), 10953024], 10953024),
    );
    expect(card!.requestId).toBeNull();
    expect(card!.detail).toContain('registered a key');
  });

  it('returns null for a log from another contract (unknown topic)', () => {
    const ev = decodeVaultLog({
      topics: ['0x' + 'ff'.repeat(32)],
      data: '0x',
      blockNumber: '0x1',
      transactionHash: '0x' + '00'.repeat(32),
      logIndex: '0x0',
    });
    expect(ev).toBeNull();
  });
});

describe('fetchVaultEvents', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('walks the range in 10,000-block windows and returns events oldest-first', async () => {
    // Deploy block is 10952769; a latest block of 10962770 forces two
    // windows (…10962768, 10962769…). One real event per window.
    const logA = makeLog('Approved', [0, 0, 1], 10952791, 0, '0x' + '57'.repeat(32));
    const logB = makeLog('Released', [7, '0x33B977CA5cAb003Fada974Ef2fa2bB8aa0702dE2'], 10962770, 0, '0x' + '31'.repeat(32));
    const seenRanges: [number, number][] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: { body: string }) => {
        const body = JSON.parse(init.body) as { method: string; params: unknown[] };
        if (body.method === 'eth_blockNumber') {
          return { ok: true, json: async () => ({ result: `0x${(10962770).toString(16)}` }) };
        }
        const filter = body.params[0] as { fromBlock: string; toBlock: string };
        const from = parseInt(filter.fromBlock, 16);
        const to = parseInt(filter.toBlock, 16);
        seenRanges.push([from, to]);
        expect(to - from).toBeLessThanOrEqual(9999);
        const logs = [logA, logB].filter((l) => {
          const b = parseInt(l.blockNumber, 16);
          return b >= from && b <= to;
        });
        return { ok: true, json: async () => ({ result: logs }) };
      }),
    );
    const { events, latestBlock } = await fetchVaultEvents();
    expect(latestBlock).toBe(10962770);
    expect(seenRanges).toHaveLength(2);
    expect(events.map((e) => e.name)).toEqual(['Approved', 'Released']);
    expect(events[0].block).toBeLessThan(events[1].block);
  });

  it('throws a readable error when the node rejects the call', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ error: { message: 'maximum [from, to] blocks distance: 10000' } }) })),
    );
    await expect(fetchVaultEvents()).rejects.toThrow(/Vault events read failed/);
  });
});
