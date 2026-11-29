# B4 — Part B: member KEM cards, QoreX signArbitrary approvals, key files, member without QoreX

Decision: `~/workspace/user/files/WALLET_DECISION_FRIEND_ENTRIES.md` §B4.
Verification status source: `~/workspace/qorechain-friend/probes/README.md`.
Date: 29 Nov 2026. All chain data is Diana testnet (chain id 9800).

## Status at a glance

| Item | Status |
|---|---|
| Member KEM cards on chain (`registerCard` + `getCard`) | **LIVE** — CLI, production vault (see below) |
| Prefixed signature verification (`approve`/`veto`/`reseal` verify prefixed bytes) | **LIVE** — `live-test.mjs` 29/29 on the production vault |
| Redeploy of the production vault | **DONE 29 Nov 2026** (was pending; see §2) |
| Key file (Pattern C): encrypted export/import in the page | **LIVE** — Playwright + real qoreseal in Chromium |
| Member without QoreX (Pattern C): browser identity, PoP, card, approve | **PROVEN LIVE 29 Nov 2026** — full E2E on Diana (see §5) |
| Approvals via QoreX `signArbitrary` (Pattern A) | **LIVE** — probe A passed live 29 Nov 2026 (4,627-byte ML-DSA-87 signature, verified on chain via `pqcVerify`); see §6 |
| QoreX veto button in the UI | **LIVE since commit `d7092a6`** — "Veto with QoreX" button in `web/src/components/B4Panels.tsx:568` (`doVetoWithQorex` :313-355) + "Broadcast on chain" :609-617; present in the live bundle `AppPage-j9VFOrxE.js` (267,472 bytes, md5 `724cf9e74f1fa80488e404c7e9617dd3`, HTTP 200). Note: it only renders when the connected member has a request in DELAY — none is executable live today (requests 2 and 9 sit in DELAY past expiry) |
| Native PQ multisig (CLI-only extra) | **DROPPED with evidence — governance required** (see §7) |

Nothing in this repo claims a QoreX card or approval is on chain. No classical
signature is ever presented as an approval: an approval is an ML-DSA-87
signature verified on chain, or it is not an approval.

## 1. What was built

### Contract — `contracts/LockstepVault.sol` (source commit `93c9c7b`)

- `registerCard(address member, bytes32 kemPubkeyHash, bytes sig)` + `CardRegistered`
  event + `getCard(address) returns (bytes32 kemPubkeyHash, uint256 registeredAt, bool exists)`.
  Only the `keccak256` of the 1,568-byte ML-KEM-1024 public key is stored
  (the key itself never goes on chain). Registration is bound by the member's
  own ML-DSA-87 signature over the prefixed card message
  (`lockstep-card-v1|9800|vault|member|kemHash`), checked with `pqcVerify` +
  proof of possession. Relayer-submitted: a relayer can censor, never forge.
  Re-registration replaces the card (KEM rotation).
- `approveMessage` / `vetoMessage` / `resealMessage` still return the DATA
  (what a page hands to `signArbitrary`); new `approveSignedMessage` /
  `vetoSignedMessage` / `resealSignedMessage` views return the exact bytes
  `pqcVerify` checks. `_verifyMemberSignature` now verifies
  `_prefixed(message)`.
- Selectors (pinned in CLI + tests): `registerCard 0xe35b1383`,
  `getCard 0xceafb18d`, `cardMessage 0xff8258e2`, `cardSignedMessage 0xa69eec73`,
  `approveSignedMessage 0x59e751cc`, `vetoSignedMessage 0xdadf6692`,
  `resealSignedMessage 0xb54f752b`, `signedMessage 0x80361971`.
- Runtime size: **9,179 bytes** (was 7,973 bytes source / 7,950 bytes live).

### Message-format change (breaking, deliberate)

