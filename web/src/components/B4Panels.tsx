/**
 * B4 panels (Part B) — member card via QoreX (Pattern A), key file
 * (Pattern C) and the no-QoreX member (Pattern C).
 *
 * Honesty rules for this whole file:
 * - Pattern A signing is LIVE since day-1 probe A passed on 29 Nov 2026
 *   (QoreX returned a 4,627-byte ML-DSA-87 signature, verified on chain).
 *   A QoreX refusal is shown as a human message; the rest of the page
 *   keeps working; nothing here claims a card or approval is on chain
 *   until a tx hash exists.
 * - No classical signature is ever presented as an approval. Approvals
 *   are ML-DSA-87 signatures checked by pqcVerify on chain, or they are
 *   not approvals. A 64-byte classical-only answer (no ML-DSA-87 half)
 *   is refused with the reason, never passed on — but no account type
 *   is refused: a coin-60 account's ML-DSA-87 half verifies on chain.
 * - An approval is never attempted for an account that cannot make it:
 *   the signer must be a vault member with a registered ML-DSA-87 key
 *   and proof of possession (the same checks the vault enforces) —
 *   otherwise the page says so and no signature is requested.
 * - No classical signature is ever presented as an approval. Approvals
 *   are ML-DSA-87 signatures checked by pqcVerify on chain, or they are
 *   not approvals.
 * - The browser identity lives in memory only. It leaves the page solely
 *   as an encrypted key file the member downloads (passphrase-protected).
 *   The mnemonic is never displayed, never logged, never sent anywhere.
 */
import { useState } from 'react';
import { Tag } from './bits';
import { VAULT } from '../lib/live';
import {
  buildCardData,
  describePqcIneligibility,
  fetchApproveMessageData,
  fetchCardMessageData,
  fetchMyCard,
  requestSignArbitrary,
  SIGN_ARBITRARY_GATE,
  type MemberCard,
  type MyMembership,
  type NativeLaneStatus,
  type PqcKeyStatus,
} from '../lib/wallet';
import {
  b64encode,
  decryptKeyFile,
  encryptKeyFile,
  kemPubkeyHashHex,
  keyFileToText,
  parseKeyFile,
  sealKeypairFromKeyFile,
  sealOpenRoundTrip,
  type KeyFile,
} from '../lib/keyfile';
import type { BrowserIdentity } from '../lib/browserWallet';

/* The SDK (@qorechain/sdk + cosmjs) is large: it is loaded lazily, only
   when a Pattern C action runs, so the main page bundle stays lean. */
async function loadBrowserWallet() {
  return import('../lib/browserWallet');
}
import { getBytes } from 'ethers';

const EXPLORER = 'https://explore.qore.network';

