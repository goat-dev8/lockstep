# LockstepVault — contracts

`LockstepVault.sol` — break-glass vault: a secret opens only when k of n
members approve on chain with real ML-DSA-87 signatures, after a delay
window in which any member can veto. Testnet only (qorechain-diana, EVM
chain id 9800). No mainnet claim. The demo secret is a sandbox credential
created for this purpose, never a real production credential.

## Design (decisions recorded in `../probes/PROBES.md`)

- `createSecret(secretId, members[], k, delayBlocks, shareCommits[], ciphertextHash)`
  stores the member list; `approve(memberIdx)` resolves the member's key from
  `pqcKeyStatus` on chain — the caller never supplies a public key.
- `request(secretId, requester, reasonHash, expiryBlock)`; the expiry must
  cover the delay (`block.number + delayBlocks < expiryBlock <=
  block.number + 17280`).
- `approve / veto / resealCommit` verify ML-DSA-87 signatures through the
  PQC precompiles (`0x...0a01` verify, `0x...0a02` key status, lowercase
  literals). Enforced: `pk.length == 2592`, `sig.length == 4627`,
  `algorithmId == 1`, `possessionProven == true`. Precompile return data is
  length-checked; an inactive precompile reverts instead of silently passing.
- Signature messages are fixed byte-for-byte (see `PROBES.md` D-5) and the
  vault exposes `approveMessage / vetoMessage / resealMessage` view
  functions — the CLI signs exactly what the contract verifies.
- `resealCommit` is ML-DSA-signed by the resealing member, first-write-wins,
  approvers only.
- A veto ends **the request only**; the secret stays usable for a new request.
  A veto is unilateral by design (emergency brake on one attempt) and is not
  withdrawable.
- `release()` requires `DELAY` + `block.number >= releaseBlock` +
  `resealCount >= k`. Delay/expiry use `block.number` only; `BLOCKHASH` is
  never used (it returns 0 on Diana).

## Tests

Foundry 1.10.1. The native precompiles do not run under Foundry, so tests
etch `test/MockPQC.sol` at the precompile addresses. Honesty note: the mock
does NOT verify ML-DSA-87 — `pqcVerify` returns true only for `(pk, sig, msg)`
triples the test registered after producing `sig` with a REAL ML-DSA-87
signature (node + the qorechain pqc package 0.2.3, via `vm.ffi`). The live
Diana tests (`../probes/npm/live-test.mjs`) are the real verification.

```sh
forge test --match-contract LockstepVaultTest   # 37/37 (29 Nov 2026; 26/26 before B4, +11 B4 card/prefixed-message tests in commit 93c9c7b)
```

Attack tests covered: non-member approval, wrong-key signature, duplicate
approval, release with k-1, veto after release, veto in PENDING, expired
request, PoP-less key, unregistered key, reseal by non-approver, forged
reseal, double reseal, approval after DELAY, bad signature length,
empty precompile return, plus createSecret/request validation.

## Deploy (Diana)

```sh
cd ../probes/npm
node setup-accounts.mjs        # generates 4 throwaway test accounts
# fund each qor1 address at https://dashboard.qorechain.io/faucet (sign-in required)
node register-and-window.mjs   # PoP-proven ML-DSA-87 keys + deployer EVM window
node deploy.mjs                 # deploys, verifies eth_getCode, writes deployment.json
node open-member-windows.mjs   # member windows scoped to the vault
node live-test.mjs             # full live attack list, writes live-test-results.json
```

No deployment exists yet: the four test accounts are unfunded (funding needs
a dashboard sign-in). See `../probes/PROBES.md` for the funding gate and the
exact addresses to fund.
