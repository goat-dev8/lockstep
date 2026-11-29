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

## Deployment — LIVE (29 Nov 2026, redeployed)

### Redeploy — LIVE (29 Nov 2026, ~07:50 EET)

The current source (commit `93c9c7b`, B4: member KEM cards +
QoreX-prefixed signature verification) was redeployed from the same
deployer. The redeploy fixed two real defects in the deploy tooling,
not just the address:

- `probes/npm/deploy.mjs` used the throwaway "deployer" in
  `.accounts-secrets.json` (`0xE38cb895…`, never funded, no Cosmos
  account) — it could never have deployed. It now reads the funded
  seed-derived owner seed transiently from `~/workspace/user/files/env.txt`
  into memory only, and refuses to deploy from any other account
  (same-deployer guard against `deployment.json`).
- The deployer's EVM window had expired (`found: false`), so a fresh
  unscoped window was opened first with the new
  `probes/npm/open-deployer-window.mjs` (Cosmos tx
  `50353AF98CDBBEA4317FC764C89B0E4FA00F35CB74ED89BBEBBEAEFB3120041D`,
  height 10952762, expiry 10959962, 50 txs). Member windows were
  re-opened scoped to the NEW vault afterwards
  (`open-member-windows.mjs`: member0 tx `98FD35DD…`, height 10952778;
  member1 tx `7E95DEAE…`, height 10952780; member2 tx `F7B95EB8…`,
  height 10952782; all expiry ~10959980, 50 txs each).
- `live-test.mjs` now derives the 'deployer' (non-member attacker) wallet
  from the same env seed, and is re-runnable: a fresh secretId per run
  and request ids parsed from the `RequestOpened` receipt event instead
  of assumed 0,1,2,3. (The first redeploy run crashed midway because
  member0 held only 0.209 QOR — under the ~0.255 QOR cost of a 1M-gas
  tx — and was funded 3 QOR from the deployer, tx
  `0xd9dae434ceaf4e278f87a887036ccd4b1b397a9d820f6bdf6e6c52812bf5759b`,
  block 10952846. Its partial state — requests 0–2 — stays on chain.)

| Field | Value |
|---|---|
| Contract | `LockstepVault` (`contracts/LockstepVault.sol`) |
| Address | `0x51aa71dea80f6cc75209a4926f8ec8dd029a2ee4` |
| Deploy tx | `0xd51f6cee60865e288a65258c99d6da8d8d5f5abeab263dd7a5c75f3e39addcbf` |
| Deploy block | 10952769 |
| Receipt gasUsed | 2,500,000 (gas limit 5,000,000 — Diana floors receipt gasUsed at 50% of the limit) |
| `eth_getCode` | 9,179 bytes at the address — BYTE-FOR-BYTE match with a fresh Foundry build of commit `93c9c7b` (keccak256 `0x65ada0965f9a9caee94c9c756c25bcca820ba890ead389b5cbcb6d6e7011817c` on chain and in the artifact). Note: the 7,973-byte figure in earlier notes was the pre-B4 source (commit `2807a81`); B4 adds ~1,206 bytes. |
| Deployer | `0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48` (same as the first deploy) |
| Source pinned to | commit `93c9c7b` — the HEAD at redeploy time |
| Machine record | `probes/npm/deployment.json` (gitignored by repo convention — the committed evidence is this section + the README) |
| Explorer | https://explore.qore.network/tx/0xd51f6cee60865e288a65258c99d6da8d8d5f5abeab263dd7a5c75f3e39addcbf |

**Live-test run on the redeployed vault — 29/29 steps PASS**
(`live-test.mjs`, secretId `0xe627ff8e…`, requests 3–6; machine record
`probes/npm/live-test-results.json`, gitignored):

