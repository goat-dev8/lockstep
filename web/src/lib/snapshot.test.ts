/**
 * Guard for /snapshot.json serving.
 *
 * The live site serves snapshot.json as a static file from web/public/
 * (Vite copies public/ verbatim into dist/), while the app itself imports
 * web/src/data/snapshot.json into the JS bundle. The two copies must stay
 * byte-identical: if a redeploy updates src/data/snapshot.json but the
 * public copy is forgotten, /snapshot.json goes stale while the app shows
 * the new vault — exactly the failure this test exists to catch.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const served = JSON.parse(
  readFileSync(new URL('../../public/snapshot.json', import.meta.url), 'utf8'),
) as { contract: { address: string; deployBlock: number }; liveBlock: number };

const bundled = JSON.parse(
  readFileSync(new URL('../data/snapshot.json', import.meta.url), 'utf8'),
) as unknown;

describe('snapshot.json', () => {
  it('public copy matches the bundled source of truth', () => {
    expect(served).toEqual(bundled);
  });

  it('names a deployed vault and a recorded block height', () => {
    expect(served.contract.address).toMatch(/^0x[0-9a-f]{40}$/);
    expect(served.contract.deployBlock).toBeGreaterThan(0);
    expect(served.liveBlock).toBeGreaterThanOrEqual(served.contract.deployBlock);
  });
});