QoreX `signArbitrary` signs only `"qorechain-msg-v1|qorechain-diana|" + data`
(proven contract-side by the Tillmark probe: `pqcVerify` over prefixed bytes
= true, over raw bytes = false). The vault therefore verifies prefixed bytes
only. **Old raw signatures no longer verify.** The CLI (0.3.0) and
`live-test.mjs` sign the prefixed form. `SIGN_ARBITRARY_PREFIX =
'qorechain-msg-v1|qorechain-diana|'`.

### CLI 0.3.0 — `cli/src/{messages,chain,cli}.ts`

- `withSignArbitraryPrefix()`, `cardMessage()`, `chainCheckedMessage`
  cross-checks against the on-chain `*SignedMessage` views, offline branches
  sign the prefixed form.
- New command: `member card --name NAME --vault 0x...` — signs the card with
  the member's ML-DSA-87 key and broadcasts `registerCard`, then verifies
  `getCard` afterwards.
- `cli/src/chain.ts` points at the redeployed vault (see §2).

### Web — `web/src/lib/{wallet,keyfile,browserWallet}.ts`, `web/src/components/B4Panels.tsx`

- Pattern A panel ("Member card & approvals with QoreX"): LIVE tag (since
  probe A passed; see §6), native-lane status, "Sign my card with QoreX", "Read my on-chain card",
  per-request "Approve with QoreX" buttons that show the relayer command
  when signed. `requestSignArbitrary()` is defensive: a refusal maps to a
  human message (`{status:'signed'|'refused'|'unavailable'}`); the rest of
  the dashboard keeps working.
- Key-file panel: passphrase input, generate / export / import /
  decryption check. Format `lockstep-keyfile-v1`: public halves in clear
  (EVM address, ML-DSA-87 pubkey b64, KEM pubkey b64, X25519 pubkey b64) +
  AES-256-GCM ciphertext (PBKDF2-SHA-256, 210,000 rounds) over JSON
  `{ mnemonic }` only. Seal keys re-derive from the mnemonic via qoreseal
  `deriveSealKeys({mnemonic})` (spec §4) and are verified against the file's
  public halves on import. `@qorechain/qoreseal@0.1.0` bundles under Vite
  and round-trips in real Chromium (proven by `tests/b4-keyfile.spec.ts`).
- Pattern C panel ("Member without QoreX — this browser"): the page
  generates a BIP-39 24-word identity (`@qorechain/sdk`
  `deriveUnifiedAccount` + seal keys from the mnemonic), registers the
  ML-DSA-87 key with PoP, opens its EVM window, registers its KEM card and
  approves — all from the browser. **LIVE tag since the E2E passed (§5).**

### Relayer — `probes/npm/relay-vault.mjs` (viem)

Commands: `approve`, `veto`, `registerCard`. Reads the relayer seed
transiently from `~/workspace/user/files/env.txt` (`seed=`), never prints it.
Usage-only run verified; live use needs a real QoreX signature (Pattern A —
now LIVE, see §6) or a CLI-produced signature. Example (shown by the UI after a
QoreX sign):

```
node relay-vault.mjs approve <vault> <requestId> <memberIdx> <signatureHex>
node relay-vault.mjs registerCard <vault> <member> <kemHash> <signatureHex>
```

## 2. Redeploy — DONE 29 Nov 2026

- New production vault: **`0x51aa71dea80f6cc75209a4926f8ec8dd029a2ee4`**
- Deploy tx: `0xd51f6cee60865e288a65258c99d6da8d8d5f5abeab263dd7a5c75f3e39addcbf`,
  block **10952769**, deployer `0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48`
  (the funded seed-derived owner account; the throwaway "deployer" in
  `.accounts-secrets.json` was never funded).
- Deployed with `probes/npm/deploy.mjs` after
  `probes/npm/open-deployer-window.mjs` (unscoped EVM window).
- **Byte-identical proof (verified 29 Nov 2026, block 10953121):**
  live `eth_getCode` is 9,179 bytes and byte-identical to a fresh Foundry
  build of commit `93c9c7b`, keccak256
  `0x65ada0965f9a9caee94c9c756c25bcca820ba890ead389b5cbcb6d6e7011817c`.