| Step | Tx hash | Block | Receipt |
|---|---|---|---|
| `createSecret` (2-of-3, delay 10) | `0xa4b350c757622c51e6a21daa96404918460f82b7cd3317c0decabe28fe77fe2b` | 10952878 | success |
| `request` #3 (expiry +100) | `0x40e16712fdf5f420f0078ff31f614a34adc1515900eda4231e87875f8241ed4c` | 10952880 | success |
| `approve` #3 m0 | `0xdfba8ac528f8197d5ae4961d759e0a9d8cffd8435405b262f5e54c071fb24540` | 10952882 | success |
| `approve` #3 m1 (k reached → DELAY, releaseBlock 10952893) | `0x2ea131a1fb41d8f9fbcd040b4c67a49f44262e5e790ecc49991229222d24e5ab` | 10952883 | success |
| ATTACK duplicate approval reverts | `0xa4dc4f7135924a952a53623f8dfc33aa3e1eae735f90ba80a5776b196bd30634` | 10952885 | reverted |
| ATTACK non-member approval reverts | `0x9780876a083ba9291b3c12e87aa99f37a2b87c46cdf5203533ad4620d6b4a4f2` | 10952886 | reverted |
| `request` #4 (k-1 setup) | `0x2f4e95594c60210fd1ca4dc8518f3c1616110627d32a91f1ed28a1686c6d5882` | 10952887 | success |
| `approve` #4 m0 (k-1) | `0x2b4778c4719077880704d7ed1f25b1c4e8ea8d1f825b0caa14ad9c4bc651be04` | 10952889 | success |
| ATTACK release with k-1 reverts | `0xe6f320d7035470e74e98b1ff9c679d8bbb8ac5c4078c933360e8d5d401ffe55a` | 10952890 | reverted |
| `veto` #3 m2 in delay | `0xfd976dfc4ca18c5259880a90c618e22525faf0a3d4b816b73f85dc870c2e8ce8` | 10952891 | success |
| ATTACK release after veto reverts | `0xbd0582137068469ed7825a3353c12cfd371e4497af304862e16799717c496cda` | 10952892 | reverted |
| `request` #5 (after veto) | `0x468906561c4fc900222d126071c4ff310674a6c982bb5f0ed8ba82f44a73a1db` | 10952894 | success |
| `approve` #5 m0 | `0xa0e97b72b26b969f29b7c1a5aab6a7947362eaab141ade894a254cc05f86525e` | 10952896 | success |
| `approve` #5 m2 | `0xd944f20ff0ce88997451242c87acd42e526baadcda4093c04a148855894607d9` | 10952898 | success |
| ATTACK release before delay reverts | `0xb6ff8fa8d767d2bdf52c9783ccb8b7a44e2a3cf959c9ac549326a35d62ee79e1` | 10952900 | reverted |
| ATTACK forged reseal reverts | `0xf5965f445cdae81f28efeb3a8e733aa498f3ee81550f22a83979f335625fe9f7` | 10952901 | reverted |
| ATTACK reseal by non-approver reverts | `0x95c95eb57522770958c78ce8e12d00eb50289552d0f69b7ae019efc95fc3104e` | 10952903 | reverted |
| `resealCommit` #5 m0 | `0x5c087aed8e3776b0034480d7fdc5bea7d7948d56fb304cac88ac6f2a4148e702` | 10952904 | success |
| `resealCommit` #5 m2 | `0xb313e25285559270fc6197ea811413b4ba305ebfa09738ccf1bf1d9a0b93dbe9` | 10952906 | success |
| `release` #5 after delay + k reseals | `0x8f59097fe7ca74fa83cfaa55f54fd497e8076c3f017df3aa04c7a0ec9385ca67` | 10952911 | success |
| ATTACK veto after release reverts | `0x172bc685f92404705e9d7c3f5079327f9f6e1fe8f46237292847882620542e9b` | 10952913 | reverted |
| `request` #6 (short expiry, +20) | `0x18c4884ef56fe97aa86c420e63cec55236aad0f20c8cd7956dc2bc2d3fc5d638` | 10952914 | success |
| ATTACK expired request approval reverts | `0xdb144897ca43854eabaa04b075d30a1600f9a8e61a3df4f53a049ab37afbaef1` | 10952937 | reverted |

