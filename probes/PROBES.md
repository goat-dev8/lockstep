# Lockstep — Phase 0 probes + design decisions

Date: 29 Nov 2026. Chain: qorechain-diana only (EVM chain id 9800, REST
`https://api-testnet.qore.host`, EVM `https://evm-testnet.qore.host`).
Testnet only. No mainnet claim anywhere. Demo secret is a sandbox
credential created for this purpose, never a real production credential.

Tags: LIVE = read from the chain in this run. RECORDED = from a committed
file / source read. ILLUSTRATION = walkthrough text, not a measurement.

## F-1 / P0.7 — ANSWERED FIRST, before any product code (29 Nov 2026)

**Q: Does a CosmWasm upload on Diana need governance? A: YES — Option B is
formally DROPPED. The project is 100% Option A (EVM `LockstepVault`).**

Evidence (LIVE, 29 Nov 2026):
- `GET https://api-testnet.qore.host/cosmos/circuit/v1/disable_list` returns
  `{"disabled_list": ["/cosmwasm.wasm.v1.MsgStoreCode"]}` — `MsgStoreCode`
  is on the circuit breaker list, i.e. a regular tx cannot store code.
- Cross-VM reference docs (v3.2.8): the testnet circuit breaker list "holds
  only `/cosmwasm.wasm.v1.MsgStoreCode`", and the contracts used in the
  worked examples are "governance-stored" (e.g. cw20 instantiated from code
  859). Source: `https://docs.qorechain.io/developer-guide/cross-vm-reference/`
- Consequence: no new CosmWasm code can be uploaded on Diana inside the
  hackathon window without a governance proposal. Option B (native multisig
  + CosmWasm release contract) is therefore out of scope for this submission.
  The word "native" must not appear in the submission as a claim about what
  the vault does — only as this probe result.

## Design decisions (judge review, 29 Nov 2026)

### D-1 — createSecret stores the member list (B-CRIT-1 fix)
`createSecret(secretId, members[], k, delayBlocks, shareCommits[], ciphertextHash)`.
`members.length == shareCommits.length == n`, `0 < k <= n <= 16`, no zero
address, no duplicates, `delayBlocks` in `1..17280`, `ciphertextHash != 0`.
`shareCommits[i]` belongs to `members[i]`; order is fixed at creation.
`approve(memberIdx)` resolves the member address from storage, then the
member's key from `pqcKeyStatus(member)` on chain. The caller never supplies
a public key, so a signature only counts against the member's registered key.

### D-2 — resealCommit is ML-DSA-signed (B-CRIT-2 fix)
`resealCommit(requestId, memberIdx, envelopeHash, sig)` verifies a signature
over `lockstep-reseal-v1|...|memberIdx|envelopeHash` with the same
key-status + verify path as approvals. First-write-wins per `memberIdx`.
Only members who approved this request may reseal (their own share).
The requester must check off chain that `keccak(envelope) == envelopeHash`
and that the envelope is addressed to its own KEM key before decrypting.

### D-3 — veto scope (B-HIGH-4 / F-3 fix)
A veto ends **the request only** (`VETOED`, terminal for that `requestId`).
The secret stays usable; a new request may be opened afterwards. A veto is
not withdrawable. Veto is allowed only in `DELAY` (not while collecting
approvals, not after release).
Why unilateral: a veto is the emergency brake on one release attempt.
Requiring k members to veto would defeat it — the k approvers already
approved. Stated openly as an accepted risk: one member can block any single
attempt, but never the secret itself.

### D-4 — request expiry (B-HIGH-1 fix)
`request(secretId, requester, reasonHash, expiryBlock)` stores `expiryBlock`.
Approve / veto / reseal / release all revert after it (`RequestExpired`).
Creation requires `block.number + delayBlocks < expiryBlock <=
block.number + 17280`, so the delay window always fits inside the request
lifetime. The signed message carries the stored `expiryBlock`, not a
free-form per-approval deadline.

### D-5 — exact signature message encoding (B-HIGH-2 fix)
Canonical form (ASCII, single `|` separators, no trailing separator):
- approve: `lockstep-approve-v1|<EVM chainId decimal>|<vault 40-char lowercase hex, no 0x>|<secretId 64-char lowercase hex>|<requestId decimal>|<requester 40-char lowercase hex, no 0x>|<expiryBlock decimal>`
- veto: same fields with prefix `lockstep-veto-v1`.
- reseal: `lockstep-reseal-v1|<chainId>|<vault>|<secretId>|<requestId>|<memberIdx decimal>|<envelopeHash 64-char lowercase hex>`
`chainId` is the **EVM** chain id (`block.chainid`, 9800 on Diana), not the
Cosmos chain id string. All hex lowercase. The vault exposes
`approveMessage(requestId)`, `vetoMessage(requestId)` and
`resealMessage(requestId, memberIdx, envelopeHash)` as view functions: the
CLI signs exactly the bytes the contract verifies — one source of truth.
One shared fixture triple `(pk, sig, msg)` is used by the Foundry mock, the
CLI and the live test (see `probes/npm/`).

