[![Watch the demo (2:30, 1080p)](docs/cover.webp)](https://raw.githubusercontent.com/goat-dev8/lockstep/main/docs/demo.mp4)

**Watch the demo (2:30, 1080p)** — click the cover to play the full real flow filmed live on the testnet site: seal a secret, k of n approve, wait the delay, release it — and the veto that stops it — the original 1080p file, no download needed.

[Full quality — original 1080p mp4](https://raw.githubusercontent.com/goat-dev8/lockstep/main/docs/demo.mp4)

<p align="center">
  <a href="https://build.qorechain.io/p/lockstep"><img alt="Built on QoreChain" src="https://build.qorechain.io/badge/lockstep.svg"></a>
  <a href="https://github.com/goat-dev8/lockstep/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/goat-dev8/lockstep/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-0b6b4b"></a>
  <a href="https://www.youtube.com/watch?v=4EJd0SZJbuA"><img alt="Demo film on YouTube" src="https://img.shields.io/badge/YouTube-demo%20film-red"></a>
  <a href="#proof--tests-re-run-2-dec-2026"><img alt="Tests: 170 passing" src="https://img.shields.io/badge/tests-170%20passing-2FA46A"></a>
</p>

<p align="center">
  <a href="https://build.qorechain.io/p/lockstep"><b>Project page</b></a> ·
  <a href="https://lockstep-app.vercel.app/">Live app</a> ·
  <a href="https://www.youtube.com/watch?v=4EJd0SZJbuA">Demo film</a> ·
  <a href="https://github.com/goat-dev8/lockstep">Repo</a>
</p>

# Lockstep

**Company secrets that open only when k of n people agree — sealed so even Q-Day can't read them.**

Lockstep is an entry for the QoreChain Developer Fest "Build Before Q-Day" (**Encrypted Apps** track).
Testnet only: `qorechain-diana`, EVM chain id **9800**. No mainnet anywhere in this repo — no
mainnet claim, no mainnet address, no mainnet transaction.

> **Last verified: 2 Dec 2026** — `node scripts/verify-readme.mjs`:
> **88/88 checks passed** (Diana block 11147076 at run time). Every number below was
> **RECORDED** (from a committed probe file) or **ILLUSTRATION** (a walkthrough, not a
> measurement). Re-run the check any time with:
>
> ```bash
> node scripts/verify-readme.mjs
> ```
>
> It exits non-zero if any claim drifted. **Rule: any deploy, fix, or re-audit updates
> this README in the same commit** — a README that disagrees with the chain is a defect.

- **Live site:** <https://lockstep-app.vercel.app/>
- **Featured image (project page):** [`docs/cover.webp`](docs/cover.webp) — 2048×1152, the cover uploaded to build.qorechain.io.
- **Repo:** <https://github.com/goat-dev8/lockstep>
- **Vault:** [`0x51aa71dea80f6cc75209a4926f8ec8dd029a2ee4`](https://explore.qore.network/address/0x51aa71dea80f6cc75209a4926f8ec8dd029a2ee4?network=testnet)
- **QCAI Stage 1:** **85/100 MEDIUM** (0 Critical, 1 High, 2 Medium, 1 Low, 1 Info) —
  [report](https://dashboard.qorechain.io/audits/QCAIA-1795977205123-51B2FD27) ·
  raw API data `docs/audit/stage-1-2026-11-29.json` · full verdicts in [`docs/AUDIT.md`](docs/AUDIT.md)
- **QCAI Stage 2:** **82/100 MEDIUM** (0 Critical, 1 High, 2 Medium, 1 Low, 1 Info) —
  [report](https://dashboard.qorechain.io/audits/QCAIA-1795980237706-F89F8DFB)
  (profile short ID #8DFB) · same unchanged source, 29 Nov 2026 — **0 real findings**,
  verdicts in [`docs/AUDIT.md`](docs/AUDIT.md) · authentic dashboard PDF in
  `docs/audit/stage-2-2026-11-29.pdf`

![The Lockstep ritual](docs/ritual.svg)

## Contents

- [The pain, in one sentence](#the-pain-in-one-sentence)
- [The ritual](#the-ritual)
- [How the post-quantum crypto actually works](#how-the-post-quantum-crypto-actually-works)
- [Architecture](#architecture)
- [Proof — deployment](#proof--deployment)
- [Proof — live requests on the vault](#proof--live-requests-on-the-vault)
- [Proof — live transactions](#proof--live-transactions)
- [Proof — tests (re-run 2 Dec 2026)](#proof--tests-re-run-2-dec-2026)
- [Proof — QCAI Stage 1 audit](#proof--qcai-stage-1-audit)
- [Proof — QCAI Stage 2 audit — 82/100 MEDIUM](#proof--qcai-stage-2-audit--82100-medium)
- [Proof — QoreSeal measurements (RECORDED, offline)](#proof--qoreseal-measurements-recorded-offline)
- [Proof — KEM keys registered on chain (LIVE, 30 Nov 2026)](#proof--kem-keys-registered-on-chain-live-30-nov-2026)
- [Honesty table](#honesty-table)
- [Threat model](#threat-model)
- [Screenshots](#screenshots)
- [Run it](#run-it)
- [Deploy the contract](#deploy-the-contract)
- [Licence](#licence)

## The pain, in one sentence

"Our only admin left, and nobody has the server passwords."

## The ritual

1. **Seal (owner, once).** A random 256-bit data key (DEK) encrypts the secret with
   **AES-256-GCM**. The DEK is split into n Shamir shares (threshold k), and each share is
   sealed to one member's **ML-KEM-1024** key with QoreSeal. Only hashes and envelopes go
   on chain — never the secret, never a share, never a key.
2. **Request.** Anyone opens a request on chain with a reason hash and an expiry block.
   The request lifetime must cover the delay, so a release is always reachable inside it.
3. **Approve.** Each member signs with their **ML-DSA-87** key. The contract reads the
   member's key from the chain itself (`pqcKeyStatus`, 0x0A02) and verifies the signature
   on chain (`pqcVerify`, 0x0A01) — the caller never supplies a public key, so a signature
   only counts against that member's registered key. After k distinct approvals the
   request enters the delay.
4. **Delay + veto.** During the delay (blocks, not wall-clock — 10 blocks in the live
   demo) any member can veto with a signed veto. A veto kills **that request only**; the
   secret stays sealed and usable for a new request. A veto is not withdrawable.
5. **Re-seal.** Approving members re-seal their shares to the requester's KEM key. Each
   re-seal is itself ML-DSA-signed and committed on chain by hash (`resealCommit`); only
   members who approved may re-seal, first-write-wins per member.
6. **Release.** After the delay, once k re-sealed shares are committed, `release()`
   records that the release conditions held. The requester reconstructs the DEK from the
   k re-sealed shares and decrypts off chain. Every approval, veto, re-seal and release is
   a permanent on-chain event.

The demo secret is a **dummy sandbox credential, never a real one** — no
real production credential ever goes on a public chain.

## How the post-quantum crypto actually works

No hand-waving. Every mechanism below is in the code cited next to it.

| Layer | Mechanism | Where |
|---|---|---|
| Payload | Random 256-bit DEK, **AES-256-GCM**; the AAD binds the ciphertext to the secret id, so a wrong DEK fails the auth tag instead of silently decrypting garbage | `cli/src/crypto.ts` (`createCipheriv('aes-256-gcm', …)`) |
| Sharing | DEK split with Shamir, `secrets.js-grempe` 2.0.0 (GF(256)); threshold k of n | `cli/src/crypto.ts` |
| Sealing | Each share sealed to one member's **ML-KEM-1024** public key with QoreSeal (`@qorechain/qoreseal` 0.1.0); ML-KEM-1024 key 1,568 B, secret key 3,168 B, ciphertext 1,568 B | `cli/src/crypto.ts` |
| Member cards | A member's page-generated ML-KEM-1024 key is bound to their PQ identity by storing only `keccak256` of the 1,568-byte key on chain (`registerCard`), signed by the member's own ML-DSA-87 key over the prefixed card message. The KEM key itself never goes on chain. Re-registration replaces the card (KEM rotation) | `contracts/LockstepVault.sol` (`registerCard`, `MemberCard`) |
| Approvals | **ML-DSA-87** signatures (public key 2,592 B, signature 4,627 B, `algorithmId == 1`), verified **on chain** by the QoreChain precompiles: `pqcVerify` at `0x…0a01`, `pqcKeyStatus` at `0x…0a02`. The 4th tuple value, `possessionProven`, must be true | `LockstepVault.sol:66-74, :505-525` |
| Message format | One canonical encoding, exposed by the vault itself as view functions (`approveMessage` / `vetoMessage` / `resealMessage` / `cardMessage` + `*SignedMessage` variants) — the CLI signs exactly the bytes the contract verifies. What `pqcVerify` checks is the QoreX `signArbitrary` form: `"qorechain-msg-v1\|qorechain-diana\|" + data`. A signature over the raw message does **not** verify | `LockstepVault.sol:191-280` |
| Delay / expiry | `block.number` only. `BLOCKHASH` is never used (it returns 0 on Diana); `block.timestamp` is never used for the delay | `LockstepVault.sol:434-442` |
| Bounds | `MAX_MEMBERS = 16`, delay `1..17280` blocks, expiry `≤ block.number + 17280` | `LockstepVault.sol:74-76, :326` |

## Architecture

![Lockstep architecture](docs/architecture.svg)

| Path | What |
|---|---|
| `contracts/` | `LockstepVault.sol` (Solidity 0.8.24, no dependencies) + Foundry tests |
| `cli/` | Owner / member / requester CLI (TypeScript) — Shamir, QoreSeal, ML-DSA-87 |
| `web/` | Landing + dashboard (Vite + React 18 + TS + Tailwind) — create / request / release and QoreX approve / veto / re-seal all run from the connected wallet on `/app` |
| `probes/` | Phase-0 probes, decisions and the live-deployment runbook (`PROBES.md`) |
| `docs/` | `AUDIT.md` (QCAI verdicts), `CLI_E2E_LIVE.md` (live CLI run), `B4_PART_B.md`, `audit/` (Stage 1 report PDF + raw JSON), `ritual.svg`, `architecture.svg`, `screenshots/` |
| `scripts/` | `verify-readme.mjs` — re-checks every claim in this README against the chain |

## Proof — deployment

| Field | Value |
|---|---|
| Contract | `LockstepVault` |
| Address | [`0x51aa71dea80f6cc75209a4926f8ec8dd029a2ee4`](https://explore.qore.network/address/0x51aa71dea80f6cc75209a4926f8ec8dd029a2ee4?network=testnet) |
| Deploy tx | [`0xd51f6cee…`](https://explore.qore.network/tx/0xd51f6cee60865e288a65258c99d6da8d8d5f5abeab263dd7a5c75f3e39addcbf) — receipt status **1**, block **10952769**, gas used **2,500,000** |
| Deployer | `0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48` (funded seed-derived owner account) |
| Runtime code | **9,179 bytes** (`eth_getCode`, re-read this pass) |
| Byte-identical proof | On-chain code == fresh `forge build` of the current source, byte for byte; keccak256 `0x65ada0965f9a9caee94c9c756c25bcca820ba890ead389b5cbcb6d6e7011817c` (recomputed this pass, 29 Nov 2026). Source commit `93c9c7b` (B4: member KEM cards + QoreX-prefixed verification) |
| Vault balance | **0 QOR** — the vault holds no funds (`eth_getBalance`, re-read this pass) |
| Superseded vault | `0x207b05a55f740b238c649a9aa799b792536d046a`, deploy tx `0xa901ee67c050e6db3e7429ebc0f63cd3ec954671a8712e6bbdbc2b3c7f358165`, block 10946013, 7,950 bytes (pre-B4 build). Do not use it. |

Correction note: an earlier recorded keccak (`0xa81317ea…`) matched neither the deployed
bytecode nor the creation bytecode and was wrong; it is corrected here and in
`docs/B4_PART_B.md`. `probes/PROBES.md` was fixed in the same commit as this README.

## Proof — live requests on the vault

Read live from the chain in this pass (block **11147076**). Counts move as new requests
appear; the baseline below is what `scripts/verify-readme.mjs` enforces as a floor
(counts may only grow — a decrease would mean a chain rewrite).

| | Count |
|---|---|
| Total requests (`nextRequestId`) | **16** |
| PENDING (collecting approvals) | 5 |
| DELAY (quorum reached, veto window open) | 4 |
| RELEASED | 3 |
| VETOED | 4 |

| # | Status | Approvals | Reseals | Release block | Expiry block |
|---|---|---|---|---|---|
| 0 | VETOED | 2 | 0 | 10952803 | 10952887 |
| 1 | PENDING | 1 | 0 | — | 10952895 |
| 2 | DELAY | 2 | 0 | 10952817 | 10952902 |
| 3 | VETOED | 2 | 0 | 10952893 | 10952978 |
| 4 | PENDING | 1 | 0 | — | 10952984 |
| 5 | RELEASED | 2 | 2 | 10952908 | 10952992 |
| 6 | PENDING | 0 | 0 | — | 10952932 |
| 7 | RELEASED | 2 | 2 | 10953050 | 10953140 |
| 8 | VETOED | 2 | 0 | 10953078 | 10953170 |
| 9 | DELAY | 2 | 0 | 10953093 | 10953185 |
| 10 | PENDING | 0 | 0 | — | 10998903 |
| 11 | PENDING | 0 | 0 | — | 10999602 |
| 12 | VETOED | 2 | 0 | 11000145 | 11000180 |
| 13 | DELAY | 2 | 1 | 11000267 | 11000293 |
| 14 | DELAY | 2 | 0 | 11000962 | 11000988 |
| 15 | RELEASED | 2 | 2 | 11003612 | 11004166 |

Requests **2, 9, 13 and 14 sit in DELAY past their expiry block** — they can never
release now (`_liveRequest` reverts `RequestExpired` for any action on them) and their
status stays DELAY forever. That is the contract working as designed: an abandoned
request dies by expiry instead of lingering releasable. Requests 10–11 expired
PENDING (never approved). Requests 13–14 reached DELAY on the old +110-block expiry,
which ran out mid-ceremony before the re-seals landed; the fix (+600 blocks) is what
request 15 ran on (see below). Requests 0–2 predate the documented live-test run;
their run attribution was not recorded in the probes, so none is claimed here — only
the live state above.

## Proof — live transactions

Every hash below was re-checked in this pass: receipt exists, status and block match.
Attack transactions are **expected to revert** (status 0) — that is the proof the guard
holds. Full tables with the step-by-step story: `probes/PROBES.md` (live-test) and
`docs/CLI_E2E_LIVE.md` (CLI live-2).

### Live-test run — 29/29 steps on the redeployed vault (requests 3–6)

Secret `0xe627ff8e…` (truncated in the probe record), 2-of-3, delay 10.

| Step | Tx hash | Block | Receipt |
|---|---|---|---|
| `createSecret` | [`0xa4b350c7…`](https://explore.qore.network/tx/0xa4b350c757622c51e6a21daa96404918460f82b7cd3317c0decabe28fe77fe2b) | 10952878 | 1 |
| `request` #3 | [`0x40e16712…`](https://explore.qore.network/tx/0x40e16712fdf5f420f0078ff31f614a34adc1515900eda4231e87875f8241ed4c) | 10952880 | 1 |
| `approve` #3 m0 | [`0xdfba8ac5…`](https://explore.qore.network/tx/0xdfba8ac528f8197d5ae4961d759e0a9d8cffd8435405b262f5e54c071fb24540) | 10952882 | 1 |
| `approve` #3 m1 (k → DELAY, releaseBlock 10952893) | [`0x2ea131a1…`](https://explore.qore.network/tx/0x2ea131a1fb41d8f9fbcd040b4c67a49f44262e5e790ecc49991229222d24e5ab) | 10952883 | 1 |
| ATTACK duplicate approval reverts | [`0xa4dc4f71…`](https://explore.qore.network/tx/0xa4dc4f7135924a952a53623f8dfc33aa3e1eae735f90ba80a5776b196bd30634) | 10952885 | 0 |
| ATTACK non-member approval reverts | [`0x9780876a…`](https://explore.qore.network/tx/0x9780876a083ba9291b3c12e87aa99f37a2b87c46cdf5203533ad4620d6b4a4f2) | 10952886 | 0 |
| `request` #4 (k-1 setup) | [`0x2f4e9559…`](https://explore.qore.network/tx/0x2f4e95594c60210fd1ca4dc8518f3c1616110627d32a91f1ed28a1686c6d5882) | 10952887 | 1 |
| `approve` #4 m0 (k-1) | [`0x2b4778c4…`](https://explore.qore.network/tx/0x2b4778c4719077880704d7ed1f25b1c4e8ea8d1f825b0caa14ad9c4bc651be04) | 10952889 | 1 |
| ATTACK release with k-1 reverts | [`0xe6f320d7…`](https://explore.qore.network/tx/0xe6f320d7035470e74e98b1ff9c679d8bbb8ac5c4078c933360e8d5d401ffe55a) | 10952890 | 0 |
| `veto` #3 m2 in delay | [`0xfd976dfc…`](https://explore.qore.network/tx/0xfd976dfc4ca18c5259880a90c618e22525faf0a3d4b816b73f85dc870c2e8ce8) | 10952891 | 1 |
| ATTACK release after veto reverts | [`0xbd058213…`](https://explore.qore.network/tx/0xbd0582137068469ed7825a3353c12cfd371e4497af304862e16799717c496cda) | 10952892 | 0 |
| `request` #5 (after veto) | [`0x46890656…`](https://explore.qore.network/tx/0x468906561c4fc900222d126071c4ff310674a6c982bb5f0ed8ba82f44a73a1db) | 10952894 | 1 |
| `approve` #5 m0 | [`0xa0e97b72…`](https://explore.qore.network/tx/0xa0e97b72b26b969f29b7c1a5aab6a7947362eaab141ade894a254cc05f86525e) | 10952896 | 1 |
| `approve` #5 m2 | [`0xd944f20f…`](https://explore.qore.network/tx/0xd944f20ff0ce88997451242c87acd42e526baadcda4093c04a148855894607d9) | 10952898 | 1 |
| ATTACK release before delay reverts | [`0xb6ff8fa8…`](https://explore.qore.network/tx/0xb6ff8fa8d767d2bdf52c9783ccb8b7a44e2a3cf959c9ac549326a35d62ee79e1) | 10952900 | 0 |
| ATTACK forged reseal reverts | [`0xf5965f44…`](https://explore.qore.network/tx/0xf5965f445cdae81f28efeb3a8e733aa498f3ee81550f22a83979f335625fe9f7) | 10952901 | 0 |
| ATTACK reseal by non-approver reverts | [`0x95c95eb5…`](https://explore.qore.network/tx/0x95c95eb57522770958c78ce8e12d00eb50289552d0f69b7ae019efc95fc3104e) | 10952903 | 0 |
| `resealCommit` #5 m0 | [`0x5c087aed…`](https://explore.qore.network/tx/0x5c087aed8e3776b0034480d7fdc5bea7d7948d56fb304cac88ac6f2a4148e702) | 10952904 | 1 |
| `resealCommit` #5 m2 | [`0xb313e252…`](https://explore.qore.network/tx/0xb313e25285559270fc6197ea811413b4ba305ebfa09738ccf1bf1d9a0b93dbe9) | 10952906 | 1 |
| `release` #5 after delay + k reseals | [`0x8f59097f…`](https://explore.qore.network/tx/0x8f59097fe7ca74fa83cfaa55f54fd497e8076c3f017df3aa04c7a0ec9385ca67) | 10952911 | 1 |
| ATTACK veto after release reverts | [`0x172bc685…`](https://explore.qore.network/tx/0x172bc685f92404705e9d7c3f5079327f9f6e1fe8f46237292847882620542e9b) | 10952913 | 0 |
| `request` #6 (short expiry, +20) | [`0x18c4884e…`](https://explore.qore.network/tx/0x18c4884ef56fe97aa86c420e63cec55236aad0f20c8cd7956dc2bc2d3fc5d638) | 10952914 | 1 |
| ATTACK expired-request approval reverts | [`0xdb144897…`](https://explore.qore.network/tx/0xdb144897ca43854eabaa04b075d30a1600f9a8e61a3df4f53a049ab37afbaef1) | 10952937 | 0 |

### CLI live-2 run — secret `live-2` on the redeployed vault (requests 7–9)

`secretId` [`0xa5d632e5…`](https://explore.qore.network/tx/0xa5d632e5b69f986fd3b3949a3b2b4c0dc955b68de999a8a535308f1c7f24ac6e),
`ciphertextHash` [`0xd90dcd32…`](https://explore.qore.network/tx/0xd90dcd325336812e4d790f0454b865c6d262b26897a28a9a597aa4469a8b97d6),
2-of-3, delay 10. Members: alice/member0 `0x33B977CA5cAb003Fada974Ef2fa2bB8aa0702dE2`,
bob/member1 `0xDb91e4D9A3A8dC33Bd757717f4ed23baDEABD804`,
carol/member2 `0x36326F7c7E66f03caDAc25e873BdE506FE0c8fD0`.

| Step | Tx hash | Block | Receipt |
|---|---|---|---|
| `registerCard` alice | [`0x89aea188…`](https://explore.qore.network/tx/0x89aea188293d9db93e08518db5252bd5401880fa7bb0475cbb6cdc414d88a8fa) | 10953024 | 1 |
| `registerCard` bob | [`0x8906ee05…`](https://explore.qore.network/tx/0x8906ee0584f54124a28cfbced3bdbeb1391a04ef9f5265ad663ceb4599aeb592) | 10953027 | 1 |
| `registerCard` carol | [`0xc25c0804…`](https://explore.qore.network/tx/0xc25c08041fedb3c8557450934f90e82b9b604161f24a3897e74cf0a91ea46014) | 10953029 | 1 |
| `createSecret` (live-2) | [`0x1d6f399c…`](https://explore.qore.network/tx/0x1d6f399c9ea61cc3387af2ffe1162561fe4033769a90f6af6e85af062fa6ba13) | 10953016 | 1 |
| `request` #7 (expiryBlock 10953140) | [`0xbb7d000d…`](https://explore.qore.network/tx/0xbb7d000db6ec1e5dd019b133b924cb7c69df23461347451cb54fbe6b81d9f70b) | 10953032 | 1 |
| `approve` #7 alice | [`0x1c811776…`](https://explore.qore.network/tx/0x1c8117763d63a5f37fc4bd2c7a9163e1e3ea1dbdb894b9214b2745d86c7e28cd) | 10953037 | 1 |
| `approve` #7 bob (quorum → DELAY, releaseBlock 10953050) | [`0x7c0a92c9…`](https://explore.qore.network/tx/0x7c0a92c9d1de0605ca51645c24ae23f7cbddecb7d9c4cdd6e15c4f060131f301) | 10953040 | 1 |
| `resealCommit` #7 alice | [`0x347c2da2…`](https://explore.qore.network/tx/0x347c2da2c649345809df3396289b23c0b71377b2bd23ef7d498b06a745ceb721) | 10953043 | 1 |
| `resealCommit` #7 bob | [`0xad29dc0c…`](https://explore.qore.network/tx/0xad29dc0cbcff2594d9d2abffd953f72ac37708810ed054255fdb40b68325ecd6) | 10953045 | 1 |
| `release` #7 (after delay) | [`0x31b9c069…`](https://explore.qore.network/tx/0x31b9c069092a20dc4472d9948699f3bb001082ebbfdaca72b95cffa513ee2b95) | 10953057 | 1 |
| `request` #8 (expiryBlock 10953170) | [`0xa7c3c6be…`](https://explore.qore.network/tx/0xa7c3c6be775f5669b8c2fb40e50261c18f19f1426919fca49c7bbced99264de4) | 10953062 | 1 |
| `approve` #8 alice | [`0xe89ffa5a…`](https://explore.qore.network/tx/0xe89ffa5aa658bf8146edd00835168f4c485698493081b334aeca14ba2b7d5a76) | 10953065 | 1 |
| `approve` #8 bob (quorum → DELAY, releaseBlock 10953078) | [`0x2560f835…`](https://explore.qore.network/tx/0x2560f835078751d20049ea9f35d945bff6665796b7bd0f6981ab6a3637df38a2) | 10953068 | 1 |
| `veto` #8 carol (in DELAY) | [`0x2a3ca8ad…`](https://explore.qore.network/tx/0x2a3ca8ada21377fdb5e86c698bc5ae5fd35bc8cc13ddd0609f1c44a29eb03078) | 10953071 | 1 |
| `request` #9 (secret usable after veto) | [`0x42e5a7e8…`](https://explore.qore.network/tx/0x42e5a7e88fcab7db5890585591c20ed422c7c3a7c7a509ceca6d259c511a62d2) | 10953077 | 1 |
| `approve` #9 alice | [`0xb6b71a2e…`](https://explore.qore.network/tx/0xb6b71a2e71731b0cd439043760982a98311c914a225b1fe533ab505735977883) | 10953080 | 1 |
| `approve` #9 bob (quorum → DELAY, releaseBlock 10953093) | [`0x22a8856d…`](https://explore.qore.network/tx/0x22a8856dc71c6c05ce633feee9e1674c9ae2ccfb13b6ce16bc8141f3d83ca046) | 10953083 | 1 |

Final on-chain state after the run (re-read live in this pass): request 7 **RELEASED**
(approvals 2, reseals 2); the requester reconstructed the DEK from the 2 re-sealed shares
and decrypted the payload — `DUMMY-SANDBOX-CREDENTIAL lockstep-demo (DUMMY — not a real
credential, testnet only)`. Request 8 **VETOED**; `release(8)` reverts `WrongState`
(expected DELAY, actual VETOED). Request 9 in DELAY after the veto — the secret stays
usable. No secret, seed, or private key is recorded in this repo.

### Full release #15 — first full path on the fixed +600-block expiry (30 Nov 2026)

Request #15 is the first full release on the fixed +600-block expiry. The old
+100-block expiry ran out mid-ceremony on #13/#14; the fix
(`web/src/components/VaultActions.tsx`, expiry `+100` → `+600` blocks, ~14 min,
commit `d0cd668`; UI-only, no redeploy; verified live by bundle hash
`index-DWJL4ttP.js` + `AppPage-BoktroMV.js`) gave #15 a 610-block span — open →
2 approvals → 2 re-seals → release end to end from the live site (VM Chrome,
QoreX member wallets). Full log: `first-place/round2-qa/logs2/ls-cycle5d.json`.

| Step | Tx hash | Block | Receipt |
|---|---|---|---|
| `request` #15 (expiryBlock 11004166) | [`0x05fd0f40…`](https://explore.qore.network/tx/0x05fd0f40a2cdb35d762a09baea1e2e392372897056cede209221ddfd813fb19d) | 11003566 | 1 |
| `approve` #15 m1 (bob) | [`0xf41a0967…`](https://explore.qore.network/tx/0xf41a09677264a22292109181b3526452c25dc1ce9eb0dd91c89e8fdf5580313e) | 11003581 | 1 |
| `approve` #15 m2 (carol, quorum → DELAY, releaseBlock 11003612) | [`0x980c822d…`](https://explore.qore.network/tx/0x980c822d7aa75e020cab56d74d49c2edbfbacf2ee959bcd6e3735d2852a9a8a6) | 11003602 | 1 |
| `resealCommit` #15 m2 | [`0x4533e6d7…`](https://explore.qore.network/tx/0x4533e6d74282dcfcb0a842b719fd8ff2d92db257b053aeffd3d4695ce25d3fbd) | 11003622 | 1 |
| `resealCommit` #15 m1 | [`0xbae57554…`](https://explore.qore.network/tx/0xbae57554ef91f33ba3fb1465f71235039f16ff22e4b524994e34ebd600d0cf20) | 11003645 | 1 |
| `release` #15 (after delay + 2 reseals) | [`0x2476d2d8…`](https://explore.qore.network/tx/0x2476d2d8f7b2f2b3b012dd2caaf4aadc16cd3815a62e78975d0f944048bcdda5) | 11003660 | 1 |

Final on-chain state (re-read live): request 15 **RELEASED** (approvals 2,
reseals 2, releaseBlock 11003612, expiryBlock 11004166).

### Pattern C re-run (30 Nov 2026) — funding fixed, full end to end green

**The redesign report had blocked pattern-c on funding** (`spendable balance 34290uqor
< 40000uqor` fee).

- **Funder:** `secrets.accounts.member1` (local variable `m0` in `pattern-c-live.mjs`) — the 34,290 uqor was member1's balance, not member0's (live member0 held 0.862678).
- **Top-up:** member1 to 1.48179 QOR (txs `8FA33354…` + `DCD28C11…`, then `F0A754C3…` + `6E311612…` after a gas spike to 255 gwei stalled the first re-run's deploy).
- **Result** (`probes/npm/pattern-c-rerun-2026-11-30.json`): fresh identity `qor10lkag9p2ne6pt2nwlewvqfklert4qls42dp8xx` / `0x7FEDD414…` funded 1,000,000 uqor, ML-DSA-87 key registered with PoP, throwaway vault `0x5629bcc69645a4652f8863243b56e3781a0898f6` deployed (tx `0xea526f90f2405c0367ad58e9b6893a4a75dd1b2a3e2286c845eb2ce2899278e5`, block 11003969), secret + request #0 created (txs `0x1bf7a845…` block 11003973, `0x01c437fd…` block 11003974), and the browser half approved request #0 from the live page with the imported key file (tx `0x60e638f02130a8e67ae84ffa03b34c3b6d5be0165ab24e02d685a988a98c2ae9`, block 11004094, receipt 1; `approvalCount == 1` re-read live).

## Proof — tests (re-run 2 Dec 2026)

| Suite | Result | Command |
|---|---|---|
| Foundry contract tests | **37/37 pass** (real ML-DSA-87 signatures via fixtures; mock precompile accepts only triples recorded from a real signature) | `cd contracts && forge test` |
| CLI tests | **51/51 pass** (6 files, 51.68 s; chain-abi 13/13, signatures 12/12, Shamir 6/6, QoreSeal 9/9, CLI end-to-end 8/8, Diana live read-only 3/3) | `cd cli && npm test` |
| Web tests | **82/82 pass** (7 files) | `cd web && npm test` |
| Web build | **Pass** — `tsc -b && vite build`, built in 34.60 s, 2 Dec 2026 | `cd web && npm run build` |

Earlier figures you may see elsewhere in the repo are stale, not wrong at the time:
`probes/PROBES.md` says Foundry 26/26 (that was the suite before the B4 card tests were
added); the previous README said web 56/56, then 65/65 (the wallet suite has grown, and
the dashboard tab work added `AppTabs` + `flow` tests). The table
above is the current count, executed in this pass.

## Proof — QCAI Stage 1 audit

- **Score: 85/100, MEDIUM** (0 Critical, 1 High, 2 Medium, 1 Low, 1 Info).
- **Report:** <https://dashboard.qorechain.io/audits/QCAIA-1795977205123-51B2FD27>
  (public; created `2026-11-29T18:33:25Z`; setting "Ethereum (EVM/Solidity)"; cost 150 QOR
  testnet; "Quantum Safe: Not scored" — expected on the EVM/Solidity setting).
- **Files:** `docs/audit/stage-1-2026-11-29.pdf` + `docs/audit/stage-1-2026-11-29.json`
  (raw QCAI API response — the score and finding counts in this README are pinned
  against that file by `scripts/verify-readme.mjs`).
- **Verification note (honest):** the report page is a JS app — a plain text fetch of it
  from this machine returns only the loading shell, so the score was verified against
  the saved raw API response and the signed-in dashboard session that ran the audit,
  not by scraping the rendered page. Open the link above to see the live report.
- **Verdict after first-hand code review: 0 genuine findings.** Full write-up:
  [`docs/AUDIT.md`](docs/AUDIT.md).

## Proof — QCAI Stage 2 audit — 82/100 MEDIUM

**Stage 2 (29 Nov 2026): 82/100, MEDIUM** (0 Critical, 1 High, 2 Medium, 1 Low, 1 Info), down from 85 in Stage 1 on the **same unchanged source** — the auditor is LLM-based, so scores move between runs; the findings are the same themes, reworded (the front-running finding is gone; a new HIGH on secret-creation access control and a MEDIUM on veto misuse appear). **0 real findings** — `createSecret` access is by design, the bitmap "overflow" is a false positive, veto misuse is by design/documented, the loop is bounded, ERC is not applicable; no code change, no redeploy. Full per-finding verdicts: [`docs/AUDIT.md`](docs/AUDIT.md). Report: <https://dashboard.qorechain.io/audits/QCAIA-1795980237706-F89F8DFB> (profile short ID #8DFB); authentic dashboard-exported PDF: `docs/audit/stage-2-2026-11-29.pdf`. Cost: 150 QOR (testnet).

| ID | Severity | Finding | Verdict + evidence (code re-read in this pass) |
|----|----------|---------|-----------------------------------------------|
| ETH-001 | HIGH | "Missing Access Control on Critical Functions" — `release()` callable by anyone | **BY DESIGN.** `release()` moves no funds and reveals no secret — it only flips the request to `RELEASED` after the delay has passed and k re-sealed shares are committed (`:434-442`). The secret is released off chain; the contract never sees a share. Calling it early just reverts. |
| ETH-002 | MEDIUM | "Potential Overflow in Bitmap Operations" — `approvalBitmap` / `resealBitmap` not explicitly checked against the 16-member limit | **FALSE POSITIVE.** `createSecret` enforces `members.length > MAX_MEMBERS (16)` → `revert InvalidMembers()` (`:326`), and `approve` / `veto` / `resealCommit` check `memberIdx >= s.members.length`. With `memberIdx < 16`, `1 << memberIdx` can never overflow a `uint256`. |
| ETH-003 | MEDIUM | "Front-Running Vulnerability in Approval Process" — one approval might "overwrite" another's | **FACTUALLY WRONG.** Approvals are per-member bits; `approve()` reverts on a duplicate (`AlreadyApproved`), and bitmap OR is commutative — one approval can never overwrite another's. |
| ETH-004 | LOW | "Unbounded Loop in Member Validation" — O(n²) duplicate check in `createSecret` | **FALSE POSITIVE (bounded).** The duplicate-detection loop (`:331-336`) is capped by `MAX_MEMBERS = 16` → at most 120 comparisons, a one-time cost paid by the secret creator. |
| ETH-005 | INFO | "No ERC Compliance Required" | **NOT APPLICABLE.** A vault, not a token; the auditor's recommendation is "None required." No change. |

(QCAI finding locations, e.g. `LockstepVault.sol:371` for ETH-001, are line numbers of
the audited submission, not of the current file — the code they describe is the same.)

## Proof — QoreSeal measurements (RECORDED, offline)

From `probes/PROBES.md` (P0.5/P0.6, 29 Nov 2026, `@qorechain/qoreseal` 0.1.0, offline
with local keys — **not** re-measured in this pass; the 3-recipient round-trip itself is
covered by the CLI seal tests, 9/9, re-run above):

| Recipients | Envelope (32-byte DEK) | Result |
|---|---|---|
| 3 | 5,080 bytes | 3/3 recipients opened it, exact DEK recovered |
| 5 | 8,408 bytes | measured |
| 16 | 26,712 bytes | measured |
| 64 | 106,584 bytes | measured |
| 1,024 | 1,704,024 bytes in 8.9 s | first and last recipients opened it |

Envelopes are not stored on chain — only their hashes — so envelope size is an off-chain
storage consideration, not a chain limit.

## Proof — KEM keys registered on chain (LIVE, 30 Nov 2026)

**Track condition "registered recipient keys": all three members' ML-KEM-1024 public keys are registered** in the KEM registry (`GET /qorechain/pqc/v1/kem/{address}` → `found: true`, `algorithm_id: 2`, `algorithm_name: "mlkem1024"`), so anyone can encrypt to a member.

- **How:** QoreX has no KEM screen, so the registrations were broadcast with the SDK local signer, signed by each member's own key; the deployer/env seed was never touched.
- **Full evidence** (tx hashes, pubkey fingerprints, balances, the two live bugs fixed on the way) in `docs/EVIDENCE.md`.

| Member | Tx hash | Height |
|---|---|---|
| member2 `qor1xcex7…` | [`0334C4D3C7…`](https://explore.qore.network/tx/0x0334C4D3C7CFBC38AA194A9C3E122D51B38D3CF68B54BB55F004FF22E61B9764) | 11009522 |
| member0 `qor1xwuh0…` | [`3576D2085E…`](https://explore.qore.network/tx/0x3576D2085E05998CA3CED26DC958E71FB316DE410B1F7BA0E569F492C5633909) | 11009557 |
| member1 `qor1mwg7f…` | [`3CB5CBFB44…`](https://explore.qore.network/tx/0x3CB5CBFB44BE5D07F301D8F1764D7D8C3BCC020A99F4C214C5ED851FAABD36D8) | 11009564 |

Each tx: `MsgRegisterKEMKey`, code 0, fee 40,000 uqor, paid by the member itself.
Total spend 120,000 uqor (0.12 QOR); no deployer top-up needed.

## Honesty table

| Claim | Status |
|---|---|
| Contract deployed on Diana | **LIVE** — see "Proof — deployment" above (9,179 bytes, byte-identical) |
| Live approve / veto / release txs | **LIVE** — 42 receipts re-checked in this pass (23 live-test + 17 CLI live-2 + 2 deploys); tables above |
| Request 7 released, dummy payload decrypted | **LIVE** — release tx `0x31b9c069…`, block 10953057; payload is the DUMMY sandbox credential |
| Tests | **LIVE (re-run)** — forge 37/37, CLI 51/51, web 82/82; see table above |
| QCAI Stage 1 85/100 | **LIVE report + pinned raw JSON** — see "Proof — QCAI"; finding verdicts are first-hand code review, not the auditor's word |
| QoreSeal envelope sizes | **RECORDED** — offline probe measurements, not re-run this pass |
| Member KEM keys registered on chain | **LIVE** — all 3 members `found: true` in the KEM registry (ML-KEM-1024), txs `0334C4D3…` / `3576D208…` / `3CB5CBFB…`, 30 Nov 2026; see "Proof — KEM keys" above and `docs/EVIDENCE.md` |
| Frontend numbers | Every figure on the site is tagged **LIVE / RECORDED / ILLUSTRATION** in the UI; when the chain is unreachable it falls back to a labelled recorded snapshot (`web/src/data/snapshot.json`, captured 29 Nov 2026 21:27 EET, block 10986201) |
| Harsh QA, 29 Nov 2026 (VM) | **14/14 FIXED, LIVE** — all 14 Lockstep defects fixed in the round and live on Vercel (fix commits `646c7f3`, `a16735b`, `9d77f1e`, plus the control-surface/audit-trail work in `d7092a6` / `0df0469`). Suites re-run 29 Nov 2026: forge 37/37, web 65/65 (report: `~/workspace/qorechain-friend/harsh-qa-vm-2026-11-29.md`, outside this repo) |
| QCAI Stage 2 | **82/100 MEDIUM — DONE** — [report](https://dashboard.qorechain.io/audits/QCAIA-1795980237706-F89F8DFB) (profile short ID #8DFB); 0 real findings; authentic dashboard PDF in `docs/audit/stage-2-2026-11-29.pdf`, verdicts in `docs/AUDIT.md` |

## Threat model

| Attacker / failure | What happens | Why it holds |
|---|---|---|
| One member compromised | Cannot release alone — needs k distinct ML-DSA-87 signatures, each verified against the member's own registered key | `approve()` resolves the member from storage and the key from `pqcKeyStatus`; a signature only counts for its own member (`:374-390`, `:505-525`) |
| Forged / wrong-key signature | Reverts | Key comes from the chain, lengths (2,592 / 4,627), `algorithmId == 1`, and PoP are enforced before `pqcVerify` (`:505-525`) |
| Duplicate approval / double re-seal | Reverts (`AlreadyApproved` / `AlreadyResealed`); bitmap OR is commutative, so concurrent approvals cannot overwrite each other | `:374-390`, `:416-432` |
| Release before delay / with k-1 reseals / after veto / after expiry | Reverts (`TooEarly` / `NotEnoughReseals` / `WrongState` / `RequestExpired`) — all four were executed live as attack txs and reverted (status 0, table above) | `:434-442` |
| Reseal poisoning (attacker commits a bad envelope hash for someone else's slot) | Impossible — each `resealCommit` is signed by the resealing member over `(requestId, memberIdx, envelopeHash)`, first-write-wins; only approvers may re-seal | `:416-432` |
| Relayer censors a `registerCard` | Can delay, never forge — the signature must be the member's own | `registerCard` verifies the member's ML-DSA-87 signature + PoP |
| Reentrancy | No external calls except `staticcall` to the two PQC precompiles; state is updated before any call (checks-effects-interactions) | `approve` / `release` update bitmaps/status before emitting events; the vault holds no funds |
| Chain reorg / stale reads | Delay and expiry use `block.number`; a reorg can only move a request between adjacent blocks, never past expiry undetected — every action re-checks `block.number <= expiryBlock` | `_liveRequest` |

## Screenshots

Captured 2 Dec 2026 ~07:20 EET from the **live site**
(`https://lockstep-app.vercel.app`, bundle `index-D1dHA5pi.js` — the round-5 +
walkthrough-fix build) — no wallet connected, nothing signed,
nothing sent. Each tile is one real 1440×900 viewport, tightly cropped, no
full-page shots. The Diana block height reads LIVE from evm-testnet on every
shot (11,128,763–11,128,787 across the tiles, advancing between shots), and
the vault counts are live chain state at capture: 16 requests — 5 pending,
4 in delay, 3 released, 4 vetoed — quorum 2 of 3, delay 10 blocks. The
landing's vault facts are a recorded snapshot from 29 Nov 2026 (labelled on
the page); only the block height updates live there. The `/app` tiles show
the redesigned dashboard (sidebar shell, live vault summary) as it is live
now. The Proof tile shows the live registry (vault address, deploy tx +
block, 9,179 bytes byte-identical to source). Re-capture: `node
web/shot-tiles.mjs` (Chrome-for-Testing over CDP :9226, sidebar-nav clicks,
with live gates that fail the run if a read falls back to the snapshot).
Previous tiles are kept in `docs/screenshots/backup-2026-12-01/`, never deleted.

| | |
|---|---|
| ![Landing hero](docs/screenshots/tile-hero.webp)<br>**Vault live: 2-of-3 quorum dial, Diana block read live — no one person can open it.** | ![Dashboard overview](docs/screenshots/tile-overview.webp)<br>**Overview: 16 requests on chain, 3 released, 4 vetoed, 4 in delay — live block in the header.** |
| ![Vault status](docs/screenshots/tile-vault.webp)<br>**Vault: live state, 16 requests, quorum 2 of 3, delay 10 blocks — no wallet connected, QoreX + MetaMask detected.** | ![Actions](docs/screenshots/tile-actions.webp)<br>**Actions: create · request · release — every action a real transaction from your wallet.** |
| ![Proof](docs/screenshots/tile-proof.webp)<br>**Proof: live registry — vault 0x51aa…2ee4, deploy tx + block 10,952,769, 9,179 bytes byte-identical to source.** | |

No wallet was connected for these captures, so member-specific panels show
their disconnected state (the Vault tile shows the "Connect wallet" panel;
QoreX and MetaMask were detected in the browser but never connected).

## Run it

```bash
# Frontend
cd web && npm install && npm run dev   # http://127.0.0.1:5180

# CLI tests
cd cli && npm install && npm test

# Contract tests (needs Foundry)
cd contracts && forge test

# Re-verify every claim in this README against the live chain
node scripts/verify-readme.mjs
```

## Deploy the contract

**Deployed 29 Nov 2026 (redeployed — see `probes/PROBES.md`, "Deployment — LIVE"):**
`LockstepVault` at `0x51aa71dea80f6cc75209a4926f8ec8dd029a2ee4`, deploy tx
`0xd51f6cee60865e288a65258c99d6da8d8d5f5abeab263dd7a5c75f3e39addcbf`.
The deploy route is `probes/npm/open-deployer-window.mjs` then
`probes/npm/deploy.mjs`, using the funded seed-derived owner account
(the seed is read transiently from `~/workspace/user/files/env.txt`
into memory only); a fresh unscoped EVM window must be opened first
(see `probes/PROBES.md`). The throwaway "deployer" in
`probes/npm/accounts.json` was never funded and must NOT be used as the
deployer — `deploy.mjs` refuses to deploy from any other account
(same-deployer guard).

Fund the four addresses in `probes/npm/accounts.json` from the testnet faucet (100 QOR each), then in order:

```bash
cd probes/npm
node register-and-window.mjs   # register PQ keys + open EVM windows
node deploy.mjs                # deploy LockstepVault, prints address + tx hash
node open-member-windows.mjs
node live-test.mjs             # live approve / veto / release on Diana
```

**After any redeploy:** update the vault address, deploy tx, block, code size, keccak,
and the request-count baseline in this README **in the same commit**, then run
`node scripts/verify-readme.mjs` until it passes. A redeploy without a README update
is an incomplete deploy.

## Licence

MIT. See `LICENSE`.
