# Identity Brief — Lockstep

## Core mechanism
Seal a secret into shares; two of three members approve on chain to open it.

## One true object
4,627 bytes — the length of one ML-DSA-87 signature. The hero lock is drawn
from a deterministic 4,627-byte test-vector fixture committed in the repo
(`src/data/signatureFixture.ts`, sha256 `7363156f…be71`). Hovering the lock
inspects individual bytes; scrolling disperses them. The object is a fixture,
not a live signature, and the page says so.

## Audiences & jobs
1. First-time visitor → understand in 5s that no single person can open the
   secret, and see the lock artefact react to hover and scroll.
2. Evaluator / judge → verify every claim with the four checks in the
   "Verify it yourself" section (live RPC block read, PQC params read,
   fixture sha256, contract-not-deployed statement) and the receipt.
3. Returning user → jump directly into `/app`, the read-only vault dashboard.

## Existing brand lock (extracted from the repo itself, never guessed)
There is no pre-existing Lockstep stylesheet or brand file in this repo — the
project started as a plan (29 Nov 2026). The lock below is therefore built
from the plan's own constraints and the reference the team pointed at
(paper ground, huge bold headline, few clear steps, one clear action), not
from a recalled brand:
- Ground / surface: paper `#f5f1e8` / surface `#fbfaf5`
- Contrast dark stage: `#16130e` (ink-black with a warm cast)
- Primary accent (< 10% of viewport): brass `#8c6a1f`, deep `#6d5213`,
  soft `#e9dcb8` — the metal of a key, not a generic tech colour
- Fonts: display serif (Iowan Old Style / Palatino / Georgia) for headlines
  and big numerals; system sans for body; ui-monospace for hashes, CLI
  commands, addresses and source tags. Tabular numerals on every counter.
- No purple/blue gradients, no glassmorphism, no glow orbs, no emoji in UI,
  no hype copy. Every number carries a LIVE / RECORDED / ILLUSTRATION /
  SNAPSHOT tag (see `src/data/snapshot.json`).

## One signature interaction
Hover the hero lock to inspect an exact fixture byte (`byte #n · 0xHH`);
scroll and the lock's bytes scatter along radial vectors — one key alone
disperses, while the k-of-n matrix in the shatter section holds steady.
The motion explains the mechanism: a single key breaks, a quorum in step
does not.

## Honesty state (29 Nov 2026)
- No vault contract is deployed. `src/data/snapshot.json` records
  `contract.deployed: false`. No approval, veto or release tx hash exists
  and none is claimed anywhere in the UI.
- The only LIVE numbers are the Diana block height and chain id (read from
  `https://evm-testnet.qore.host` on each visit, 15 s poll) and the PQC
  params (via the dev proxy, snapshot fallback).
- RECORDED figures (4,627 / 2,592 / 16 / 2,000 gas) are source-read from
  QoreChain docs and core source and are labelled as still to be confirmed
  live in probes.
- The demo secret is a sandbox credential — labelled "Sandbox — not real"
  on the first screen of the landing page and at the top of `/app`.
- Unverified figures are not shown at all (recipient-count limit, usage
  counts). The word for the chain's own multisig primitive is not used in
  the UI without a live tx hash behind it.