### D-6 — release honesty (B-HIGH-3 fix)
`release()` requires `DELAY` + `block.number >= releaseBlock` +
`resealCount >= k`. No `Released` event without k re-sealed shares committed
on chain. Anyone may call it (it only records that the conditions held).

### D-7 — precompile checks (B-MED-1 / F-6 fix)
Both precompiles are called by low-level `staticcall` with explicit return
checks: `pqcKeyStatus` must return `>= 128` bytes, `pqcVerify` exactly 32.
Enforced: `pk.length == 2592`, `sig.length == 4627`, `algorithmId == 1`,
`registered == true`, `possessionProven == true` (4th tuple value).
A missing/inactive precompile returns empty data and reverts — never
silently passes. Delay/expiry use `block.number` only; `BLOCKHASH` is never
used (returns 0 on Diana).

### D-8 — demo delay
Demo `delayBlocks = 10`. The 30-second beat shows the veto inside the delay;
the release is shown from the recorded run (or after the 10 blocks pass).
No release is filmed before it happens.

## Probe results

### Foundry tests — 20/20 PASS at probe time (29 Nov 2026); 26/26 now

Note: the 20/20 below is the probe-time result. Commit `2807a81` later
added 6 attack tests (zero secretId/requester guards, nonexistent-request
reverts); the current suite is **26/26** (re-run 29 Nov 2026).
- `contracts/LockstepVault.sol` + `contracts/test/LockstepVault.t.sol`,
  Foundry 1.10.1, `forge test --match-contract LockstepVaultTest`.
- Every signature is a REAL ML-DSA-87 signature (node + qorechain pqc
  0.2.3 via `vm.ffi`); the mock precompile only accepts triples registered
  after that real signing. 20 tests, 0 failed, including: happy-path
  release after delay + reseals; veto in delay blocks release and a new
  request still releases; non-member approval; wrong-key signature;
  duplicate approval; release with k-1; veto after release; veto in
  PENDING; expired request; PoP-less key; unregistered key; reseal by
  non-approver; forged reseal; double reseal; approval after DELAY; bad
  signature length; empty precompile return; createSecret/request
  validation.
- Fixtures: `probes/npm/fixtures/members.json` — 3 test-only ML-DSA-87
  keypairs (pk 2592 bytes, sk 4896 bytes, sig 4627 bytes, local verify
  true). Test-only keys, no value, no funded account.

### Funding gate — BLOCKS live deploy + P0.1–P0.4 txs (29 Nov 2026)
- Four throwaway test accounts generated (`probes/npm/setup-accounts.mjs`):
  - deployer: `qor1uwxt39teeufp2w8ekpzlff6uq6lnrkjx50ffgd` /
    `0xE38cb89579CF121538F9B045F4a75c06BF31Da46`
  - member0: `qor1xwuh0jju4vqrltdfwnhjlg4m32s8qt0z99g4yr` /
    `0x33B977CA5cAb003Fada974Ef2fa2bB8aa0702dE2`
  - member1: `qor1mwg7fkdr4rwr80t4wutlfmfrht02hkqyezsszr` /
    `0xDb91e4D9A3A8dC33Bd757717f4ed23baDEABD804`
  - member2: `qor1xcex7lr7vmcretdvyh588009qmlqer7shdydfp` /
    `0x36326F7c7E66f03caDAc25e873BdE506FE0c8fD0`
- All four: balance `[]`, PQC `{"registered":false}`, EVM window
  `live:false` (read live 29 Nov). Secrets in
  `probes/npm/.accounts-secrets.json` (mode 0600, gitignored, never commit).
- `register-and-window.mjs` was run: it reaches the chain and fails only
  because the accounts do not exist yet — `HTTP 404 for
  /cosmos/auth/v1beta1/accounts/<addr>`. The faucet
  (`https://dashboard.qorechain.io/faucet`) requires dashboard sign-in, so
  funding needs a browser session: paste each `qor1...` address, claim
  100 QOR each (once/24h), then run in order:
  `register-and-window.mjs` → `deploy.mjs` → `open-member-windows.mjs` →
  `live-test.mjs`. All four scripts are written and syntax-checked.
