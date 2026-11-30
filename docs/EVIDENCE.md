# Lockstep — KEM key registration evidence (LIVE, 30 Nov 2026)

Track condition **"registered recipient keys"**: all three Lockstep members'
ML-KEM-1024 public keys are registered on chain in the QoreChain KEM
registry (`/qorechain/pqc/v1/kem/{address}`), so anyone can encrypt to a
member. Registered 30 Nov 2026 ~07:05–07:10 EET with the local signer
(`~/workspace/qorechain-friend/first-place/kem-local-signer/`, member test
wallets only — the deployer/env seed was never touched).

## Registrations

| Member | Cosmos address | Tx hash | Height | ML-KEM-1024 pubkey sha256 (first 16 hex) |
|---|---|---|---|---|
| member2 | `qor1xcex7lr7vmcretdvyh588009qmlqer7shdydfp` | `0334C4D3C7CFBC38AA194A9C3E122D51B38D3CF68B54BB55F004FF22E61B9764` | 11009522 | `4daa7fafe1a03c8d…` |
| member0 | `qor1xwuh0jju4vqrltdfwnhjlg4m32s8qt0z99g4yr` | `3576D2085E05998CA3CED26DC958E71FB316DE410B1F7BA0E569F492C5633909` | 11009557 | `d2c1b1c4ab435227…` |
| member1 | `qor1mwg7fkdr4rwr80t4wutlfmfrht02hkqyezsszr` | `3CB5CBFB44BE5D07F301D8F1764D7D8C3BCC020A99F4C214C5ED851FAABD36D8` | 11009564 | `db8bbd8128c2c892…` |

All three txs are `MsgRegisterKEMKey` (`/qorechain.pqc.v1.MsgRegisterKEMKey`),
code 0, fee 40,000 uqor each (gas used 269,054 / 400,000 wanted).

## Live registry state (verified independently via raw REST, 30 Nov 2026 ~07:10 EET)

`GET https://api-testnet.qore.host/qorechain/pqc/v1/kem/{address}` for each
member returns `found: true`, `algorithm_id: 2`, `algorithm_name:
"mlkem1024"`, with `registered_height` equal to the tx height above, and the
stored 1,568-byte public key's sha256 matching the derived key in the table.
Before these txs the registry returned `found: false` for all three members
(preflight, 30 Nov 2026 ~06:55 EET).

Balances after the fees (each member paid its own 40,000 uqor fee; no
deployer top-up was needed): member0 92,678 uqor, member1 1,821,910 uqor,
member2 80,742 uqor. **Total spend: 120,000 uqor (0.12 QOR).**

## How it was registered

QoreX v0.4.5 refuses `MsgRegisterKEMKey` from any website ("managed by the
wallet itself") and has no KEM screen, so the registrations were broadcast
with the SDK local signer (`@qorechain/sdk` 0.14.0 `EthNativeSigner` +
`StargateClient`, `msg.pqc.registerKemKey`), signed by each member's own
key from the local member test-wallet secrets file. The registered key for
each member is its canonical mnemonic-derived seal key
(`@qorechain/qoreseal` 0.1.0 `deriveSealKeys`), recoverable from the same
secrets file — not a fresh random key.

Two bugs found and fixed live during this run (both in the local-signer
script, both fixed before any successful broadcast):

1. The script first broadcast qoreseal's **pre-encoded** message value (raw
   protobuf bytes). The signer's registry re-encodes EncodeObject values via
   `fromPartial`, which turns a `Uint8Array` value into an **empty** message
   — the chain rejected it with code 1, "empty address string is not
   allowed". No fee was charged. Fixed by broadcasting the SDK composer's
   plain-object EncodeObject (`msg.pqc.registerKemKey`); an offline check
   now proves its registry encoding is byte-identical to the known-good
   pre-encoded vector (1,617 bytes).
2. The script's post-broadcast verification compared
   `kemAfter.key?.public_key` (raw-JSON snake_case) to base64, but
   `fetchKemKey` returns the parsed shape (`key.publicKey: Uint8Array`) —
   so verification failed even after a successful tx. Fixed to compare the
   parsed `publicKey` bytes.

## What this does NOT claim

- This registers the members' **QoreChain KEM registry** keys (the
  "registered recipient keys" track condition). It is separate from the
  vault's `registerCard` flow, where a member's page-generated key is bound
  by storing only its `keccak256` on the EVM contract — the KEM key itself
  never goes on chain there.
- The Ship Weeks "First QoreSeal key" badge was **dropped by the user**
  (30 Nov 2026) and was not chased: no Check was clicked for it.
