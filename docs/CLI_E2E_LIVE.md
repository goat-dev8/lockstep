# Lockstep CLI — live end-to-end on Diana (29 Nov 2026)

## Redeploy run — secret `live-2` on the redeployed vault (29 Nov 2026, ~08:00 EET)

The vault was redeployed from the current source (commit `93c9c7b`,
9,179 runtime bytes, byte-for-byte verified) and the full CLI cycle was
repeated on the new address. No secret, seed or private key is recorded
in this file; the CLI state dir and member import files were deleted
after the run (same policy as the first run).

Vault: [`0x51aa71dea80f6cc75209a4926f8ec8dd029a2ee4`](https://explore.qore.network/address/0x51aa71dea80f6cc75209a4926f8ec8dd029a2ee4?network=testnet)
(deploy tx `0xd51f6cee60865e288a65258c99d6da8d8d5f5abeab263dd7a5c75f3e39addcbf`,
block 10952769, deployer `0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48`).
Previous vault `0x207b05a55f740b238c649a9aa799b792536d046a` (block 10946013,
7,950 bytes) is superseded; the first run below stays as its record.

`secretId` bytes32: `0xa5d632e5b69f986fd3b3949a3b2b4c0dc955b68de999a8a535308f1c7f24ac6e`.
`ciphertextHash`: `0xd90dcd325336812e4d790f0454b865c6d262b26897a28a9a597aa4469a8b97d6`.

Member KEM cards (B4, new in this redeploy — `registerCard` did not exist
on the first vault):

| Member | registerCard tx | Block | KEM pubkey hash |
|---|---|---|---|
| alice (member0) | `0x89aea188293d9db93e08518db5252bd5401880fa7bb0475cbb6cdc414d88a8fa` | 10953024 | `0x8ae504ff…916634` |
| bob (member1) | `0x8906ee0584f54124a28cfbced3bdbeb1391a04ef9f5265ad663ceb4599aeb592` | 10953027 | `0x70fcf792…23a13b6` |
| carol (member2) | `0xc25c08041fedb3c8557450934f90e82b9b604161f24a3897e74cf0a91ea46014` | 10953029 | `0x48357dbd…4a9a6f5` |

All three verified on chain afterwards via `getCard` (exists, hash matches).

| Step | Tx hash | Block | Status |
|---|---|---|---|
| `createSecret` (live-2, 2-of-3, delay 10) | `0x1d6f399c9ea61cc3387af2ffe1162561fe4033769a90f6af6e85af062fa6ba13` | 10953016 | 1 |
| `request` #7 (expiryBlock 10953140) | `0xbb7d000db6ec1e5dd019b133b924cb7c69df23461347451cb54fbe6b81d9f70b` | 10953032 | 1 |
| `approve` #7 alice | `0x1c8117763d63a5f37fc4bd2c7a9163e1e3ea1dbdb894b9214b2745d86c7e28cd` | 10953037 | 1 |
| `approve` #7 bob (quorum → DELAY, releaseBlock 10953050) | `0x7c0a92c9d1de0605ca51645c24ae23f7cbddecb7d9c4cdd6e15c4f060131f301` | 10953040 | 1 |
| `resealCommit` #7 alice (envelopeHash `0xc9682ca4…33d46c`) | `0x347c2da2c649345809df3396289b23c0b71377b2bd23ef7d498b06a745ceb721` | 10953043 | 1 |
| `resealCommit` #7 bob (envelopeHash `0x08e413a5…6aa117`) | `0xad29dc0cbcff2594d9d2abffd953f72ac37708810ed054255fdb40b68325ecd6` | 10953045 | 1 |
| `release` #7 (after delay) | `0x31b9c069092a20dc4472d9948699f3bb001082ebbfdaca72b95cffa513ee2b95` | 10953057 | 1 |
| `request` #8 (expiryBlock 10953170) | `0xa7c3c6be775f5669b8c2fb40e50261c18f19f1426919fca49c7bbced99264de4` | 10953062 | 1 |
| `approve` #8 alice | `0xe89ffa5aa658bf8146edd00835168f4c485698493081b334aeca14ba2b7d5a76` | 10953065 | 1 |
| `approve` #8 bob (quorum → DELAY, releaseBlock 10953078) | `0x2560f835078751d20049ea9f35d945bff6665796b7bd0f6981ab6a3637df38a2` | 10953068 | 1 |
| `veto` #8 carol (in DELAY) | `0x2a3ca8ada21377fdb5e86c698bc5ae5fd35bc8cc13ddd0609f1c44a29eb03078` | 10953071 | 1 |
| `request` #9 (secret usable after veto) | `0x42e5a7e88fcab7db5890585591c20ed422c7c3a7c7a509ceca6d259c511a62d2` | 10953077 | 1 |
| `approve` #9 alice | `0xb6b71a2e71731b0cd439043760982a98311c914a225b1fe533ab505735977883` | 10953080 | 1 |
| `approve` #9 bob (quorum → DELAY, releaseBlock 10953093) | `0x22a8856dc71c6c05ce633feee9e1674c9ae2ccfb13b6ce16bc8141f3d83ca046` | 10953083 | 1 |

Final on-chain verification (read after the run):

- Request 7: `RELEASED`, approvals 2, reseals 2, releaseBlock 10953050,
  expiryBlock 10953140. The requester reconstructed the DEK from the 2
  resealed shares and decrypted the payload:
  `DUMMY-SANDBOX-CREDENTIAL lockstep-demo (DUMMY — not a real credential, testnet only)`.
- Request 8: `VETOED`, approvals 2, reseals 0, releaseBlock 10953078.
  `release(8)` via static call reverts as expected
  (`WrongState(1, 3)` — expected DELAY, actual VETOED).
- Request 9: opened after the veto, approvals 2, in DELAY
  (releaseBlock 10953093) — the secret stays usable after a veto.

## First run — secret `live-1` on the first vault (29 Nov 2026, ~03:40 EET)

Date: 29 Nov 2026, ~03:40 EET. Chain: qorechain-diana, EVM chain id 9800.
Vault: [`0x207b05a55f740b238c649a9aa799b792536d046a`](https://explore.qore.network/address/0x207b05a55f740b238c649a9aa799b792536d046a?network=testnet)
(deploy tx `0xa901ee67c050e6db3e7429ebc0f63cd3ec954671a8712e6bbdbc2b3c7f358165`,
block 10946013, deployer `0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48`).
This vault is SUPERSEDED by the redeploy above; this section stays as the
first vault's record.

**Caveat (honest):** the deployed code is the pre-audit build (commit
`ad9143c`, 7,950 runtime bytes). The current source (commit `2807a81`)
adds only internal guards (`InvalidSecretId` / `InvalidRequester`,
id-range existence check) — NO signature, event or message-format change.
Verified live before this run: the deployed bytecode contains all six
new function selectors (`384bc513` createSecret, `33002517` request,
`859df50e` approve, `b9bbe7b3` veto, `66c12828` resealCommit, `37bdc99b`
release) and NONE of the old broken ones. If the contract executor
redeploys the current source, only the vault address changes; this run
must then be repeated against the new address.

Testnet only. The payload is the DUMMY sandbox credential, never a real
credential. No secret, seed or private key is recorded in this file.

## What was broken (exact list)

The CLI in `cli/src/` did not match `contracts/LockstepVault.sol` at all —
no broadcast could succeed:

1. `chain.ts` `VAULT_ABI` — `createSecret` had a spurious `uint8 n`
   parameter (selector `0xfb431767`, absent from the deployed code).
2. `chain.ts` — `request` declared to return `bytes32`; the contract
   returns the sequential `uint256 requestId`.
3. `chain.ts` — `approve` / `veto` declared with 4 parameters
   `(bytes32 requestId, uint8 memberIdx, uint256 deadline, bytes sig)`;
   the contract takes 3: `(uint256 requestId, uint8 memberIdx, bytes sig)`.
4. `chain.ts` — `release` took `bytes32`; the contract takes `uint256`.
5. `chain.ts` — `resealCommit` took a `bytes32 requestId`; the contract
   takes `uint256`.
6. `chain.ts` — events mis-declared (`Requested` instead of
   `RequestOpened`; missing `creator` / `ciphertextHash` / `expiryBlock` /
   `approvalCount` / `releaseBlock` fields; no `DelayStarted`).
7. `messages.ts` — every signed field was wrong: vault with `0x` prefix
   (contract: bare 40-char hex), `secretId` as human text `demo-1`
   (contract: 64-char hex of the `bytes32` id), `requestId` as a hash
   string (contract: sequential decimal uint), `deadline` as a Unix
   timestamp (contract: `expiryBlock`, a block number), `requester`
   with `0x` prefix.
8. `cli.ts` — `request`, `veto` and `release` were local-only and never
   broadcast; `approve` broadcast with the wrong 4-arg encoding;
   `broadcast()` never checked the receipt status, so a reverted tx
   would have been reported as success.
9. `state.ts` — requests were keyed by a hash `requestId` with a
   wall-clock `deadline` the contract never sees.
10. `cli.ts` — veto was allowed before quorum; the contract only allows
    veto in DELAY (after k approvals).

## What was fixed (commit `76a954c`)

- `chain.ts`: ABI transcribed from the contract, selectors pinned in
  `test/chain-abi.test.ts`; view readers (`getRequest`, `nextRequestId`,
  `approveMessage` / `vetoMessage` / `resealMessage` fetchers);
  `broadcast()` throws on receipt status 0 and uses explicit gas limits
  (3,000,000 createSecret, 1,500,000 others); `requestIdFromReceipt`
  parses `RequestOpened`.
- `messages.ts`: canonical B-HIGH-2 encoding (bare lowercase hex,
  decimal requestId, block-number expiryBlock), with validation that
  rejects malformed hex instead of signing garbage.
- `cli.ts`: `request` / `veto` / `release` broadcast; `approve` and
  `reseal` fetch the vault's own message bytes and cross-check the
  local builder before signing (mismatch aborts); veto only in DELAY;
  `reconstruct` broadcasts `release()` and verifies on-chain RELEASED;
  request ids are global to the contract (`--secret-id` disambiguates);
  delay enforced as 1..17280; new `member import` for pre-registered
  ML-DSA-87 keys; new `chain vault` read command.
- `state.ts`: `requestId` is the sequential uint256; `deadline`
  replaced by `expiryBlock`; tx hashes + `releaseBlock` recorded.
- `keys.ts`: `member import` stores a full pre-registered ML-DSA-87
  keypair (4,896-byte secret + 2,592-byte public key) with a sign/verify
  self-test before writing the 0600 file.

## Setup for the live run (all code 0 / status 1)

Members are the throwaway probe accounts (`probes/npm/accounts.json`):
alice = member0 `0x33B977CA5cAb003Fada974Ef2fa2bB8aa0702dE2`,
bob = member1 `0xDb91e4D9A3A8dC33Bd757717f4ed23baDEABD804`,
carol = member2 `0x36326F7c7E66f03caDAc25e873BdE506FE0c8fD0`.
Their ML-DSA-87 keys were registered with proof of possession and their
EVM windows opened before the CLI run:

| Step | Evidence |
|---|---|
| Fund members (Cosmos 5,000,000 uqor each) | Cosmos tx `CD61F006D7BBA73D1529F795755A58645ED2086E02FD966853CFAED88A25C3CF`, height 10947050, code 0 |
| Fund members (EVM 2 / 1 / 1 QOR) | `0x4ba7437f4b32fd7bdc0d7eb7d3e090e72c67864787c40bd3aad331e5850b8876` (member0, block 10947053), `0x026d78fba20f52947d2ca0026f0ad277dc2ab240ff60ba20b8d08ce0cc731263` (member1, 10947055), `0xea5f07c48784dbd21412d368dfc1426fe7e09e5880f4fe88c44bc6af8ec90956` (member2, 10947057) — all status 1 |
| Register ML-DSA-87 + PoP (`MsgRegisterPQCKeyV2`) | member0 `B96B57E970D5426756160A3B632FEBFA66E951F79F184BECB2AD3FE65B3CE0E1` (height 10947063), member1 `9C665A72943B7B8D88AC6E5F28985931496C415B5453E1FFFBC2C4E32628E335` (10947066), member2 `73802D0C42E62E08B87ABDD2D693499580011C61D01A412F121E8746DD669360` (10947068) — all code 0, `pqc_key_registered`, algorithm `dilithium5`, `possessionProven: true` |
| Open scoped EVM windows (vault only) | member0 height 10947076, member1 10947079, member2 10947081 — all live afterwards: `found: true, live: true`, expiry ~10954276+, `maxTxs: 50`, `allowedTargets: [vault]` |
| Import into the CLI | `member import` for alice/bob/carol (self-test passed; EVM addresses match the registered accounts) |

The throwaway `deployer` account in `accounts.json` was never funded, so
its registration/window attempts failed as expected (`HTTP 404: account
does not exist`) — it is not used by this run.

## End-to-end run (secret `live-1`, 2-of-3, delay 10 blocks)

`secretId` bytes32: `0x27b594bbfe1553f428c35faf30e2526507571c82d9054d5c2eba170e0001a43a`.
`ciphertextHash`: `0x1ce227242b104c4a7916a9a65823d4109b18309e02d80050810e2ebd63781c96`.

| Step | Tx hash | Block | gasUsed | Status |
|---|---|---|---|---|
| `createSecret` | `0x0b579764a567bcc10bc9866d0bab630f3e3fc0ea1a32833f1d8deff3b701447d` | 10947111 | 1,500,000 | 1 |
| `request` #0 (expiryBlock 10947413) | `0xe8f90e9bc4d4e60cc33653dbbfb8a4e0d62e928b04aae8e4c9217451b9c77fb6` | 10947116 | 750,000 | 1 |
| `approve` #0 alice | `0xb7f62c990064f83b9d0fd0b4f83463de4034876af916ab74de832a21ef113985` | 10947119 | 750,000 | 1 |
| `approve` #0 bob (quorum → DELAY, releaseBlock 10947132) | `0xdb6c127a8cb960375e69114b3753613f4a526e1ca1dc7e7857883ab9a3d4b824` | 10947122 | 750,000 | 1 |
| `resealCommit` #0 alice (envelopeHash `0x26aee5b1…eb4ce7`) | `0xcd4c85e243f132e0e2a55df0cc12caf5eecc65cc12210079ed82d19903668ebd` | 10947128 | 750,000 | 1 |
| `resealCommit` #0 bob (envelopeHash `0xab6d812c…728240`) | `0xeeea1489a3d0bba1500ed42e069133fd4d2b77d0d62af42a5b8d50cd8e024881` | 10947131 | 750,000 | 1 |
| `release` #0 (after delay) | `0x0a1a9716bd04c2153064adb482db84ce3b6b60465e4698ae0733d1a030596d66` | 10947142 | 750,000 | 1 |
| `request` #1 (expiryBlock 10947446) | `0xf9da77c25a608cdb07785aabfcb714e2c5239472ce63134ab33a48d098c59bb1` | 10947148 | 750,000 | 1 |
| `approve` #1 alice | `0x0b75d395e3fb9e93f61e51ad9aeeb277e5b586408eb7631b0e9af01cc0deca23` | 10947151 | 750,000 | 1 |
| `approve` #1 bob (quorum → DELAY, releaseBlock 10947165) | `0x235caf2aa08608230807fff84e333d81731133e70d97c49de5394e468f48fabf` | 10947155 | 750,000 | 1 |
| `veto` #1 carol (in DELAY) | `0xa7d4d42898932414798189aaedad4e3ef7e37bc4926f47ad33baef2c2f1baaef` | 10947158 | 750,000 | 1 |
| `request` #2 (secret usable after veto) | `0xce2d9d40fd6b3969a6ae8cd4ce633dd868757e50aa5a62db546a2bae911a3209` | 10947174 | 750,000 | 1 |

All 12 vault txs status 1 (verified by receipt re-read after the run).

Gas note (honest): `gasUsed` is exactly 50% of the explicit gas limit on
every tx — Diana floors receipt `gasUsed` at 50% of the limit, so the
charged gas is the floor, not the executed cost. Actual execution is
cheaper; the limit is a ceiling the floor charges against.

Signed messages (exact bytes the vault verified — fetched from the
vault's own view functions and cross-checked before signing):

- approve #0 alice:
  `lockstep-approve-v1|9800|207b05a55f740b238c649a9aa799b792536d046a|27b594bbfe1553f428c35faf30e2526507571c82d9054d5c2eba170e0001a43a|0|33b977ca5cab003fada974ef2fa2bb8aa0702de2|10947413`
- veto #1 carol:
  `lockstep-veto-v1|9800|207b05a55f740b238c649a9aa799b792536d046a|27b594bbfe1553f428c35faf30e2526507571c82d9054d5c2eba170e0001a43a|1|33b977ca5cab003fada974ef2fa2bb8aa0702de2|10947446`
- reseal #0 alice:
  `lockstep-reseal-v1|9800|207b05a55f740b238c649a9aa799b792536d046a|27b594bbfe1553f428c35faf30e2526507571c82d9054d5c2eba170e0001a43a|0|0|26aee5b109ff0194dd917cdf51a1eeafac53373b952b4acc3b4904138eeb4ce7`

All signatures 4,627 bytes (ML-DSA-87).

## Final on-chain verification (read after the run)

- Request 0: `RELEASED`, approvals 2, reseals 2, releaseBlock 10947132,
  expiryBlock 10947413. The requester reconstructed the DEK from the 2
  resealed shares and decrypted the payload:
  `DUMMY-SANDBOX-CREDENTIAL lockstep-demo (DUMMY — not a real credential, testnet only)`.
- Request 1: `VETOED`, approvals 2, reseals 0, releaseBlock 10947165.
  `release(1)` via static call reverts as expected
  (`WrongState` custom error).
- Request 2: opened after the veto (tx above) — the secret stays usable
  after a veto; `nextRequestId` is 3.

## Tests (actually executed, 29 Nov 2026)

| Suite | Result |
|---|---|
| `npm test` (vitest, unit + mock-chain e2e + live reads) | **46/46 pass** — shamir 6, seal 9, signatures 9, chain-abi 11, cli-e2e 8, chain-live 3 (6 files) |
| `npm run test:live` (Diana read-only) | **3/3 pass** — chain 9800, blocks advancing; fresh address has no KEM key; PQC params answer |

Note: the full `npm test` run uses `TMPDIR` under the workspace because
the machine's `/tmp` (512 MB tmpfs) is full from other agents' scratch
files; the e2e suite itself only needs a few MB of temp state.

## Cleanup

The live-run state dir and the per-member import files (which held the
test members' keys) were deleted after the run; no secret, seed,
mnemonic or private key is stored in the repo. The vault manifest for
`live-1` (sealed envelopes + hashes + tx hashes) lived only in that
deleted state dir; the tx hashes above are the durable record.

## On-site actions — outside-user simulation fixes (29 Nov 2026 evening)

The outside-user simulation found the site was a read-only showcase: no
create / request / veto / reseal / release buttons, and the only step after
a QoreX signature was `node relay-vault.mjs …`, which reads the deployer's
seed from disk and no stranger could run. Fixed on `/app`:

- **Broadcast from the connected wallet.** `approve` / `veto` /
  `resealCommit` / `registerCard` are permissionless broadcasts — the vault
  verifies the member's own ML-DSA-87 signature, so the broadcaster only
  pays the gas. After QoreX signs, the page now offers "Broadcast on
  chain" via the connected wallet (`eth_sendTransaction`, 1,500,000 gas
  limit); the CLI command stays as a labelled fallback. `createSecret` /
  `request` / `release` need no PQ signature and are buttons in the new
  "Vault actions" panel. No key is ever typed into the page.
- **Live numbers, verified 29 Nov 2026 (block 10,982,558):** the live
  secret's `delayBlocks` is **10** (not 100 — every page now states 10);
  `nextRequestId` is 10 (requests 0–9 exist, incl. a veto and a release);
  receipts record **750,000 gas** per approve / veto / reseal / request /
  release and **1,500,000 gas** per createSecret (~0.084 QOR per approve
  at 112.5 gwei). The 2,000-gas figure is only the pqcVerify precompile
  check inside the transaction.
- **Known environment quirk (NOT our code):** two independently created
  QoreX wallets under the same rig password produced the identical address
  (`qor1zctkyc9e2n9rwfp3zag7d65658pcyddy70jjgh`) — QoreX wallet creation
  in this test environment is deterministic per password, so two distinct
  QoreX members need different passwords (unproven: the different-password
  test was interrupted by rig instability). Do not "fix" this in the repo;
  member-joining guidance should say so.
- **MetaMask Blockaid (external blocker, unverified live by us):** per the
  29 Nov 2026 ~19:29 EET note, Blockaid returns BLOCK for all four project
  domains including lockstep-app.vercel.app; 8 anonymous reports were
  filed and accepted. Re-checked 29 Nov evening: the domain is **not** in
  MetaMask's eth-phishing-detect list (120,666 entries, incl. 1,933
  individual vercel.app scam subdomains — none of them ours). The Blockaid
  scanner itself could not be re-checked live (no working browser on the
  rig, load ~48); re-check in MetaMask when the rig is stable, and file a
  MetaMask Support ticket if there is no response in 3–4 days.