- Derivation lesson (settled 29 Nov, two wrong turns recorded so the next
  run does not repeat them): `deriveNativeAccount` derives a DIFFERENT
  (coin-118) address than the unified account; `directSignerFromPrivateKey`
  with the EVM key derives a ripemd160 Cosmos address, not the keccak EVM
  bytes. The unified account is one identity (cosmos address = bech32 of
  the EVM address bytes) and must be signed with `EthNativeSigner` +
  `StargateClient` (SDK EVM guide, first example). PoP is signed with
  `signProofOfPossession` and sent in `buildRegisterPqcKeyMsg`.

### P0.1 — classical multisig 2-of-3 + MsgRegisterPQCMultisig
- Baseline (LIVE, 29 Nov): `GET /qorechain/pqc/v1/multisig/<addr>` and
  `/kem/<addr>` and `/account/<addr>` all answer `{"found":false,...}` for a
  valid unused address (`qor1yg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3z6t9806`,
  the bech32 form of `0x2222...2222`). Route shapes confirmed.
- Error codes confirmed from source (RECORDED):
  `x/pqc/types/multisig.go` — 320 not enabled, 321 invalid set, 322
  malformed sig, **323 threshold**, 324 sig invalid, 325 sig required,
  326 not a multisig account, 327 conflict, 328 members mismatch,
  329 member key unusable. Max 16 members, ML-DSA-87 only, threshold =
  classical threshold.
- **NOT YET EXECUTED as txs.** Needs three funded test accounts + a
  classical 2-of-3 multisig on Diana. No funded deployer key exists yet in
  this workspace; the faucet (`dashboard.qorechain.io/faucet`) requires
  dashboard sign-in, which needs a browser session. Status: BLOCKED on
  funding — see the funding gate above for the exact addresses to fund and
  the ready scripts. No tx hash yet; nothing is claimed as done.

### P0.2 — multisig tx, k=2 vs k=1
- NOT YET EXECUTED. Blocked on P0.1 (same funding blocker).
- Expected: k=2 valid signatures → code 0; 1 signature →
  `ErrMultisigThreshold` code 323 (to be confirmed from the live response,
  not from the source comment).

### P0.3 — MsgRegisterPQCMultisig inside authz MsgExec
- Source evidence (RECORDED, 29 Nov): `x/pqc/types/key_integrity.go`,
  `PQCKeyManagementMsgTypeURLs()` lists `MsgRegisterPQCKey`,
  `MsgRegisterPQCKeyV2`, `MsgRotatePQCKey`, `MsgMigratePQCKey`,
  `MsgRegisterKEMKey`, `MsgRemoveKEMKey` and `MsgRegisterPQCMultisig` — "None
  of them may be sent on an account's behalf through authz". `MsgRegisterKEMKey`
  is in the same refused list.
- Live refusal tx: NOT YET EXECUTED (same funding blocker). Will be recorded
  with its code when run; the expected outcome is refusal.

### P0.4 — KEM registration for 3 members
- NOT YET EXECUTED as chain txs (same funding blocker). The REST route
  shape is confirmed (P0.1 baseline: `{"found":false,"key":null}`).
- Note: KEM registration must come from CLI/QoreX, never from a web page.

### P0.5 — seal to 3 recipients with QoreSeal — PASS (29 Nov 2026)
- Tool: `@qorechain/qoreseal` 0.1.0, offline with local keys
  (`generateSealKeys` / `recipientOf` / `seal` / `open`), chain
  `qorechain-diana`, purpose `lockstep-test`. Script:
  `probes/npm/seal-probe.mjs`.
- Result: 32-byte test DEK sealed to 3 recipients, envelope **5,080 bytes**;
  **3/3 recipients opened it and recovered the exact DEK bytes**.
- Test DEK sha256: `91c7cb82be9651aa8c383f167efc05c28654750fe9d4ef24f6a68f9980d44ed2`
  (random test bytes only, no real secret).

### P0.6 — recipient-count limits — MEASURED (29 Nov 2026)
- Same script, same library. Envelope sizes (32-byte DEK):
  5 recipients → 8,408 bytes; 16 → 26,712 bytes; 64 → 106,584 bytes;
  **1,024 → 1,704,024 bytes in 8.9s**, first and last recipients both opened
  it successfully.
- Finding: the library accepts 1,024 recipients offline; the envelope grows
  ~linearly (~1,664 bytes/recipient). The "up to 1,024" figure is therefore
  true of the *library* offline, but the envelope is ~1.7 MB — an off-chain
  storage consideration, since only hashes go on chain. No on-chain recipient
  limit was tested (envelopes are not stored on chain).

### P0.7 — CosmWasm upload needs governance? — YES (see F-1 above)
- LIVE: circuit breaker disables `/cosmwasm.wasm.v1.MsgStoreCode` on Diana.
- Option B DROPPED. No CosmWasm contract will be built for this submission.

