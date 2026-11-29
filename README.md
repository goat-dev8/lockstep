# Lockstep

**Company secrets that open only when k of n people agree — sealed so even Q-Day can't read them.**

Lockstep is an entry for the QoreChain Developer Fest "Build Before Q-Day" (Encrypted Apps track). Testnet only: `qorechain-diana`, EVM chain id 9800. No mainnet claims anywhere in this repo.

## The pain, in one sentence

"Our only admin left, and nobody has the server passwords."

## How it works

1. **Setup (owner, once):** a random 256-bit data key encrypts the secret (AES-256-GCM), is split into n Shamir shares (threshold k), and each share is sealed to one member's ML-KEM-1024 key with QoreSeal. Only hashes and envelopes go on chain.
2. **Request:** anyone opens a request on chain with a reason hash.
3. **Approve:** each member signs with their ML-DSA-87 key. The contract checks proof-of-possession (`pqcKeyStatus`, 4-tuple) and `pqcVerify(pk, sig, msg)` itself. After k distinct approvals the request enters a delay.
4. **Delay + veto:** during the delay (blocks, not wall-clock) any member can veto with a signed veto. A veto kills that request only — the secret stays usable for a new request.
5. **Release:** after the delay, approving members re-seal their shares to the requester's KEM key (each reseal is itself ML-DSA-signed and verified by the requester before use). The requester reconstructs the key and decrypts. Every approval, veto, reseal and release is a permanent on-chain event.

Accepted risks, stated up front: k colluding members can release; one member can veto a single attempt; a compromised single member cannot release alone. The demo secret is a **dummy sandbox credential, not a real one** — no real production credential ever goes on a public chain.

## What's in this repo

| Path | What |
|---|---|
| `contracts/` | `LockstepVault.sol` (Solidity 0.8.24) + Foundry tests (26/26, real ML-DSA-87 signatures via fixtures) |
| `cli/` | Owner / member / requester CLI (TypeScript) — Shamir (`secrets.js-grempe` 2.0.0), QoreSeal, ML-DSA-87; tests 31/31 |
| `web/` | Landing + read-only dashboard (Vite + React 18 + TS + Tailwind, Lenis, framer-motion) |
| `probes/` | Phase-0 probes, decisions and the live-deployment runbook (`PROBES.md`) |

## Honesty table

| Claim | Status |
|---|---|
| Contract deployed on Diana | **Yes — LIVE 29 Nov 2026:** `LockstepVault` at `0x207b05a55f740b238c649a9aa799b792536d046a`, deploy tx `0xa901ee67c050e6db3e7429ebc0f63cd3ec954671a8712e6bbdbc2b3c7f358165`, block 10946013, `eth_getCode` 7,950 bytes (source pinned to HEAD `ad9143c`; see `probes/PROBES.md` "Deployment — LIVE"). Deployed from the funded seed-derived owner account, not the faucet-blocked throwaways. |
| Live tx hashes (approve / veto / release) | **None yet** — the vault is deployed but no `createSecret` / approve / veto / release tx exists on it. `live-test.mjs` still needs funded member accounts. No hash in this repo is invented. |
| Foundry tests | **26/26 pass** (`forge test`, 29 Nov 2026, incl. 6 attack tests from commit `2807a81`) with real ML-DSA-87 signatures; the mock precompile accepts only triples recorded from a real signature. |
| CLI tests | **31/31 pass** (`npm test` in `cli/`): Shamir 6/6, QoreSeal 9/9, signatures 7/7, CLI end-to-end 6/6, Diana live read-only 3/3. |
| QoreSeal 3-recipient seal | **Pass (offline):** 3/3 members opened the DEK; envelope 5,080 bytes. Recipient limits measured: 5→8,408 B, 16→26,712 B, 64→106,584 B, 1,024→1,704,024 B in 8.9 s. |
| Native PQ multisig (Option B) | **Dropped, with evidence:** `GET /cosmos/circuit/v1/disable_list` on Diana returns `MsgStoreCode` in the disable list, so uploading a CosmWasm contract needs governance. This project is 100% Option A (EVM contract k-of-n). |
| Frontend numbers | Every figure is tagged LIVE / RECORDED / ILLUSTRATION in the UI; when the chain is unreachable it falls back to a labelled recorded snapshot. |

## Run it

```bash
# Frontend
cd web && npm install && npm run dev   # http://127.0.0.1:5180

# CLI tests
cd cli && npm install && npm test

# Contract tests (needs Foundry)
cd contracts && forge test
```

## Deploy the contract

**Deployed 29 Nov 2026** — see `probes/PROBES.md` ("Deployment — LIVE"):
`LockstepVault` at `0x207b05a55f740b238c649a9aa799b792536d046a`, deploy tx
`0xa901ee67c050e6db3e7429ebc0f63cd3ec954671a8712e6bbdbc2b3c7f358165`.
The throwaway-deployer path below is still the documented route for a
re-deploy; the live deploy used the funded seed-derived owner account
instead (faucet-blocked throwaways), and a fresh EVM window had to be
opened first (see `probes/PROBES.md`).

Fund the four addresses in `probes/npm/accounts.json` from the testnet faucet (100 QOR each), then in order:

```bash
cd probes/npm
node register-and-window.mjs   # register PQ keys + open EVM windows
node deploy.mjs                # deploy LockstepVault, prints address + tx hash
node open-member-windows.mjs
node live-test.mjs             # live approve / veto / release on Diana
```

## Licence

MIT. See `LICENSE` (to be added with the submission checklist).