- **Correction:** `probes/npm/deployment.json`, `cli/src/chain.ts`,
  `README.md`, `cli/README.md` and `web/src/data/snapshot.json` previously
  recorded keccak256 `0xa81317ea106c7844de7ab50daaa6f75b4f5260df4091960f29c5514a4c899cb1`.
  That value matches **neither** the deployed bytecode **nor** the creation
  bytecode of the current artifact — it was wrong. Fixed to `0x65ada096…`
  (verified live == artifact). The byte-identical claim itself was and is
  true; only the recorded hash was wrong.
- Previous vault `0x207b05a55f740b238c649a9aa799b792536d046a` (block 10946013,
  7,950 bytes, commit `ad9143c`) is superseded. The web (`snapshot.json`,
  landing page, live vault panel) now points at the new vault.
- `nextRequestId` on the new vault: **10** (verified live, block 10953121).
  Request statuses (ids 0–9): VETOED, PENDING, DELAY, VETOED, PENDING,
  RELEASED, PENDING, RELEASED, VETOED, DELAY.

## 3. Live results — production vault

### `live-test.mjs` — 29/29 steps, all ok (`probes/npm/live-test-results.json`)

Against the redeployed vault, blocks 10952878–10952937. Key steps:

| Step | Result |
|---|---|
| `pqcKeyStatus` member0/1/2 (live precompile) | registered, algo 1, 2592-byte key, `possessionProven: true` |
| `createSecret` | tx `0xa4b350c757622c51e6a21daa96404918460f82b7cd3317c0decabe28fe77fe2b`, block 10952878 |
| `request` #0 (id 3) | tx `0x40e16712fdf5f420f0078ff31f614a34adc1515900eda4231e87875f8241ed4c`, block 10952880 |
| `approve` #0 m0, m1 (k reached → DELAY) | blocks 10952882, 10952883 |
| ATTACK duplicate approval / non-member approval | both reverted (blocks 10952885, 10952886) |
| `veto` #0 m2 in DELAY → request VETOED (status 3) | tx `0xfd976dfc4ca18c5259880a90c618e22525faf0a3d4b816b73f85dc870c2e8ce8`, block 10952891 |
| ATTACK release after veto / release with k−1 / release before delay | all reverted |
| ATTACK forged reseal / reseal by non-approver | both reverted |
| `reseal` #2 m0, m2 → `release` #2 after delay → RELEASED (status 2) | release tx `0x8f59097fe7ca74fa83cfaa55f54fd497e8076c3f017df3aa04c7a0ec9385ca67`, block 10952911 |
| ATTACK veto after release / expired-request approval | both reverted |

All approvals in this run are ML-DSA-87 signatures over the **prefixed**
message bytes — the new message format works on chain end to end.

### CLI live-2 — requests 7–9 (`docs/CLI_E2E_LIVE.md`)

| Step | Tx | Block |
|---|---|---|
| `createSecret` (2-of-3, delay 10) | `0x1d6f399c9ea61cc3387af2ffe1162561fe4033769a90f6af6e85af062fa6ba13` | 10953016 |
| `request` #7 | `0xbb7d000db6ec1e5dd019b133b924cb7c69df23461347451cb54fbe6b81d9f70b` | 10953032 |
| `approve` #7 alice, bob (→ DELAY) | `0x1c811776…`, `0x7c0a92c9…` | 10953037, 10953040 |
| `resealCommit` #7 alice, bob | `0x347c2da2…`, `0xad29dc0c…` | 10953043, 10953045 |
| `release` #7 (after delay) — **DUMMY payload decrypted** | `0x31b9c069092a20dc4472d9948699f3bb001082ebbfdaca72b95cffa513ee2b95` | 10953057 |
| `request` #8, approves → DELAY | `0xa7c3c6be…` | 10953062 |
| `veto` #8 carol (in DELAY) | `0x2a3ca8ada21377fdb5e86c698bc5ae5fd35bc8cc13ddd0609f1c44a29eb03078` | 10953071 |
| `request` #9 (after veto) | — | in DELAY |