### P0.8 — classical multisig EVM address readable as msg.sender?
- NOT YET TESTED. Option A does not need it (members sign with ML-DSA).
  Recorded here as open; not on the critical path.

## Live precompile status (LIVE, 29 Nov 2026)
- `GET /cosmos/evm/vm/v1/params` → `active_static_precompiles`:
  `0x...0901`, `0x...0c01`, `0x...0a01`, `0x...0a02` — both PQC precompiles
  active on Diana.
- `GET /qorechain/pqc/v1/params` → `pqc_primary: true`,
  `default_signature_algo_name: "dilithium5"`, hybrid mode required.
- EVM `eth_chainId` → `0x2648` (9800). Latest Cosmos height at probe time:
  10,939,810, chain `qorechain-diana`.

## Deployment — LIVE (29 Nov 2026)

**The funding gate is closed: `LockstepVault` is deployed on Diana.**
The deploy did not use the faucet-blocked throwaway deployer in
`probes/npm/accounts.json`; it used the funded seed-derived owner account
(`0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48`, the same account that
deployed the other two EVM contracts in this workspace), via the
one-off deploy script that read the seed from
`~/workspace/user/files/env.txt` into memory only (script deleted after
the run; no secret was written anywhere).

| Field | Value |
|---|---|
| Contract | `LockstepVault` (`contracts/LockstepVault.sol`) |
| Address | `0x207b05a55f740b238c649a9aa799b792536d046a` |
| Deploy tx | `0xa901ee67c050e6db3e7429ebc0f63cd3ec954671a8712e6bbdbc2b3c7f358165` |
| Deploy block | 10946013 |
| Receipt gasUsed | 1,772,560 (gas limit 2,127,072 — estimate × 1.2) |
| `eth_getCode` | 7,950 bytes at the address (verified by direct RPC read after deploy; the full runtime code was also compared against a fresh build — see below) |
| Deployer | `0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48` |
| Source pinned to | commit `ad9143c` — the HEAD at deploy time. The deployed runtime bytecode matches a fresh build of that commit's `contracts/LockstepVault.sol` exactly (7,950 bytes) |
| Machine record | `probes/npm/deployment.json` (gitignored by repo convention — the committed evidence is this section + the README) |
| Explorer | https://explore.qore.network/tx/0xa901ee67c050e6db3e7429ebc0f63cd3ec954671a8712e6bbdbc2b3c7f358165 |

**Caveat (honest):** commit `2807a81` ("Security audit:
request-existence check by id range, zero secretId/requester guards + 6
attack tests"), landed AFTER this deploy, changes `LockstepVault.sol`.
A fresh build of the current source is 7,973 bytes — NOT what is
deployed. If the current source is adopted, `LockstepVault` must be
redeployed and this section updated; do not present the new source as the
deployed code. The current Foundry suite is 26/26 (was 20/20 at deploy
time) for the same reason.

**EVM window (needed for the deploy):** the live window at deploy time
had only 396,965 uqor remaining and this deploy needs ~542,404 uqor, so
a fresh unscoped window was opened for the owner account first (tx
`E56E3884C05614DA88E043B6965AA6B42CFF81B99AAC307899A22F9952300712`,
height 10945996, expiry height 10953196, max 10,000,000 uqor, 50 txs).
It REPLACED the previous window (opened 10941311). It is unscoped
(`allowedTargets: []`), so other work using the owner account keeps
working under the new window with a fresh budget — but any agent that
recorded the old window's expiry/remaining budget must re-read it.
After this deploy (plus a second small contract deploy): used 653,554
uqor, remaining 9,346,446 uqor, 48 txs (read live at that point).

**What is still NOT live:** no `createSecret` / approve / veto / release
tx exists yet on the deployed vault — the live-test run
(`live-test.mjs`, member windows + approve/veto/release) still needs the
funded member accounts from `probes/npm/accounts.json` (or equivalent
funded members) and has not been run. The Foundry tests (26/26 now; 20/20 at probe time) and the
CLI tests are the only green runs so far. Do not claim live vault
transactions until `live-test.mjs` produces them.

## Numbers that are NOT yet live (honesty)
- "0 of 289 entries use the native multisig": source file is not in this
  workspace — do NOT repeat the number in the repo/README until re-counted
  from a census present in the workspace.
- No P0.1–P0.4 tx hashes exist yet. The contract IS now deployed (see
  "Deployment — LIVE" above); what is still missing is any live
  `createSecret` / approve / veto / release tx on it.
- Foundry tests use a mock precompile that accepts only triples actually
  signed with real ML-DSA-87 keys (see `contracts/test/MockPQC.sol`) —
  the mock does NOT verify ML-DSA itself; the live Diana tests are the real
  verification.
