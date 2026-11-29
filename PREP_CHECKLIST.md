# Lockstep — submission prep checklist (needs the user)

Deadline: **2 Dec 2026 23:59 UTC**. Testnet only. This file is the
ready-to-run list for the gaps that need a user decision or user
participation. Nothing here is done yet — each item says exactly what is
missing, what to do, and what evidence to collect.

## Status of what is already done (29 Nov 2026)

- [x] `LockstepVault` deployed on Diana (redeployed 29 Nov 2026):
  `0x51aa71dea80f6cc75209a4926f8ec8dd029a2ee4`, deploy tx
  `0xd51f6cee60865e288a65258c99d6da8d8d5f5abeab263dd7a5c75f3e39addcbf`,
  block 10952769, `eth_getCode` 9,179 bytes, byte-for-byte match with
  the current source (HEAD `93c9c7b`; `probes/PROBES.md` "Deployment
  — LIVE", `probes/npm/deployment.json`). Previous vault `0x207b05a5…`
  (block 10946013, 7,950 bytes) is superseded.
- [x] Tests: Foundry 26/26 (20/20 at probe time + 6 attack tests from commit `2807a81`), CLI 31/31 (per README honesty table).
- [x] QoreSeal 3-recipient seal proven offline (3/3 opened); recipient
  limits measured to 1,024.
- [x] Option B (native multisig + CosmWasm) dropped with evidence
  (circuit breaker disables `MsgStoreCode`).
- [x] Live vault run (createSecret + approve + veto + release) — DONE 29 Nov 2026, see §1.
- [ ] Outside team run — see §2.
- [ ] Video — see §3.
- [ ] Project page — see §4.

## 1. Live vault run on the deployed contract — DONE 29 Nov 2026

**What was done:** a real `createSecret` → request → k approvals →
delay → reseals → release cycle (and a separate veto run) on the
redeployed vault `0x51aa71dea80f6cc75209a4926f8ec8dd029a2ee4`, with tx
hashes — `live-test.mjs` 29/29 steps (requests 3–6) and the CLI live-2
run (requests 7–9: request 7 RELEASED with the DUMMY payload decrypted,
request 8 VETOED, request 9 opened after the veto). Full tables in
`probes/PROBES.md` and `docs/CLI_E2E_LIVE.md`.

**How it was run (repeatable — scripts in `probes/npm/`):**

1. Fund the four addresses in `probes/npm/accounts.json` from the testnet
   faucet (100 QOR each) — OR fund equivalent member accounts and update
   the scripts. The faucet needs a dashboard sign-in (browser); there is
   no public faucet endpoint.
2. `node open-deployer-window.mjs` — open the deployer's unscoped EVM
   window (needed for a deploy; `register-and-window.mjs` also registers
   the members' PoP-proven ML-DSA-87 keys on first setup). Then
   `node deploy.mjs` for a redeploy.
3. `node open-member-windows.mjs` — open each member's EVM window scoped
   to the vault.
4. `node live-test.mjs` — live approve / veto / release on Diana.
5. Record per step: `createSecret` tx, approve txs (× k), veto tx
   (separate request), reseal-commit txs, release tx, and the
   `Released` / veto events with block heights. Add them to
   `probes/PROBES.md` and the README honesty table.

**Demo secret:** a dummy sandbox credential created for this purpose —
never a real production credential, never a real recovery code on a
public chain.

**Who funds:** the user (faucet needs a dashboard sign-in) or anyone
with funded testnet accounts who can fund the four member addresses.

## 2. Outside team run (one real team) — NOT STARTED

**What is needed:** one outside team (a real team with a real bus-factor
story) runs the setup with their own three test members, then one
emergency open with k approvals on camera, and a second run with one
veto. Record the release tx, the reseal hashes, and the veto tx.

**Exact steps per outside team:**

1. Each of their three members generates their own ML-DSA-87 key
   (PoP-proven) and registers their own KEM key — via CLI or QoreX,
   on their own device. A web page must never replace/register a
   member's encryption key.
2. Team runs the owner setup (CLI): generate DEK, encrypt the test
   payload, Shamir split, QoreSeal per member, commit tx on chain.
3. Emergency open on camera: request → k approvals → delay → reseals →
   release. Record release tx + reseal hashes.
4. Second run with one veto in the delay window. Record the veto tx.
5. Label as testnet, outside team, real. No real production credential.

**Rules:** do not ask anyone for a mnemonic or a key. Members sign on
their own devices.

**Who finds them:** the user (fest Discord / a team whose admin is a
single person). No outside team is recruited yet.

## 3. Video (≤ 3 minutes) — NOT STARTED

**30-second beat (must show a state change on chain) — script:**

- 0–5 s: a 2-of-3 company (three test members, each with a PoP-proven
  key) and a sealed test secret. Card shows "locked, 0 approvals".
- 5–15 s: member 1 approves (a real ML-DSA-87 signature, submitted on
  chain). Show "1 of 2".
- 15–22 s: member 2 approves. Status flips to "approved, release at
  block N". Show the countdown in blocks.
- 22–30 s: a veto test (member 3 vetoes in the delay window) OR release
  after the delay. Show the chain event and the requester's re-sealed
  shares reconstructing the test secret.

**Rest of the video (to 3:00 max):** the threat model with the accepted
risks (k colluding members can release; one member can veto one
attempt), that this is Option A (EVM k-of-n) and Option B (native
multisig) was dropped because CosmWasm upload needs governance, and the
audit trail. Demo delay is 10 blocks; the release is shown from the
recorded run (or after the 10 blocks pass) — no release is filmed before
it happens.

**What is ready for filming:** the vault is deployed; Foundry + CLI
tests pass; the seal flow is proven offline. What is NOT ready: no live
vault tx exists yet (§1), no outside team run (§2), no footage.

**Who films:** the user (or a teammate with a screen recorder).

## 4. Project page (build.qorechain.io) — NOT STARTED

**What is needed:** fill/verify the project page and link the evidence.

- Project page URL: **unconfirmed** — no Lockstep page surfaced in
  search on 29 Nov 2026. The user must confirm the actual project-page
  URL and fix this line when filling the page.
- Repo: `https://github.com/goat-dev8/lockstep` (public, MIT).
- Testnet addresses to list on the page (then press **Check again**):
  deployer `0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48`
  (`qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz`), vault
  `0x51aa71dea80f6cc75209a4926f8ec8dd029a2ee4`, plus the member
  addresses (live run §1 is done — see `probes/PROBES.md`). A tx from an address that is
  not listed does not count.
- "How it's made" field: link `probes/PROBES.md` (deployment + probes),
  README honesty table, and the live-run txs once they exist.
- README: update the honesty table with the live-run txs once §1 is done.
- Video: upload the ≤3-minute video and link it on the page + in the
  README.

**Who does it:** the user (the project page needs the user's fest
account / sign-in; a subagent cannot operate it).
