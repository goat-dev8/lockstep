# Lockstep CLI — k-of-n break-glass (Diana testnet, EVM chain 9800)

Owner / member / requester CLI for company secrets that open only when
**k of n** members agree. Testnet only. The demo payload is a **DUMMY
sandbox credential** — never a real production credential, never a real
recovery code on a public chain.

How it works (one paragraph): the owner generates a random 256-bit DEK,
encrypts the payload with AES-256-GCM, splits the DEK into n Shamir
shares (threshold k), and seals each share to one member's ML-KEM-1024
key with QoreSeal. Only hashes and sealed envelopes are committed. To
open, k members approve on chain with real ML-DSA-87 signatures; after
a delay of D blocks (during which any member may veto) each approver
re-seals their share to the requester's KEM key; the requester verifies
every re-sealed envelope, reconstructs the DEK, and decrypts.

## Install & build

```sh
cd cli
npm install
npm run build        # tsc -> dist/
npm test             # unit + E2E (mock chain) — ~2.5 min, see below
npm run test:live    # live Diana read-only checks (needs network, no funds)
```

Requires Node >= 20.

## Usage

State dir default: `~/.lockstep` (override with `--state-dir DIR`).
Private keys live in `<state-dir>/keys/<name>.key.json`, mode **0600**.
The CLI refuses to load a key file with looser permissions, and never
prints a secret, a seed, a share, or a DEK.

```sh
# 1. Each member creates their own identity on their own device.
lockstep member init --name alice
#    EVM address, ML-DSA-87 pubkey (2,592 bytes), ML-KEM-1024 pubkey (1,568 bytes)
#    Private keys stored mode 0600 — share only the .pub.json with the owner.
#    A fresh key is NOT registered on chain: register it (with proof of
#    possession) before approving on Diana. A member whose key is already
#    registered imports it instead:
lockstep member import --name alice --identity-file alice-import.json
#    (FILE: {evmPrivateKey, pqSecretKey, pqPublicKey, sealSeed?}; the CLI
#    self-tests sign/verify before writing the 0600 key file.)

# 2. Owner setup: 2-of-3, DUMMY sandbox payload, 10-block demo delay.
lockstep owner setup --secret-id demo-1 --members alice,bob,carol --k 2 \
  --delay-blocks 10
#    (default payload is the DUMMY sandbox credential; --payload/--payload-file
#     must contain the word DUMMY or setup refuses.)
#    Optional: --verify-onchain checks each member's KEM key against the
#    chain registry before sealing (members must have registered first).

# 3. Requester (a member, or a named recovery person with an identity) opens a request.
lockstep requester request --secret-id demo-1 --name alice --reason "admin left"
#    Only the reason HASH is stored, never the reason text.

# 4. Members review and approve (ML-DSA-87 signature, made locally).
lockstep member list --name alice
lockstep member approve --name alice --request <id>
lockstep member approve --name bob --request <id>
#    Quorum (2/2) starts the delay: "DELAY starts at Diana block N".

# 5. Veto (any member, during the delay only; terminal for THIS request).
lockstep member veto --name carol --request <id>

# 6. After the delay, approvers re-seal their share to the requester.
lockstep member reseal --name alice --request <id>
lockstep member reseal --name bob --request <id>

# 7. Requester verifies the reseals and reconstructs.
lockstep requester status --request <id>
lockstep requester reconstruct --name alice --request <id>
#    Prints the DUMMY payload. Request becomes RELEASED.

# 8. Live chain checks (read-only, no funds).
lockstep chain status
lockstep chain kem --address 0x...
lockstep chain vault --vault 0x51aa71dea80f6cc75209a4926f8ec8dd029a2ee4
#    (code bytes + nextRequestId for the deployed vault)
```

