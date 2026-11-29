# Lockstep — audit notes (two-stage QCAI)

Status: 29 Nov 2026. **QCAI Stage 1 DONE** — see below. Stage 2 not run yet.
Contract: `LockstepVault`, deployed on Diana at
`0x51aa71dea80f6cc75209a4926f8ec8dd029a2ee4`
(deploy tx `0xd51f6cee60865e288a65258c99d6da8d8d5f5abeab263dd7a5c75f3e39addcbf`,
block 10952769; 9,179 bytes, byte-identical to source).
Source: `contracts/LockstepVault.sol` (Solidity, no dependencies).

## QCAI Stage 1 — DONE (29 Nov 2026)

- **Score: 85/100, MEDIUM** (0 Critical, 1 High, 2 Medium, 1 Low, 1 Info).
- **Report:** https://dashboard.qorechain.io/audits/QCAIA-1795977205123-51B2FD27
  (public; created 2026-11-29T18:33:25Z; setting "Ethereum (EVM/Solidity)").
- **Files:** `docs/audit/stage-1-2026-11-29.pdf` (generated locally from the
  dashboard's public API data — the dashboard's own "Export PDF" button is
  only shown in a signed-in session; the PDF content is the verbatim report
  text) + `docs/audit/stage-1-2026-11-29.json` (raw API response).
- **Cost:** 150 QOR (testnet). "Quantum Safe: Not scored" — expected on the
  EVM/Solidity setting.
- **Verdict after first-hand code review: 0 real findings.** The single HIGH
  is a by-design property (see below), the two MEDIUMs are factually wrong
  about the code. No code change, no redeploy.

| ID | Severity | Finding | Verdict + evidence |
|----|----------|---------|--------------------|
| ETH-001 | HIGH | "Missing Access Control on Critical Functions" — `release()` callable by anyone | **BY DESIGN (false positive as a vulnerability).** `release()` moves no funds and reveals no secret: it only flips the request status to `RELEASED` and emits an event, and only after the delay has passed AND k re-sealed shares are committed. The secret itself is released **off chain** (members re-seal their shares to the requester's KEM key). The contract's own `@notice` states it: "Anyone may call it; it only records that the release conditions held." Calling it early just reverts (`WrongState` / `TooEarly` / `NotEnoughReseals`). Restricting the caller would add nothing — the release conditions, not the caller, are the authorization. No change. |
| ETH-002 | MEDIUM | "Potential Overflow in Bitmap Operations" — `approvalBitmap` / `resealBitmap` not explicitly checked against the 16-member limit | **FALSE POSITIVE.** The check the recommendation asks for already exists: `createSecret` enforces `members.length == 0 \|\| members.length > MAX_MEMBERS (16)` → `revert InvalidMembers()` (`LockstepVault.sol:326`), and `approve` / `veto` / `resealCommit` all check `memberIdx >= s.members.length`. With `memberIdx < 16`, `1 << memberIdx` can never overflow a `uint256`. The finding's own concern is only "if the limit changes in future versions" — a hypothetical, not a current bug. No change. |
| ETH-003 | MEDIUM | "Front-Running Vulnerability in Approval Process" — one approval transaction might "overwrite" another's approval state | **FACTUALLY WRONG.** Approvals are per-member bits: `approve()` reverts on a duplicate (`AlreadyApproved`, `:380`), and bitmap OR is commutative — one member's approval can never overwrite another's. Approvals are also bound to the member's key: `_verifyMemberSignature(s.members[memberIdx], sig, approveMessage(requestId))` (`:383`). Two approvals in the same block both land; ordering is irrelevant. There is no race and no overwrite. No change. |
| ETH-004 | LOW | "Unbounded Loop in Member Validation" — O(n²) duplicate check in `createSecret` | **FALSE POSITIVE (bounded).** The nested duplicate-detection loop is capped by `MAX_MEMBERS = 16` (`:326`) → at most 120 comparisons, a one-time cost paid by the secret creator. The finding admits the cap. No change. |
| ETH-005 | INFO | "No ERC Compliance Required" | **NOT APPLICABLE.** A vault, not a token; the auditor's recommendation is "None required." No change. |

## Stage 2

All Stage 1 findings are worked through above and **no code changed**, so
Stage 2 can run now on the same source with the same "Ethereum
(EVM/Solidity)" setting — no redeploy needed. Run it, save the PDF to
`docs/audit/`, and record the score + findings here the same way.