### Member cards via CLI — production vault (`docs/CLI_E2E_LIVE.md`)

| Member | Card tx | Block | KEM hash (truncated) |
|---|---|---|---|
| alice (member0) | `0x89aea188293d9db93e08518db5252bd5401880fa7bb0475cbb6cdc414d88a8fa` | 10953024 | `0x8ae504ff…916634` |
| bob (member1) | `0x8906ee0584f54124a28cfbced3bdbeb1391a04ef9f5265ad663ceb4599aeb592` | 10953027 | `0x70fcf792…23a13b6` |
| carol (member2) | `0xc25c08041fedb3c8557450934f90e82b9b604161f24a3897e74cf0a91ea46014` | 10953029 | `0x48357dbd…4a9a6f5` |

Verified independently by `b4-live-check.mjs` (live block 10953507):
`getCard(member0)` returns kemHash `0x8ae504ff1afe39fd002a06f823b04d7e47b828f9c72680805ce6cab773916634`,
`registeredAt` 10953024, `exists: true`. `approveMessage(0)` on the new vault
returns canonical data
`lockstep-approve-v1|9800|51aa71dea80f6cc75209a4926f8ec8dd029a2ee4|07ab012c6f317148ca8da3b2b1941cdebcc0e2a60288b02ebe2aa5892675d256|0|33b977ca5cab003fada974ef2fa2bb8aa0702de2|10952887`.

## 4. Key file (Pattern C)

- `web/src/lib/keyfile.ts` + `tests/b4-keyfile.spec.ts` (**3/3 passed**):
  generate identity → decryption check → download → re-import round-trip;
  wrong passphrase refused; Pattern A panel states the gate honestly.
- Proves `@qorechain/qoreseal` works in a real browser (Vite bundle +
  WebCrypto), not just in Node.

## 5. Member without QoreX (Pattern C) — PROVEN LIVE

`web/tests/pattern-c.spec.ts` — **1 passed (48.4 s)**, 29 Nov 2026.

- Fresh browser identity: cosmos `qor14gxrpm9hcch9eyguafaw8wxuzhyunzcyp0luvu`,
  EVM `0xaa0c30ecB7C62E5C911cEA7ae3B8DC15C9C98B04`,
  KEM hash `0x752650826a9e2715560691428f01d106ff41e7b26ddbc5411b8425ece55012ce`.
- Node half (`probes/npm/pattern-c-live.mjs`): funded 1.0 QOR from member1
  via Cosmos `MsgSend` (height 10953059), registered the ML-DSA-87 key with
  PoP (height 10953061), opened an unscoped window for member1, deployed
  throwaway B4 vault **`0xb861803a1fe257ac49d03afce64cd99522a06cc5`**
  (tx `0x4a942126b567d8b2d45ef618213603552d8975cc0aa8f5ce48760503c299b97b`,
  block 10953067), opened a window for the fresh identity, created a 2-of-3
  secret [member0, member1, fresh] (tx `0x19571624e5b9509737d4bd802ff4cf875d4ddd2089ba161156b884859b3e55c9`,
  block 10953072) and request 0 (tx
  `0x36752d9b074c9f86b412243c2e9f7e8dd836eb91d282bb135b87c3b6413b9eba`,
  block 10953073).
- Page half: the page (Playwright Chromium) registered its KEM card and
  approved request 0 as member index 2 with its own ML-DSA-87 key — both
  live EVM txs through the page's EVM provider. On-chain assertions passed:
  `approvalCount == 1` and `getCard` returns the matching KEM hash.