Live run (real, 29 Nov 2026 ~03:40 EET — full CLI end-to-end on Diana,
see `../docs/CLI_E2E_LIVE.md`): secret `live-1`, 2-of-3, delay 10 blocks.
Request **0**: createSecret → request → approve alice+bob (real ML-DSA-87
signatures over the vault's own message bytes) → reseal alice+bob →
release after the delay → the DUMMY payload decrypted. Request **1**:
approve alice+bob → veto carol in the delay window → on-chain VETOED,
`release()` reverts. Request **2** opened afterwards — the secret stays
usable after a veto. 12 vault txs, all status 1.

Demo run (mock chain, 29 Nov 2026 ~02:47 EET, state in `/tmp`):
request `0xd57cf1b9…` — approvals alice+bob (signatures 4,627 bytes each),
delay started at Diana block **10940248**, release block **10940258**,
reconstructed at block **10940276** — payload printed was the DUMMY
sandbox credential. No tx was broadcast (no vault deployed yet, see below).

## Libraries & versions

| Purpose | Library | Version | Licence | Notes |
|---|---|---|---|---|
| Shamir k-of-n (GF(256)) | `secrets.js-grempe` | **2.0.0** | MIT | Vetted; zero deps; pads secrets to 128-bit multiples (a 32-byte DEK becomes 99-char shares). No hand-written Shamir in production code — a reference GF(256) implementation exists ONLY in `test/shamir.test.ts` as a cross-check. |
| ML-KEM-1024 seal | `@qorechain/qoreseal` | **0.1.0** | Apache-2.0 | Hybrid mode (ML-KEM-1024 + X25519) is the default. `MAX_RECIPIENTS` = 1,024 is a code constant in this version (verified in test). |
| ML-DSA-87 sign/verify | `@qorechain/qoresign` | **0.2.0** | Apache-2.0 | `pqSign`/`pqVerify`; key sizes from its constants. |
| ML-DSA-87 keygen / cross-verify | `@qorechain/pqc` | **0.2.3** | Apache-2.0 | `mldsa87.keygen/sign/verify`. A signature made by one library verifies under the other (tested). Note: the task brief said 0.2.0; 0.2.3 is the latest and the one the plan cites. |
| EVM RPC, keccak, ABI | `ethers` | 6.13.4 | MIT | Diana JSON-RPC + calldata encoding. |
| Tests | `vitest` | 2.1.9 | MIT | — |

### Key & signature sizes (asserted in tests)

| Object | Bytes |
|---|---|
| ML-DSA-87 public key | 2,592 |
| ML-DSA-87 secret key | 4,896 |
| ML-DSA-87 signature | 4,627 |
| ML-KEM-1024 public key | 1,568 |
| ML-KEM-1024 secret key | 3,168 |
| ML-KEM-1024 ciphertext | 1,568 |
| X25519 key | 32 |
| DEK (AES-256) | 32 |
| AES-256-GCM nonce | 12 (random per encryption) |
| Shamir share (32-byte secret) | 99 chars hex text |

## Reseal verification (how the requester checks before decrypting)

A re-sealed envelope is **never trusted on arrival**. `reconstruct`
runs `verifyAndOpenReseal` on every reseal, in this order:

1. **Parse** — envelope must parse and contain exactly 1 recipient entry.
2. **Hash match** — `keccak256(envelope bytes)` must equal the
   `envelopeHash` the member committed (via `resealCommit` on chain, or
   in the manifest while the vault is undeployed).
3. **Recipient-hint binding** — the entry's hint must equal
   `recipientHint(salt, requesterMlkemPublicKey)`: the envelope was
   sealed to **this** requester's ML-KEM-1024 key, not someone else's.
4. **Open** — `open()` with the requester's seal keys must succeed
   (the KEM binding is proved cryptographically; a wrong recipient fails
   with `NOT_A_RECIPIENT` / `DECRYPTION_FAILED`).

**Failure states.** Any failure is terminal for that reseal and is
reported per member (`<member>: <reason>`). The request stays
`APPROVED`; nothing is decrypted from an unverified envelope; the
failing member must re-run `member reseal`. If the reconstructed DEK
is wrong anyway (e.g. fewer than k valid shares), AES-256-GCM
authentication fails and `reconstruct` refuses — a k−1 reconstruction
never yields a silent wrong plaintext.

The member side also pre-flights each fresh reseal (`checkSealedEnvelope`:
hint must match the requester's key before committing) and **signs**
the reseal commitment with ML-DSA-87 over
`lockstep-reseal-v1|chainId|vault|secretId|requestId|memberIdx|envelopeHash`,
so an unsigned `resealCommit` cannot poison the envelopes.

## Message formats (canonical encoding — contracts/LockstepVault.sol, B-HIGH-2)

Text, `|`-separated, all hex lowercase with NO `0x` prefix, `chainId` = `9800`
(the EVM chain id as a decimal integer in the signed text). The vault's own
`approveMessage / vetoMessage / resealMessage` view functions are the single
source of truth: the CLI fetches those bytes from the chain and cross-checks
them against these builders before signing; a mismatch aborts the command.

```
lockstep-approve-v1|9800|<vault 40 hex>|<secretId 64 hex>|<requestId decimal>|<requester 40 hex>|<expiryBlock decimal>
lockstep-veto-v1|9800|<vault 40 hex>|<secretId 64 hex>|<requestId decimal>|<requester 40 hex>|<expiryBlock decimal>
lockstep-reseal-v1|9800|<vault 40 hex>|<secretId 64 hex>|<requestId decimal>|<memberIdx decimal>|<envelopeHash 64 hex>
```

`secretId` is the `bytes32` id (`keccak256("lockstep-secret-v1|" + human id)`);
`requestId` is the contract's SEQUENTIAL `uint256` id (0, 1, 2, … — one counter
per vault contract, shared by every secret); `expiryBlock` is a BLOCK NUMBER,
not a Unix timestamp. Approve, veto and reseal messages are pairwise distinct,
so a signature for one can never be replayed as another (tested).

## On-chain status — honesty table (29 Nov 2026, updated after the live CLI run)

| Claim | Status | Evidence |
|---|---|---|
| Diana EVM reachable, chain 9800 | **LIVE** | `chain status`: chainId 9800, blocks 10947107–10947174 during the live run, 29 Nov 2026 ~03:40 EET. `test/chain-live.test.ts` re-checks this live (3/3 pass). |
| PQC params endpoint | **LIVE** | `GET /qorechain/pqc/v1/params` → `pqc_primary: true`. |
| KEM registry read | **LIVE** | `GET /qorechain/pqc/v1/kem/0x000…0001` → `{"found":false,"key":null}`. A fresh address has no KEM key (test asserts this). |
| LockstepVault deployed | **LIVE** | `0x51aa71dea80f6cc75209a4926f8ec8dd029a2ee4`, deploy tx `0xd51f6cee…`, block 10952769, 9,179 runtime bytes. The deployed code IS the current source (commit `93c9c7b`) — verified byte-for-byte (eth_getCode vs fresh Foundry build, keccak256 `0x65ada096…`). The previous vault (`0x207b05a5…`, block 10946013, 7,950 bytes, commit `ad9143c`) is superseded. If the contract executor redeploys, only the vault address changes. |
| Real tx hashes (createSecret / request / approve / veto / resealCommit / release) | **LIVE — 12 txs, all status 1 (live-1, first vault) + live-2 run on the redeployed vault** | Full list with blocks and gas in `../docs/CLI_E2E_LIVE.md`. Request 0 released and the DUMMY payload decrypted; request 1 vetoed on chain and `release()` reverts on it (static call); request 2 opened after the veto. The live-2 run repeats the same cycle on the redeployed vault (request 7 released + DUMMY decrypted, request 8 vetoed, request 9 opened after the veto). |
| Member keys registered + EVM windows | **LIVE** | 3 test members registered ML-DSA-87 with proof of possession (`MsgRegisterPQCKeyV2`, code 0) and hold scoped EVM windows to the vault (live, expiry ~10954276+, 50 txs each). |
| Native multisig (option B) | **NOT CLAIMED** | No P0.1/P0.2/P0.7 probe was run by this CLI work. The word "native" appears in this README only in this row. |
| Outside-team run | **NOT DONE** | No outside team was recruited in this work. |
| Recipient-count limit (1,024) | **RECORDED (code)** | `MAX_RECIPIENTS = 1024` is a constant in `@qorechain/qoreseal` 0.1.0 (tested). A live seal to 5/16/64 recipients was not probed. |

## Test results (actually executed)

| Suite | Result |
|---|---|
| `test/shamir.test.ts` (6 tests) | **6/6 pass** — 2-of-3 and 3-of-5 reconstruct; k−1 gives a wrong value and AES-GCM auth fails; invalid thresholds rejected; test-only GF(256) reference agrees with the theory. |
| `test/seal.test.ts` (9 tests) | **9/9 pass** — 3-recipient seal, each member opens, stranger fails; sizes 1568/3168/32; envelope-size formula; `MAX_RECIPIENTS` 1024; reseal verification accepts genuine / rejects hash mismatch / rejects wrong-recipient hint. |
| `test/signatures.test.ts` (9 tests) | **9/9 pass** — sizes 2592/4896/4627; deterministic keygen from seed; sign/verify + cross-library (qoresign ↔ pqc); tampered message / wrong key / truncated sig rejected; deterministic signatures; canonical message formats exact (bare hex, decimal requestId, block expiry); approve/veto/reseal distinct; malformed hex rejected. |
| `test/chain-abi.test.ts` (11 tests) | **11/11 pass** — every vault selector pinned to `contracts/LockstepVault.sol` (old broken selectors asserted absent); arities (approve/veto 3 args, createSecret 6, no `n`); encode/decode round-trips for all six writes + view builders; events match (`RequestOpened`, `SecretCreated` with creator + ciphertextHash); `requestIdFromReceipt` parses `RequestOpened`. |
| `test/cli-e2e.test.ts` (8 tests) | **8/8 pass** — full flow (init → setup → request → 2 approvals → 2 reseals → reconstruct prints the DUMMY payload); veto terminal for the request only (and only in DELAY), new request releases; k−1 approvals cannot reseal/release; non-DUMMY payload refused; delay outside 1..17280 refused; `member import` round-trips a pre-registered keypair (mismatched pair refused); loose key permissions refused; delay enforced against live Diana blocks. |
| `test/chain-live.test.ts` (3 tests) | **3/3 pass** — chain 9800, blocks advancing; fresh address has no KEM key; PQC params answer. |
| **Total** | **46/46 pass** |

Timing: unit suites ~5 s; the E2E suite takes ~2 min because every
CLI invocation reloads the (pure-JS) PQ libraries and ML-DSA keygen is
slow in JS. That is a test-speed fact, not a product claim.

## Design decisions (log)

- **D1 — Shamir library.** `secrets.js-grempe` 2.0.0 (MIT, GF(256),
  zero dependencies, maintained fork of the classic `secrets.js`).
  Chosen over hand-rolling and over unmaintained alternatives; the
  plan's "name it before Phase 1" requirement is met here. Its
  128-bit padding (99-char shares for a 32-byte secret) is documented
  in the test header, not hidden.
- **D2 — Reference Shamir is test-only.** `test/shamir.test.ts`
  contains a small independent GF(256) implementation used only to
  cross-check the theory (round-trip with k, wrong value with k−1).
  It is never imported by `src/`. Two bugs found while writing it are
  recorded here, not hidden: the generator must be 3, not 2 (2 has
  order 204 in this field), and one polynomial per secret byte must be
  shared by all shares (fresh coefficients per share break reconstruction).
- **D3 — Contract interface is the deployed one (fixed 29 Nov 2026).**
  The old CLI's ABI did not match the contract in six places
  (`createSecret` had a spurious `n`; `request` returned `bytes32`;
  `approve`/`veto` had 4 params with a wall-clock `deadline`;
  `release`/`resealCommit` took `bytes32` ids; events mis-declared) —
  every broadcast reverted. The CLI now transcribes
  `contracts/LockstepVault.sol` exactly (selectors pinned in
  `test/chain-abi.test.ts`; the deployed bytecode was checked live to
  contain the new selectors and none of the old ones). `createSecret`
  takes `members[]` in the same order as `shareCommits[]` with
  `0 < k <= n <= 16`, no zero/duplicate member; `resealCommit` takes
  a ML-DSA-87 signature over the reseal message, first-write-wins per
  member; `request` takes an `expiryBlock` and returns the sequential
  `uint256` id; `release` requires `resealCount >= k`.
- **D4 — Veto kills the request, not the secret.** A veto moves one
  `requestId` to `VETOED` (terminal for that attempt). The `secretId`
  stays usable: a new request can be opened and can release (tested).
  A single member can block any one attempt, but cannot destroy the
  vault forever. Rationale: a veto is a safety valve for one attempt,
  not a kill-switch for the secret.
- **D5 — Demo delay is 10 blocks.** The 30-second beat and a "few
  minutes" delay cannot both hold; the demo delay is fixed at 10
  blocks (~1–2 min on Diana at the ~5–10 s/block observed during the
  live run) and written in the manifest. Production delays should be
  longer; the CLI default is 10 for the demo only.
- **D6 — Prepared-calldata mode only without a vault.** With no vault
  address, every on-chain action is ABI-encoded, stored, and reported
  as prepared, NOT broadcast. The CLI never prints a fake tx hash.
  With `--vault <addr>` and a funded key it broadcasts and records the
  real hash (and throws on a reverted receipt). The deployed vault is
  `0x51aa71dea80f6cc75209a4926f8ec8dd029a2ee4` (see On-chain status).
- **D7 — Delay is enforced against live Diana blocks when known.**
  Quorum records `approvedAtBlock` from the live RPC; `reconstruct`
  refuses until `block >= releaseBlock` read from the chain
  (`getRequest`). Only when no vault is set AND the start block is
  unknown does `--allow-mock-delay` permit reconstruction — and it
  prints `MOCK MODE`. With a vault set, `--allow-mock-delay` is
  refused: the contract enforces the delay.
- **D8 — On-chain KEM check is opt-in.** `owner setup --verify-onchain`
  compares each member's `.pub.json` ML-KEM key with the chain
  registry (`fetchKemKey`) and aborts on mismatch/unregistered key.
  It is opt-in because fresh test members have no on-chain registration
  yet; the default path seals to the shared `.pub.json` keys.
- **D9 — Keys 0600, enforced.** Key files are written mode 0600 and
  `loadIdentity` refuses files readable by anyone else. No secret is
  ever printed, logged, or stored in the repo. Envelopes and ciphertext
  in the state dir are encrypted; the DEK is never stored.
- **D10 — CSPRNG only.** DEK, IV, seeds and Shamir randomness come
  from `crypto.randomBytes`. No `Math.random` anywhere in `src/` or
  `test/` (grep-verified).
- **D11 — Scope is one DUMMY secret.** The CLI builds one secret per
  vault; multi-secret management is not built. The payload is always
  labelled DUMMY, and a non-DUMMY payload is refused at setup.
- **D12 — Envelope store is the local state dir.** Envelopes live in
  `<state-dir>/vaults/<secretId>.json` on the operator's machine (plus
  each member's own copy in their identity flow). That is a single
  point of failure for *availability*, not secrecy (envelopes are
  encrypted). No decentralised storage is claimed.
- **D13 — No web key handling.** This CLI is the only place keys are
  touched. Any future dashboard must stay read-only with no key input.
- **D14 — Request expiry is a block number.** Each request carries an
  `expiryBlock` (`block.number + delayBlocks < expiryBlock <=
  block.number + 17280`, default `delayBlocks + 100` via
  `--expiry-blocks`); approve/veto/reseal/release all revert after it.
  The signed message carries the stored `expiryBlock`, not a free-form
  per-approval deadline — the old wall-clock `deadline` never existed
  on chain and could never verify.
- **D15 — No competitor names in this repo.** No rival project or
  entry name appears in code, comments, strings, file names, this
  README, or (when committed) commit/branch names. Competitive
  analysis belongs in review reports only, never in the repo.
  Verified with `grep -r` before delivery (see Files below).

## Files

```
cli/
  package.json  tsconfig.json  .gitignore  README.md (this file)
  src/
    crypto.ts    # DEK, AES-256-GCM, Shamir wrap, QoreSeal, ML-DSA-87, reseal verification
    keys.ts      # member identity, 0600 storage, permission enforcement, import of pre-registered keys
    messages.ts  # approve / veto / reseal canonical messages
    state.ts     # vault manifest + request lifecycle (REQUESTED/APPROVED/RELEASED/VETOED)
    chain.ts     # Diana RPC, v2 LockstepVault ABI, prepared-calldata / broadcast
    cli.ts       # owner / member / requester commands
  test/
    shamir.test.ts  seal.test.ts  signatures.test.ts
    cli-e2e.test.ts  chain-live.test.ts  chain-abi.test.ts
  dist/         # built output (tsc)
  ../docs/
    CLI_E2E_LIVE.md  # live Diana end-to-end record (real tx hashes)
```

## Gaps (stated plainly)

1. **Redeploy done 29 Nov 2026.** The vault was redeployed from the
   current source (commit `93c9c7b`, 9,179 runtime bytes) at
   `0x51aa71dea80f6cc75209a4926f8ec8dd029a2ee4` (deploy tx
   `0xd51f6cee60865e288a65258c99d6da8d8d5f5abeab263dd7a5c75f3e39addcbf`,
   block 10952769) — byte-for-byte verified — and the live run was
   repeated on it (`docs/CLI_E2E_LIVE.md`, live-2). The first vault
   (`0x207b05a5…`, commit `ad9143c`, 7,950 bytes) is superseded.
2. **No outside team, no video, no dashboard.** Out of scope for this
   CLI delivery.
3. **Member independence is procedural, not proven.** In the live run
   the three test members were imported on one machine (test
   identities, registered keys). A real run needs three people
   generating keys on their own devices and registering their own keys;
   the CLI supports that flow (`member init` + registration, or
   `member import` for an already-registered key) but this delivery
   does not prove it.
5. **Member independence is procedural, not proven.** In the demo the
   three test members were generated on one machine (test identities).
   A real run needs three people generating keys on their own devices
   and registering their own KEM keys; the CLI supports that flow but
   this delivery does not prove it.