function downloadText(filename: string, text: string) {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function B4Panels({
  address,
  membership,
  nativeLane,
  pqc,
}: {
  address: string | null;
  membership: MyMembership[] | null;
  nativeLane: NativeLaneStatus;
  pqc: PqcKeyStatus | null;
}) {
  /* --- browser identity (Pattern C), memory only --- */
  const [identity, setIdentity] = useState<BrowserIdentity | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [keyFile, setKeyFile] = useState<KeyFile | null>(null);
  const [identityBusy, setIdentityBusy] = useState(false);
  const [identityNote, setIdentityNote] = useState<string | null>(null);
  const [identityError, setIdentityError] = useState<string | null>(null);

  /* --- Pattern A signing --- */
  const [signBusy, setSignBusy] = useState(false);
  const [signNote, setSignNote] = useState<string | null>(null);
  const [signError, setSignError] = useState<string | null>(null);
  const [relayerCommand, setRelayerCommand] = useState<string | null>(null);
  const [card, setCard] = useState<MemberCard | null>(null);
  const [cardNote, setCardNote] = useState<string | null>(null);

  /* --- Pattern C live actions --- */
  const [cVault, setCVault] = useState(VAULT.address);
  const [cRequestId, setCRequestId] = useState('0');
  const [cMemberIdx, setCMemberIdx] = useState('0');
  const [cBusy, setCBusy] = useState(false);
  const [cNote, setCNote] = useState<string | null>(null);
  const [cError, setCError] = useState<string | null>(null);

  const kemHash = identity ? kemPubkeyHashHex(identity.seal.mlkemPublicKey) : null;

  async function doGenerateIdentity() {
    setIdentityBusy(true);
    setIdentityError(null);
    setIdentityNote(null);
    try {
      const { generateBrowserIdentity } = await loadBrowserWallet();
      const id = await generateBrowserIdentity();
      setIdentity(id);
      setKeyFile(null);
      setIdentityNote(
        `Browser identity generated in this page. ${id.cosmos} · EVM ${id.evmAddress}. Nothing left the page — export it as an encrypted key file before you close this tab.`,
      );
    } catch (e) {
      setIdentityError(e instanceof Error ? e.message : 'Could not generate the identity.');
    } finally {
      setIdentityBusy(false);
    }
  }

  async function doExportKeyFile() {
    if (!identity) return;
    setIdentityBusy(true);
    setIdentityError(null);
    try {
      const kf = await encryptKeyFile({
        evmAddress: identity.evmAddress,
        mlDsaPublicKey: identity.mlDsaPublicKey,
        seal: identity.seal,
        secrets: { mnemonic: identity.mnemonic },
        passphrase,
      });
      setKeyFile(kf);
      downloadText(`lockstep-keyfile-${identity.evmAddress.slice(2, 10)}.json`, keyFileToText(kf));
      setIdentityNote('Key file downloaded. Keep it somewhere safe — without it (and the passphrase) this identity cannot be recovered.');
    } catch (e) {
      setIdentityError(e instanceof Error ? e.message : 'Could not export the key file.');
    } finally {
      setIdentityBusy(false);
    }
  }

  async function doImportKeyFile(file: File) {
    setIdentityBusy(true);
    setIdentityError(null);
    setIdentityNote(null);
    try {
      const kf = parseKeyFile(await file.text());
      const secrets = await decryptKeyFile(kf, passphrase);
      sealKeypairFromKeyFile(kf, secrets); // throws if the mnemonic does not match this file
      const { identityFromMnemonic } = await loadBrowserWallet();
      const id = await identityFromMnemonic(secrets.mnemonic);
      if (b64encode(id.seal.mlkemPublicKey) !== kf.kemPublicKey) {
        throw new Error('That key file does not match the identity it unlocked.');
      }
      setIdentity(id);
      setKeyFile(kf);
      setIdentityNote(`Key file opened: ${id.cosmos} · EVM ${id.evmAddress}.`);
    } catch (e) {
      setIdentityError(e instanceof Error ? e.message : 'Could not open the key file.');
    } finally {
      setIdentityBusy(false);
    }
  }

  function doSealCheck() {
    if (!identity) return;
    try {
      const opened = sealOpenRoundTrip(identity.seal, 'lockstep-keyfile-check');
      setIdentityNote(
        opened === 'lockstep-keyfile-check'
          ? 'Decryption check passed: this browser identity sealed and opened a test share with its own ML-KEM-1024 key.'
          : 'Decryption check FAILED: the opened text did not match.',
      );
    } catch (e) {
      setIdentityError(e instanceof Error ? e.message : 'Decryption check failed.');
    }
  }

  async function doSignCard() {
    if (!address || !identity || !kemHash) return;
    setSignBusy(true);
    setSignError(null);
    setSignNote(null);
    setRelayerCommand(null);
    try {
      const dataHex = await fetchCardMessageData(address, kemHash);
      const data = getBytes(dataHex);
      const res = await requestSignArbitrary(address, data);
      if (res.status === 'signed') {
        setSignNote('QoreX signed your card. It is NOT on chain yet — a relayer must broadcast it (command below).');
        setRelayerCommand(`node relay-vault.mjs registerCard ${VAULT.address} ${address} ${kemHash} ${res.signatureHex}`);
      } else {
        setSignError(res.message);
      }
    } catch (e) {
      setSignError(e instanceof Error ? e.message : 'Could not build the card message.');
    } finally {
      setSignBusy(false);
    }
  }

  async function doApproveWithQorex(requestId: number) {
    if (!address) return;
    setSignBusy(true);
    setSignError(null);
    setSignNote(null);
    setRelayerCommand(null);
    try {
      // No signature is attempted for an approval this account cannot make
      // (T-2): the vault enforces the same checks on chain, so the page
      // checks them first — membership, then a registered ML-DSA-87 key
      // with proof of possession — and refuses in words when they fail.
      const mine = (membership ?? []).find((m) => m.pending.some((p) => p.id === requestId));
      if (!mine || !mine.isMember || mine.memberIndex === null) {
        setSignError(
          `This address is not a member of the secret behind request #${requestId}, so it cannot approve it. No signature was attempted. Connect the wallet of a member, or approve with the member’s ML-DSA-87 key in the CLI.`,
        );
        return;
      }
      if (!pqc) {
        setSignError(
          'The live key status for this address has not loaded yet, so this page cannot check whether an approval would count on chain. Wait for the key status above to load, then try again — or approve with the member’s ML-DSA-87 key in the CLI.',
        );
        return;
      }
      if (!pqc.eligible) {
        setSignError(
          `This address cannot approve on chain yet: ${describePqcIneligibility(pqc)}. The vault enforces the same check and would refuse the approval. No signature was attempted. Register the ML-DSA-87 key with proof of possession in QoreX, or approve with the member’s ML-DSA-87 key in the CLI.`,
        );
        return;
      }
      const dataHex = await fetchApproveMessageData(requestId);
      const data = getBytes(dataHex);
      const res = await requestSignArbitrary(address, data);
      if (res.status === 'signed') {
        setSignNote(`QoreX signed approval for request #${requestId}. It is NOT on chain yet — a relayer must broadcast it (command below).`);
        setRelayerCommand(
          `node relay-vault.mjs approve ${VAULT.address} ${requestId} ${mine.memberIndex} ${res.signatureHex}`,
        );
      } else {
        setSignError(res.message);
      }
    } catch (e) {
      setSignError(e instanceof Error ? e.message : 'Could not build the approval message.');
    } finally {
      setSignBusy(false);
    }
  }

  async function doReadCard() {
    if (!address) return;
    setCardNote(null);
    try {
      const c = await fetchMyCard(address);
      setCard(c);
      setCardNote(c.exists ? `Card on chain: registered at block ${c.registeredAt}.` : 'No card on chain for this address yet.');
    } catch {
      setCardNote('The deployed vault has no card registry yet — it needs the B4 redeploy before any card can be read on chain.');
    }
  }

  async function doRegisterBrowserIdentity() {
    if (!identity) return;
    setCBusy(true);
    setCError(null);
    setCNote(null);
    try {
      const { registerBrowserIdentity } = await loadBrowserWallet();
      const { pqcStatus } = await registerBrowserIdentity(identity);
      setCNote(`Registration broadcast. On-chain key status now: ${JSON.stringify(pqcStatus)}`);
    } catch (e) {
      setCError(
        e instanceof Error
          ? `${e.message} — the account must be funded first (faucet or a transfer to ${identity.cosmos}); see the Pattern C runbook.`
          : 'Registration failed.',
      );
    } finally {
      setCBusy(false);
    }
  }

  async function doOpenWindow() {
    if (!identity) return;
    setCBusy(true);
    setCError(null);
    setCNote(null);
    try {
      const { openBrowserIdentityWindow } = await loadBrowserWallet();
      const { window } = await openBrowserIdentityWindow(identity);
      setCNote(`EVM window opened. Window now: ${JSON.stringify(window)}`);
    } catch (e) {
      setCError(e instanceof Error ? e.message : 'Could not open the EVM window.');
    } finally {
      setCBusy(false);
    }
  }

  async function doApproveWithBrowser() {
    if (!identity) return;
    setCBusy(true);
    setCError(null);
    setCNote(null);
    try {
      const { approveWithBrowserIdentity } = await loadBrowserWallet();
      const { txHash, blockNumber } = await approveWithBrowserIdentity(identity, cVault, Number(cRequestId), Number(cMemberIdx));
      setCNote(`Approved on chain: tx ${txHash} block ${blockNumber}.`);
    } catch (e) {
      setCError(e instanceof Error ? e.message : 'Approval failed.');
    } finally {
      setCBusy(false);
    }
  }

  async function doRegisterCardWithBrowser() {
    if (!identity || !kemHash) return;
    setCBusy(true);
    setCError(null);
    setCNote(null);
    try {
      const { registerCardWithBrowserIdentity } = await loadBrowserWallet();
      const { txHash, blockNumber } = await registerCardWithBrowserIdentity(identity, cVault, kemHash);
      setCNote(`Card registered on chain: tx ${txHash} block ${blockNumber}.`);
    } catch (e) {
      setCError(e instanceof Error ? e.message : 'Card registration failed.');
    } finally {
      setCBusy(false);
    }
  }

  const myPending = (membership ?? []).flatMap((m) =>
    m.pending.filter((p) => m.isMember && !p.hasApproved).map((p) => ({ ...p, memberIndex: m.memberIndex! })),
  );

  return (
    <>
      {/* Member card + QoreX approvals (Pattern A, LIVE since probe A passed) */}
      <section className="lk-panel" id="b4-pattern-a" aria-label="Member card and approvals with QoreX">
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 10, alignItems: 'center' }}>
          <h2>Member card &amp; approvals with QoreX</h2>
          <Tag kind="LIVE" title="Day-1 probe A passed live 29 Nov 2026: QoreX opened the sign sheet and returned a 4,627-byte ML-DSA-87 signature, verified on chain. Nothing here claims a card or approval is on chain." />
        </div>
        <p className="lk-small lk-muted" style={{ marginTop: 6 }}>
          QoreX refuses KEM registration from sites, so the page makes the ML-KEM-1024 key and QoreX signs the card — the vault stores the card
          only after <span className="lk-mono">pqcVerify</span> + proof of possession. Approvals work the same way: QoreX signs, a relayer broadcasts,
          the contract counts only valid ML-DSA-87 signatures. Signing is live: probe A passed on 29 Nov 2026, with QoreX returning a 4,627-byte
          ML-DSA-87 signature verified on chain. The signature QoreX returns is a hybrid object — the vault verifies the ML-DSA-87 half
          (4,627 bytes), not the 64-byte classical half beside it. A coin-60 (MetaMask-imported) account can sign it too: its ML-DSA-87
          half verifies on chain, as long as the account has a registered ML-DSA-87 key.
        </p>
        <p className="lk-small" style={{ marginTop: 8 }}>
          QoreX native lane: {nativeLane.present ? `present (capabilities: ${nativeLane.capabilities.join(', ') || 'none announced'})` : 'not detected on this page'}
          {' · '}signArbitrary advertised: <b>{nativeLane.signArbitrarySupported ? 'yes' : 'no'}</b>
          {' · '}Gate: <b>{SIGN_ARBITRARY_GATE}</b> — probe A passed 29 Nov 2026
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
          <button type="button" className="lk-btn lk-btn--primary" onClick={doSignCard} disabled={!address || !identity || signBusy}>
            <span>{signBusy ? 'Waiting for QoreX…' : 'Sign my card with QoreX'}</span>
          </button>
          <button type="button" className="lk-btn lk-btn--ghost" onClick={doReadCard} disabled={!address}>
            <span>Read my on-chain card</span>
          </button>
        </div>
        {!address && <p className="lk-small lk-muted" style={{ marginTop: 8 }}>Connect QoreX above to sign a card.</p>}
        {address && !identity && <p className="lk-small lk-muted" style={{ marginTop: 8 }}>Generate a browser identity below first — the card binds your page-made KEM key to this QoreX address.</p>}
        {address && pqc && !pqc.eligible && (
          <p className="lk-small lk-muted" style={{ marginTop: 8 }}>
            Key status: {describePqcIneligibility(pqc)} — so the vault will refuse to register this card on chain until that is fixed.
            QoreX can still sign (the signature is real), but the relayer step will fail until then.
          </p>
        )}
        {cardNote && <p className="lk-small" style={{ marginTop: 8 }}>{cardNote}</p>}
        {card?.exists && (
          <p className="lk-small lk-mono" style={{ marginTop: 4, wordBreak: 'break-all' }}>KEM hash {card.kemPubkeyHash} · block {card.registeredAt}</p>
        )}
        {myPending.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <p className="lk-small"><b>Your pending approvals</b> — signing here asks QoreX; the relayer command broadcasts it.</p>
            {myPending.map((p) => (
              <p key={p.id} className="lk-small" style={{ marginTop: 6 }}>
                Request <b className="lk-nums">#{p.id}</b> (you are member {p.memberIndex + 1}){' '}
                <button type="button" className="lk-btn lk-btn--sm" onClick={() => doApproveWithQorex(p.id)} disabled={signBusy}>
                  <span>Approve with QoreX</span>
                </button>
              </p>
            ))}
          </div>
        )}
        {signNote && <p role="status" className="lk-small" style={{ marginTop: 10 }}>{signNote}</p>}
        {signError && <p role="alert" className="lk-small" style={{ marginTop: 10, color: 'var(--lk-red)' }}>{signError}</p>}
        {relayerCommand && (
          <p className="lk-small lk-mono" style={{ marginTop: 8, wordBreak: 'break-all' }}>Relayer: <code>{relayerCommand}</code></p>
        )}
        <p className="lk-small lk-muted" style={{ marginTop: 10 }}>
          Build card data: <span className="lk-mono">{address && kemHash ? buildCardData(VAULT.address, address, kemHash) : '—'}</span>
        </p>
      </section>

      {/* Key file (Pattern C) */}
      <section className="lk-panel" id="b4-keyfile" aria-label="Key file">
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 10, alignItems: 'center' }}>
          <h2>Key file — your decryption key</h2>
          <Tag kind="LIVE" title="The key is generated in this page with @qorechain/qoreseal (ML-KEM-1024) and never leaves it except as your encrypted download." />
        </div>
        <p className="lk-small lk-muted" style={{ marginTop: 6 }}>
          The ML-KEM-1024 decryption key is generated in this page and saved as an encrypted key file (AES-256-GCM, PBKDF2 210,000 rounds).
          It is never stored on any server. Lose the file and the passphrase and the identity cannot be recovered.
        </p>
        <label className="lk-small" style={{ display: 'block', marginTop: 12 }}>
          Key file passphrase (at least 8 characters):{' '}
          <input
            type="password"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            autoComplete="new-password"
            style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--lk-line)', background: 'var(--lk-surface)', color: 'inherit', minWidth: 220 }}
          />
        </label>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
          <button type="button" className="lk-btn lk-btn--primary" onClick={doGenerateIdentity} disabled={identityBusy}>
            <span>{identityBusy ? 'Generating…' : 'Generate my browser identity'}</span>
          </button>
          <button type="button" className="lk-btn lk-btn--ghost" onClick={doExportKeyFile} disabled={!identity || identityBusy}>
            <span>Download key file</span>
          </button>
          <button type="button" className="lk-btn lk-btn--ghost" onClick={doSealCheck} disabled={!identity}>
            <span>Decryption check</span>
          </button>
        </div>
        <label className="lk-small" style={{ display: 'block', marginTop: 12 }}>
          Import key file:{' '}
          <input
            type="file"
            accept="application/json,.json"
            aria-label="Import key file"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void doImportKeyFile(f);
              e.target.value = '';
            }}
          />
        </label>
        {identity && (
          <div className="lk-small" style={{ marginTop: 12 }}>
            <p>Identity: <span className="lk-mono">{identity.cosmos}</span></p>
            <p>EVM: <span className="lk-mono">{identity.evmAddress}</span></p>
            <p>KEM public key hash (the card value): <span className="lk-mono" style={{ wordBreak: 'break-all' }}>{kemHash}</span></p>
            {keyFile && <p>Key file: <span className="lk-mono">{keyFile.magic}</span> · created {keyFile.createdAt}</p>}
          </div>
        )}
        {identityNote && <p role="status" className="lk-small" style={{ marginTop: 10 }}>{identityNote}</p>}
        {identityError && <p role="alert" className="lk-small" style={{ marginTop: 10, color: 'var(--lk-red)' }}>{identityError}</p>}
      </section>

      {/* Member without QoreX (Pattern C, proven live 29 Nov 2026) */}
      <section className="lk-panel" id="b4-pattern-c" aria-label="Member without QoreX">
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 10, alignItems: 'center' }}>
          <h2>Member without QoreX — this browser</h2>
          <Tag kind="LIVE" title="Proven live 29 Nov 2026: the Pattern C end-to-end passed on Diana with a fresh browser identity (page registered the key with PoP, registered the KEM card and approved request 0 on the throwaway B4 vault 0xb861803a…, same source as the production vault)." />
        </div>
        <p className="lk-small lk-muted" style={{ marginTop: 6 }}>
          No QoreX? This page generates the ML-DSA-87 + ML-KEM-1024 keys, registers them with proof of possession itself, and approves on chain
          with its own key. The account must be funded first (testnet faucet or a transfer) — registration answers “account does not exist” until then.
        </p>
        <label className="lk-small" style={{ display: 'block', marginTop: 12 }}>
          Vault:{' '}
          <input
            type="text"
            value={cVault}
            onChange={(e) => setCVault(e.target.value)}
            aria-label="Vault address"
            style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--lk-line)', background: 'var(--lk-surface)', color: 'inherit', width: '100%', maxWidth: 480, minWidth: 0, fontFamily: 'ui-monospace, Menlo, monospace', boxSizing: 'border-box' }}
          />
        </label>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
          <button type="button" className="lk-btn lk-btn--primary" onClick={doRegisterBrowserIdentity} disabled={!identity || cBusy}>
            <span>{cBusy ? 'Broadcasting…' : 'Register my key'}</span>
          </button>
          <button type="button" className="lk-btn lk-btn--ghost" onClick={doOpenWindow} disabled={!identity || cBusy}>
            <span>Open EVM window</span>
          </button>
          <button type="button" className="lk-btn lk-btn--ghost" onClick={doRegisterCardWithBrowser} disabled={!identity || cBusy}>
            <span>Register my KEM card</span>
          </button>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12, alignItems: 'center' }}>
          <label className="lk-small">
            Request{' '}
            <input
              type="text"
              inputMode="numeric"
              value={cRequestId}
              onChange={(e) => setCRequestId(e.target.value)}
              aria-label="Request id"
              style={{ width: 70, padding: '8px 10px', borderRadius: 8, border: '1px solid var(--lk-line)', background: 'var(--lk-surface)', color: 'inherit' }}
            />
          </label>
          <label className="lk-small">
            Member index{' '}
            <input
              type="text"
              inputMode="numeric"
              value={cMemberIdx}
              onChange={(e) => setCMemberIdx(e.target.value)}
              aria-label="Member index"
              style={{ width: 70, padding: '8px 10px', borderRadius: 8, border: '1px solid var(--lk-line)', background: 'var(--lk-surface)', color: 'inherit' }}
            />
          </label>
          <button type="button" className="lk-btn lk-btn--primary" onClick={doApproveWithBrowser} disabled={!identity || cBusy}>
            <span>{cBusy ? 'Broadcasting…' : 'Approve with this browser'}</span>
          </button>
        </div>
        {!identity && <p className="lk-small lk-muted" style={{ marginTop: 8 }}>Generate a browser identity in the key file panel first.</p>}
        {cNote && (
          <p role="status" className="lk-small" style={{ marginTop: 10, wordBreak: 'break-all' }}>
            {cNote}
          </p>
        )}
        {cNote && cNote.includes('tx ') && (
          <p className="lk-small" style={{ marginTop: 4 }}>
            <a href={`${EXPLORER}/tx/${cNote.split('tx ')[1]?.split(' ')[0] ?? ''}`} target="_blank" rel="noreferrer" style={{ color: 'var(--lk-brass-deep)' }}>
              Open the tx in the explorer ↗
            </a>
          </p>
        )}
        {cError && <p role="alert" className="lk-small" style={{ marginTop: 10, color: 'var(--lk-red)' }}>{cError}</p>}
      </section>
    </>
  );
}