- The throwaway vault is test infrastructure only, NOT a redeploy: same
  9,179-byte B4 source as the production vault, byte-identical. (Two earlier
  throwaway vaults from debugging runs: `0xca2b44705eb5beb245e50d065e52fdf727cdf36e`,
  `0x8dd7305bda9b61c69e2d6db0e96cda9acbf9dd8b`, `0xf9a85a553f7fa1d80244cf5f667f7b24b7d00b98`.)
- The Pattern C panel in the UI now carries a LIVE tag (it was PROBE-GATED
  until this run passed).

### Debugging notes (why the first runs failed — all fixed in this task)

1. **CORS.** The QoreChain endpoints send no CORS headers, so a page that
   fetches `evm-testnet.qore.host` / `api-testnet.qore.host` /
   `rpc-testnet.qore.host` directly gets `Failed to fetch` in the browser.
   Fix: same-origin proxies `/qore-evm`, `/qore-rest`, `/qore-rpc` in
   `web/vite.config.ts` + `web/vercel.json`; `browserWallet.ts` uses them
   (`postRpc` for reads, absolute same-origin URL for ethers'
   `JsonRpcProvider` — ethers rejects relative URLs with
   `unsupported protocol /qore-evm`).
2. **Funding must be a Cosmos bank `MsgSend`, not an EVM send.** Member
   EVM windows are scoped to the old vault, so an EVM funding send is
   refused. Funding goes through the member's Cosmos account.
3. **member0 ran out of funds.** member0's Cosmos bank balance fell to
   ~0.81 QOR after the earlier runs (EVM balance == bank balance). The
   funder/deployer is now **member1** — but it drains fast: member1 went
   from 5.67 QOR to **0.59 QOR** over the Pattern C runs (one full E2E run
   costs ~3.5 QOR, mostly the throwaway-vault deploy at Diana gas prices).
   member1 can no longer fund another run (fund is 1.0 QOR). `pattern-c-live.mjs` is idempotent: it skips funding
   when the fresh identity already holds ≥ 0.5 QOR and treats
   "already registered" as success (the chain charges no fee for the
   duplicate). Keep an eye on member1's balance before re-running.
4. **Diana floors receipt `gasUsed` at 50% of the gas limit** — keep gas
   limits tight (deploy 2.5M, createSecret 1.5M, request 1M) or every tx
   overpays.
5. **Test mnemonic.** The valid BIP-39 24-word zero-entropy vector is
   `'abandon '×23 + 'art'` — `'abandon '×23 + 'about'` is INVALID
   (checksum fails).

## 6. Pattern A (`signArbitrary`) — LIVE since probe A passed (29 Nov 2026)

The documented conflict is resolved: the docs say the capability exists from
extension 0.4.0, installed `@qorechain/qorex-types@0.1.0` still says verbatim
"Present but refused in current builds: rejects with 'QoreX: signArbitrary
not yet supported'" — but day-1 probe A passed live on 29 Nov 2026 against
the installed QoreX build (4,627-byte ML-DSA-87 signature, verified three
ways including on-chain `pqcVerify`). The types text is stale; the gate is
`LIVE` and the Pattern A panel carries a LIVE tag. Everything Pattern A
is still built defensively:

- A refusal is a human message; the rest of the dashboard keeps working.
- No QoreX card or approval is claimed anywhere until a signature is
  returned and (for the chain step) a tx hash exists.
- The contract, CLI and relayer paths for cards/approvals are proven live
  with CLI-produced ML-DSA-87 signatures (§3) — only the **QoreX signing
  step** was gated, and it is gated no longer.
- The `SIGN_ARBITRARY_GATE` in `web/src/lib/wallet.ts` is `LIVE`.

