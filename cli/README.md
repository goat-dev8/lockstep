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
```

Demo run (real, 29 Nov 2026 ~02:47 EET, state in `/tmp`, mock chain):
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

## Message formats (canonical encoding)

Text, `|`-separated, all addresses lowercase, `chainId` = `9800`
(the EVM chain id as a decimal integer in the signed text):

```
lockstep-approve-v1|9800|vault|secretId|requestId|requester|deadline
lockstep-veto-v1|9800|vault|secretId|requestId|requester|deadline
lockstep-reseal-v1|9800|vault|secretId|requestId|memberIdx|envelopeHash
```

`secretId`/`requestId` are the hex ids shown by the CLI; `deadline` is
unix seconds. Approve, veto and reseal messages are pairwise distinct,
so a signature for one can never be replayed as another (tested).
`requestId` is `keccak256("lockstep-request-v1|secretId|requester|reasonHash|nonce")`.

## On-chain status — honesty table (29 Nov 2026)

| Claim | Status | Evidence |
|---|---|---|
| Diana EVM reachable, chain 9800 | **LIVE** | `chain status`: chainId 9800, block 10940238–10940276 during the demo run, 29 Nov 2026 ~02:47 EET. `test/chain-live.test.ts` re-checks this live (3/3 pass). |
| PQC params endpoint | **LIVE** | `GET /qorechain/pqc/v1/params` → `pqc_primary: true`. |
| KEM registry read | **LIVE** | `GET /qorechain/pqc/v1/kem/0x000…0001` → `{"found":false,"key":null}`. A fresh address has no KEM key (test asserts this). |
| LockstepVault deployed | **NOT DONE** | `contracts/` is empty; no vault address exists. All on-chain actions are **prepared calldata** (ABI-encoded, stored in the vault manifest, labelled `NOT broadcast`). Nothing here is a real tx. |
| Real tx hashes (createSecret / approve / veto / release / resealCommit) | **NONE** | No vault, no funded key. `env.txt` holds no Diana key. A faucet-funded test account is needed before any broadcast; that step needs a browser/faucet and is flagged for the parent, not faked here. |
| Native multisig (option B) | **NOT CLAIMED** | No P0.1/P0.2/P0.7 probe was run by this CLI work. The word "native" appears in this README only in this row. |
| Outside-team run | **NOT DONE** | No outside team was recruited in this work. |
| Recipient-count limit (1,024) | **RECORDED (code)** | `MAX_RECIPIENTS = 1024` is a constant in `@qorechain/qoreseal` 0.1.0 (tested). A live seal to 5/16/64 recipients was not probed. |

## Test results (actually executed)

| Suite | Result |
|---|---|
| `test/shamir.test.ts` (6 tests) | **6/6 pass** — 2-of-3 and 3-of-5 reconstruct; k−1 gives a wrong value and AES-GCM auth fails; invalid thresholds rejected; test-only GF(256) reference agrees with the theory. |
| `test/seal.test.ts` (9 tests) | **9/9 pass** — 3-recipient seal, each member opens, stranger fails; sizes 1568/3168/32; envelope-size formula; `MAX_RECIPIENTS` 1024; reseal verification accepts genuine / rejects hash mismatch / rejects wrong-recipient hint. |
| `test/signatures.test.ts` (7 tests) | **7/7 pass** — sizes 2592/4896/4627; deterministic keygen from seed; sign/verify + cross-library (qoresign ↔ pqc); tampered message / wrong key / truncated sig rejected; deterministic signatures; message formats exact; approve/veto/reseal distinct. |
| `test/cli-e2e.test.ts` (6 tests) | **6/6 pass** — full flow (init → setup → request → 2 approvals → 2 reseals → reconstruct prints the DUMMY payload); veto terminal for the request only, new request releases; k−1 approvals cannot reseal/release; non-DUMMY payload refused; loose key permissions refused; delay enforced against live Diana blocks. |
| `test/chain-live.test.ts` (3 tests) | **3/3 pass** — chain 9800, blocks advancing; fresh address has no KEM key; PQC params answer. |
| **Total** | **31/31 pass** |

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
- **D3 — Expected contract interface is v2 (judge fixes).** The plan's
  Phase 1 draft could not work as written: `createSecret` stored no
  member list (so `approve(memberIdx)` could not resolve a key) and
  `resealCommit` was unsigned (anyone could poison envelopes). This
  CLI encodes the fixed v2 interface: `createSecret` takes
  `members[]` in the same order as `shareCommits[]` with
  `0 < k <= n <= 16`, no zero/duplicate member; `resealCommit` takes
  a ML-DSA-87 signature over the reseal message, first-write-wins per
  member; `request` takes an `expiryBlock`; `release` requires
  `resealCount >= k`. The contract does not exist yet — if its
  executor ships a different signature, this ABI and the encodings
  must change together.
- **D4 — Veto kills the request, not the secret.** A veto moves one
  `requestId` to `VETOED` (terminal for that attempt). The `secretId`
  stays usable: a new request can be opened and can release (tested).
  A single member can block any one attempt, but cannot destroy the
  vault forever. Rationale: a veto is a safety valve for one attempt,
  not a kill-switch for the secret.
- **D5 — Demo delay is 10 blocks.** The 30-second beat and a "few
  minutes" delay cannot both hold; the demo delay is fixed at 10
  blocks (~15–20 s on Diana at the observed ~1.5 s/block) and written
  in the manifest. Production delays should be longer; the CLI default
  is 10 for the demo only.
- **D6 — Prepared-calldata mode until the vault deploys.** With no
  vault address, every on-chain action is ABI-encoded, hashed where
  applicable, stored, and reported as prepared, NOT broadcast. The
  CLI never prints a fake tx hash. With `--vault <addr>` and a funded
  key it broadcasts and records the real hash.
- **D7 — Delay is enforced against live Diana blocks when known.**
  Quorum records `approvedAtBlock` from the live RPC; `reconstruct`
  refuses until `block >= approvedAtBlock + delayBlocks`. Only when
  the start block is unknown (no vault / RPC unreachable) does
  `--allow-mock-delay` permit reconstruction — and it prints `MOCK MODE`.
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
- **D14 — Request expiry.** Each request carries a wall-clock
  `deadline` (default 24 h); approvals signed after it are refused.
  The v2 contract adds `expiryBlock` as the authoritative on-chain
  expiry (D3).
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
    keys.ts      # member identity, 0600 storage, permission enforcement
    messages.ts  # approve / veto / reseal canonical messages
    state.ts     # vault manifest + request lifecycle (REQUESTED/APPROVED/RELEASED/VETOED)
    chain.ts     # Diana RPC, v2 LockstepVault ABI, prepared-calldata / broadcast
    cli.ts       # owner / member / requester commands
  test/
    shamir.test.ts  seal.test.ts  signatures.test.ts
    cli-e2e.test.ts  chain-live.test.ts
  dist/         # built output (tsc)
```

## Gaps (stated plainly)

1. **No contract, no tx.** `LockstepVault` is not written or deployed
   (another executor owns `contracts/`). No approve/veto/release tx
   exists. The E2E suite is mock-chain plus live block reads.
2. **No funded account.** No Diana key or faucet funds were available
   to this work (`env.txt` holds no Diana key). Broadcasting needs a
   funded test account — a browser/faucet step for the parent.
3. **No P0 probes.** P0.1–P0.8 (multisig registration, threshold
   failure, authz refusal, KEM registration, recipient-count probe,
   native option B, governance question) were not run here; they belong
   to `probes/` and decide option B.
4. **No outside team, no video, no dashboard.** Out of scope for this
   CLI delivery.
5. **Member independence is procedural, not proven.** In the demo the
   three test members were generated on one machine (test identities).
   A real run needs three people generating keys on their own devices
   and registering their own KEM keys; the CLI supports that flow but
   this delivery does not prove it.