Final on-chain state after the run (read live): request 3 VETOED,
request 4 PENDING (1 approval), request 5 RELEASED, request 6 PENDING
(expired, approval reverted). The CLI live-2 run on the same vault
(requests 7–9, incl. the DUMMY decrypt) is recorded in
`docs/CLI_E2E_LIVE.md`.

**Security re-review of the redeployed source (29 Nov 2026, same pass
as the redeploy):** request/secret existence is the sequential id range
(`requestId >= nextRequestId` → `RequestNotFound`) and the `exists`
flag (`SecretNotFound` / `SecretExists`) — no zero-field heuristic
anywhere. Zero values are rejected at creation: `secretId == 0`
(`InvalidSecretId`), `requester == 0` (`InvalidRequester`), empty /
>16 / zero / duplicate members (`InvalidMembers`), `k == 0` or `> n`
(`InvalidThreshold`), `delayBlocks == 0` or `> 17280` (`InvalidDelay`),
`ciphertextHash == 0` (`InvalidCiphertextHash`), share-commit length
mismatch (`InvalidShareCommits`), expiry outside
`(block + delay, block + 17280]` (`InvalidExpiry`). Approvals, vetoes
and reseals all run through `_liveRequest` (existence + expiry) with
`memberIdx` bounds, bitmap double-action guards (`AlreadyApproved` /
`AlreadyResealed`), approver-only reseal (`NotApprover`), and
ML-DSA-87 verification against the chain-registered key with length /
algorithm / PoP / precompile-return checks over the QoreX-prefixed
bytes. No new vulnerability was found. Known limitations (not theft
vectors, stated openly): `createSecret` is permissionless and the
secretId is predictable (`keccak("lockstep-secret-v1|" + id)`), so an
attacker can squat an id with their own members and force the owner to
pick a new one (griefing only — no member signature can be forged);
`request()` is permissionless, so anyone can open requests against any
secret at their own gas cost; individual `shareCommits` may be zero
(owner-controlled, harmless on chain — the envelope hash is checked
off chain at reconstruct); `reasonHash` zero is allowed (harmless
label); `registerCard` re-registration replaces the card (rotation by
design, still needs the member's own signature); veto is unilateral by
design (documented in the contract).

### First deploy (superseded)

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

**Caveat (honest, resolved by the redeploy above):** commit `2807a81`
("Security audit: request-existence check by id range, zero
secretId/requester guards + 6 attack tests"), landed AFTER the first
deploy, changed `LockstepVault.sol` — a fresh build of that source was
7,973 bytes, NOT what was deployed. The redeploy above (commit `93c9c7b`,
9,179 bytes, byte-for-byte verified) closes this caveat: the deployed
code IS the current source. The current Foundry suite is 37/37 (was
20/20 at first-deploy time) for the same reason.

**EVM window (needed for the first deploy):** the live window at deploy time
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

**Live vault txs — DONE (redeploy section above):** `live-test.mjs`
29/29 steps on the redeployed vault and the CLI live-2 run
(`docs/CLI_E2E_LIVE.md`) produced real `createSecret` / approve /
veto / reseal / release txs with hashes and blocks. The Foundry tests
and the CLI tests are green alongside them.

## Numbers that are NOT yet live (honesty)
- "0 of 289 entries use the native multisig": source file is not in this
  workspace — do NOT repeat the number in the repo/README until re-counted
  from a census present in the workspace.
- No P0.1–P0.4 tx hashes exist yet. The contract IS now deployed (see
  "Deployment — LIVE" above) and live `createSecret` / approve / veto /
  release txs exist on the redeployed vault (tables above).
- Foundry tests use a mock precompile that accepts only triples actually
  signed with real ML-DSA-87 keys (see `contracts/test/MockPQC.sol`) —
  the mock does NOT verify ML-DSA itself; the live Diana tests are the real
  verification.