Two probe findings the code enforces: the signer must be the connected
account's bech32 (`qor1…`) address read from the native lane itself
(`enable` + `getKey`) — passing the EVM `0x` address answers "QoreX:
unknown signer address" (L-1), and signing with a bech32 that is not the
ACTIVE QoreX account is refused the same way. And the returned signature
is a hybrid object: the vault verifies `pq.signature` (4,627 bytes) —
the top-level `signature` field is the 64-byte classical half and must
never be read as the signature (that mis-read is the T-2 trap). A
coin-60 (MetaMask-imported) account CAN produce the ML-DSA-87 half:
verified live 29 Nov 2026, its `pq.signature` passes on-chain
`pqcVerify` (tampered message fails) — so no account type is refused;
only an answer with no ML-DSA-87 half is refused, with the reason.
Approvals are never attempted for an account that cannot make them:
membership + registered ML-DSA-87 key + proof of possession are checked
first (the same checks the vault enforces).

## 7. Gaps and TODOs

- **Native PQ multisig (Option B — DROPPED with evidence, not an open
  TODO):** a Cosmos native multisig account was not built, and it will not
  be built in this window. `GET /cosmos/circuit/v1/disable_list` returns
  `MsgStoreCode`, so uploading a CosmWasm contract needs governance — see
  "Limits" in the README, which states the same. It is not needed for
  approvals: the vault itself is the k-of-n (each member signs with their
  own ML-DSA-87 key and the contract counts valid signatures). A native
  multisig would only matter if a single EVM sender for k signatures is
  ever wanted.
- **Relayer is not live-tested end to end** (it needs a real QoreX
  signature, Pattern A — now LIVE, see §6). The CLI path is the working way to submit
  cards/approvals today.
- **Testnet balances (re-read live via REST, 29 Nov 2026 ~21:22 EET):**
  member0 `qor1xwuh…` 4,178 uqor = **0.004178 QOR**; member1 `qor1mwg7…`
  360 uqor = **0.00036 QOR**; member2 `qor1xcex…` 60,742 uqor =
  **0.060742 QOR**; day-1 QoreX test wallet `qor1utrce…` 1,775,000 uqor =
  **1.775 QOR** — the only available funder. (The old figures in this
  section — member1 0.59 QOR, member2 ~5.84 QOR, member0 ~0.81 QOR — are
  stale.) No member can pay for a single vault tx (~0.084 QOR at Diana gas
  prices), so before re-running `pattern-c.spec.ts` or any live cycle,
  fund the members from the test wallet — do not expect member1 or member2
  to fund a run.

## 8. Tests (all green, 29 Nov 2026)

| Suite | Result |
|---|---|
| Forge (`contracts`) | **37/37 passed** (26 before B4 + 11 B4 card/prefixed-message tests) |
| CLI (`cli/`, vitest) + `npm run build` | **51/51 passed**, build OK |
| Web vitest (`web/`) | **30/30 passed** |
| Web `tsc --noEmit` + `npm run build` | clean, built OK |
| Playwright `tests/wallet.spec.ts` + `tests/b4-keyfile.spec.ts` | **6 passed** |
| Playwright `tests/pattern-c.spec.ts` (live Diana) | **1 passed** (48.4 s) |
| `probes/npm/b4-live-check.mjs` (read-only, new vault) | OK: `nextRequestId` 10, `approveMessage(0)` canonical, `getCard(member0)` exists |

## 9. Files

- Contract + tests: `contracts/LockstepVault.sol`,
  `contracts/test/LockstepVault.t.sol`
- CLI: `cli/src/{messages,chain,cli}.ts`, `cli/test/{chain-abi,signatures}.test.ts`
- Web: `web/src/lib/{wallet,keyfile,browserWallet}.ts`,
  `web/src/components/B4Panels.tsx`, `web/src/pages/AppPage.tsx`,
  `web/src/data/snapshot.json`, `web/vite.config.ts`, `web/vercel.json`
- Probes: `probes/npm/{b4-live-check,relay-vault,pattern-c-precheck,pattern-c-live,live-test,deploy,open-deployer-window}.mjs`,
  `probes/npm/deployment.json`, `probes/npm/live-test-results.json`
- Docs: this file, `docs/CLI_E2E_LIVE.md`, `probes/PROBES.md`
