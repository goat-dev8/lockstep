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
import { useEffect, useState } from 'react';
import { FactRows, Tag } from './bits';
import { VAULT } from '../lib/live';
import {
  describePqcIneligibility,
  fetchApproveMessageData,
  fetchCardMessageData,
  fetchMyCard,
  fetchResealMessageData,
  fetchVetoMessageData,
  requestSignArbitrary,
  SIGN_ARBITRARY_GATE,
  type Eip1193Provider,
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
  provider,
  onDiana,
}: {
  address: string | null;
  membership: MyMembership[] | null;
  nativeLane: NativeLaneStatus;
  pqc: PqcKeyStatus | null;
  /** The connected wallet's provider — the broadcaster. QoreX signs; this
      provider sends the transaction (and pays the gas). Without it the
      signed bytes can only go out through the CLI fallback below. */
  provider: Eip1193Provider | null;
  onDiana: boolean;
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
  /* A QoreX signature waiting to go on chain: the full calldata plus the
     CLI fallback for anyone whose wallet cannot broadcast. The old flow
     showed ONLY the CLI command — which reads the deployer's seed from disk
     and no stranger could run — so a signature dead-ended here. */
  const [pendingBroadcast, setPendingBroadcast] = useState<{ label: string; data: string; cliCommand: string } | null>(null);
  const [broadcastBusy, setBroadcastBusy] = useState(false);
  const [broadcastNote, setBroadcastNote] = useState<string | null>(null);
  const [broadcastError, setBroadcastError] = useState<string | null>(null);
  const [card, setCard] = useState<MemberCard | null>(null);
  const [cardNote, setCardNote] = useState<string | null>(null);

  /* --- QoreX veto / re-seal (requests in DELAY) --- */
  const [resealRequestId, setResealRequestId] = useState('');
  const [resealEnvelopeHash, setResealEnvelopeHash] = useState('');

  /* --- Pattern C live actions --- */
  const [cVault, setCVault] = useState(VAULT.address);
  const [cRequestId, setCRequestId] = useState('0');
  const [cMemberIdx, setCMemberIdx] = useState('0');
  const [cBusy, setCBusy] = useState(false);
  const [cNote, setCNote] = useState<string | null>(null);
  const [cError, setCError] = useState<string | null>(null);

  const kemHash = identity ? kemPubkeyHashHex(identity.seal.mlkemPublicKey) : null;

  /* Member tools fold (round 3): the key file + no-QoreX member panels
     fold closed so the Actions view fits one viewport. Pattern A stays
     open — it is the panel most members use. A deep link to #b4-keyfile
     or #b4-pattern-c opens the fold (and scrolls to the section). */
  const [toolsOpen, setToolsOpen] = useState(() =>
    window.location.hash === '#b4-keyfile' || window.location.hash === '#b4-pattern-c',
  );
  useEffect(() => {
    const onHash = () => {
      const h = window.location.hash;
      if (h === '#b4-keyfile' || h === '#b4-pattern-c') {
        setToolsOpen(true);
        window.setTimeout(() => document.getElementById(h.slice(1))?.scrollIntoView({ block: 'start' }), 0);
      }
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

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

  async function doBroadcastPending() {
    if (!pendingBroadcast || !provider || !address) return;
    setBroadcastBusy(true);
    setBroadcastError(null);
    setBroadcastNote(null);
    try {
      const { sendVaultTx } = await loadBrowserWallet();
      const { txHash, blockNumber } = await sendVaultTx(provider, address, VAULT.address, pendingBroadcast.data);
      setBroadcastNote(`${pendingBroadcast.label} is on chain: tx ${txHash} · block ${blockNumber}.`);
      setPendingBroadcast(null);
      setSignNote(null);
    } catch (e) {
      setBroadcastError(
        e instanceof Error
          ? `${e.message} — the connected wallet refused or could not send. The CLI fallback below still works if you have the repo and a funded relayer key.`
          : 'Broadcast failed.',
      );
    } finally {
      setBroadcastBusy(false);
    }
  }

  async function doSignCard() {
    if (!address || !identity || !kemHash) return;
    setSignBusy(true);
    setSignError(null);
    setSignNote(null);
    setPendingBroadcast(null);
    try {
      const dataHex = await fetchCardMessageData(address, kemHash);
      const data = getBytes(dataHex);
      const res = await requestSignArbitrary(address, data);
      if (res.status === 'signed') {
        const { encodeVaultCall } = await loadBrowserWallet();
        setSignNote('QoreX signed your card. Broadcast it below — your connected wallet sends the transaction and pays the gas.');
        setPendingBroadcast({
          label: 'Register card',
          data: encodeVaultCall('registerCard', [address, kemHash, res.signatureHex]),
          cliCommand: `node relay-vault.mjs registerCard ${VAULT.address} ${address} ${kemHash} ${res.signatureHex}`,
        });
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
    setPendingBroadcast(null);
    try {
      // No signature is attempted for an approval this account cannot make
      // (T-2): the vault enforces the same checks on chain, so the page
      // checks them first — membership, then expiry, then a registered
      // ML-DSA-87 key with proof of possession — and refuses in words when
      // they fail.
      const mine = (membership ?? []).find((m) => m.pending.some((p) => p.id === requestId));
      if (!mine || !mine.isMember || mine.memberIndex === null) {
        setSignError(
          `This address is not a member of the secret behind request #${requestId}, so it cannot approve it. No signature was attempted. Connect the wallet of a member, or approve with the member’s ML-DSA-87 key in the CLI.`,
        );
        return;
      }
      const req = mine.pending.find((p) => p.id === requestId);
      if (req?.expired) {
        setSignError(
          `Request #${requestId} expired at block ${req.expiryBlock.toLocaleString('en-US')} — the vault refuses any approve on it (RequestExpired), so signing would only waste gas on a revert. No signature was attempted.`,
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
        const { encodeVaultCall } = await loadBrowserWallet();
        setSignNote(`QoreX signed approval for request #${requestId}. Broadcast it below — your connected wallet sends the transaction and pays the gas (receipts show 750,000 gas used — the 50% floor of the 1,500,000 limit).`);
        setPendingBroadcast({
          label: `Approve request #${requestId}`,
          data: encodeVaultCall('approve', [requestId, mine.memberIndex, res.signatureHex]),
          cliCommand: `node relay-vault.mjs approve ${VAULT.address} ${requestId} ${mine.memberIndex} ${res.signatureHex}`,
        });
      } else {
        setSignError(res.message);
      }
    } catch (e) {
      setSignError(e instanceof Error ? e.message : 'Could not build the approval message.');
    } finally {
      setSignBusy(false);
    }
  }

  /** Veto with QoreX — the headline safety valve, now a button. A veto only
      counts while the request is in DELAY; any one member may cast it. */
  async function doVetoWithQorex(requestId: number) {
    if (!address) return;
    setSignBusy(true);
    setSignError(null);
    setSignNote(null);
    setPendingBroadcast(null);
    try {
      const mine = (membership ?? []).find((m) => m.inDelay.some((p) => p.id === requestId));
      if (!mine || !mine.isMember || mine.memberIndex === null) {
        setSignError(
          `This address is not a member of the secret behind request #${requestId}, so it cannot veto it. No signature was attempted.`,
        );
        return;
      }
      if (!pqc) {
        setSignError('The live key status for this address has not loaded yet. Wait for the key status above to load, then try again.');
        return;
      }
      if (!pqc.eligible) {
        setSignError(
          `This address cannot veto on chain yet: ${describePqcIneligibility(pqc)}. The vault enforces the same check and would refuse the veto. No signature was attempted.`,
        );
        return;
      }
      const dataHex = await fetchVetoMessageData(requestId);
      const data = getBytes(dataHex);
      const res = await requestSignArbitrary(address, data);
      if (res.status === 'signed') {
        const { encodeVaultCall } = await loadBrowserWallet();
        setSignNote(`QoreX signed a veto for request #${requestId}. Broadcast it below — a veto ends the request the moment it lands.`);
        setPendingBroadcast({
          label: `Veto request #${requestId}`,
          data: encodeVaultCall('veto', [requestId, mine.memberIndex, res.signatureHex]),
          cliCommand: `node relay-vault.mjs veto ${VAULT.address} ${requestId} ${mine.memberIndex} ${res.signatureHex}`,
        });
      } else {
        setSignError(res.message);
      }
    } catch (e) {
      setSignError(e instanceof Error ? e.message : 'Could not build the veto message.');
    } finally {
      setSignBusy(false);
    }
  }

  /** Re-seal with QoreX — only a member who approved this request may
      commit their re-sealed envelope hash, once. The envelope itself is
      built off chain (CLI reseal step); this page only signs its hash. */
  async function doResealWithQorex() {
    if (!address) return;
    const requestId = Number(resealRequestId);
    const envelopeHash = resealEnvelopeHash.trim();
    if (!Number.isInteger(requestId) || requestId < 0) {
      setSignError('Enter the request id to re-seal (a whole number).');
      return;
    }
    if (!/^0x[0-9a-fA-F]{64}$/.test(envelopeHash)) {
      setSignError('Enter the envelope hash as 0x followed by 64 hex characters (keccak of the re-sealed envelope).');
      return;
    }
    setSignBusy(true);
    setSignError(null);
    setSignNote(null);
    setPendingBroadcast(null);
    try {
      const mine = (membership ?? []).find(
        (m) => m.inDelay.some((p) => p.id === requestId && p.hasApproved),
      );
      if (!mine || !mine.isMember || mine.memberIndex === null) {
        setSignError(
          `This address has not approved request #${requestId}, so it cannot re-seal it. Only an approver of that request may commit a re-sealed envelope. No signature was attempted.`,
        );
        return;
      }
      if (!pqc?.eligible) {
        setSignError(
          `This address cannot re-seal on chain yet: ${pqc ? describePqcIneligibility(pqc) : 'the live key status has not loaded yet'}. No signature was attempted.`,
        );
        return;
      }
      const inDelay = mine.inDelay.find((p) => p.id === requestId);
      if (inDelay?.hasResealed) {
        setSignError(`This address already re-sealed request #${requestId} — the vault accepts one re-seal per member.`);
        return;
      }
      const dataHex = await fetchResealMessageData(requestId, mine.memberIndex, envelopeHash);
      const data = getBytes(dataHex);
      const res = await requestSignArbitrary(address, data);
      if (res.status === 'signed') {
        const { encodeVaultCall } = await loadBrowserWallet();
        setSignNote(`QoreX signed the re-seal for request #${requestId}. Broadcast it below.`);
        setPendingBroadcast({
          label: `Re-seal request #${requestId}`,
          data: encodeVaultCall('resealCommit', [requestId, mine.memberIndex, envelopeHash, res.signatureHex]),
          cliCommand: `node relay-vault.mjs reseal ${VAULT.address} ${requestId} ${mine.memberIndex} ${envelopeHash} ${res.signatureHex}`,
        });
      } else {
        setSignError(res.message);
      }
    } catch (e) {
      setSignError(e instanceof Error ? e.message : 'Could not build the re-seal message.');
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
      // The funding hint applies ONLY to the missing-account error. Any
      // other failure (config, network, chain) must show its own message —
      // appending "fund it first" to those hid a real bug for days.
      const msg = e instanceof Error ? e.message : 'Registration failed.';
      setCError(
        /account does not exist|account not found|does not exist/i.test(msg)
          ? `${msg} — the account must be funded first (faucet or a transfer to ${identity.cosmos}); see the Pattern C runbook.`
          : msg,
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
  const myInDelay = (membership ?? []).flatMap((m) =>
    m.inDelay.filter((p) => m.isMember).map((p) => ({ ...p, memberIndex: m.memberIndex! })),
  );

  return (
    <>
      {/* Member card + QoreX approvals (Pattern A, LIVE since probe A passed) */}
      <section className="lk-panel" id="b4-pattern-a" aria-label="Member card and approvals with QoreX">
        <div className="lk-panel__head">
          <h2>Member card &amp; approvals with QoreX</h2>
          <Tag kind="LIVE" title="Day-1 probe A passed live 29 Nov 2026: QoreX opened the sign sheet and returned a 4,627-byte ML-DSA-87 signature, verified on chain. Nothing here claims a card or approval is on chain." />
        </div>
        <FactRows label="Member card facts" rows={[
          { label: 'Card', value: 'QoreX refuses KEM registration from sites, so the page makes the ML-KEM-1024 key and QoreX signs the card. The vault stores it only after pqcVerify + proof of possession.' },
          { label: 'Approvals', value: 'QoreX signs; this page broadcasts with your connected wallet. Only valid ML-DSA-87 signatures count.' },
          { label: 'Signature', value: 'Hybrid object — the vault verifies the ML-DSA-87 half (4,627 bytes), not the 64-byte classical half. A coin-60 account can sign it too, with a registered ML-DSA-87 key.' },
        ]} />
        <FactRows label="Native lane" rows={[
          { label: 'Native lane', value: nativeLane.present ? `Present — capabilities: ${nativeLane.capabilities.join(', ') || 'none announced'}` : 'Not detected on this page' },
          { label: 'Signing gate', value: (<span>signArbitrary advertised: <b>{nativeLane.signArbitrarySupported ? 'yes' : 'no'}</b>{' · '}Gate: <b>{SIGN_ARBITRARY_GATE}</b> — probe A passed 29 Nov 2026</span>) },
        ]} />
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
          <button type="button" className="lk-btn lk-btn--primary" onClick={doSignCard} disabled={!address || !identity || signBusy}>
            <span>{signBusy ? 'Waiting for QoreX…' : 'Sign my card with QoreX'}</span>
          </button>
          <button type="button" className="lk-btn lk-btn--ghost" onClick={doReadCard} disabled={!address}>
            <span>Read my on-chain card</span>
          </button>
        </div>
        {!address && <p className="lk-small lk-muted" style={{ marginTop: 8 }}>Connect QoreX above to sign a card.</p>}
        {address && !identity && (
          <p className="lk-small lk-muted" style={{ marginTop: 8 }}>
            Generate a browser identity in the member tools below first — the card binds your page-made KEM key to this QoreX address.{' '}
            <button
              type="button"
              className="lk-btn lk-btn--ghost lk-btn--sm"
              onClick={() => {
                setToolsOpen(true);
                window.setTimeout(() => document.getElementById('b4-keyfile')?.scrollIntoView({ block: 'start' }), 0);
              }}
            >
              <span>Open member tools</span>
            </button>
          </p>
        )}
        {address && pqc && !pqc.eligible && (
          <p className="lk-small lk-muted" style={{ marginTop: 8 }}>
            Key status: {describePqcIneligibility(pqc)} — the vault will refuse this card until that is fixed. QoreX can still sign, but the broadcast will fail until then.
          </p>
        )}
        {cardNote && <p className="lk-small" style={{ marginTop: 8 }}>{cardNote}</p>}
        {card?.exists && (
          <p className="lk-small lk-mono" style={{ marginTop: 4, wordBreak: 'break-all' }}>KEM hash {card.kemPubkeyHash} · block {card.registeredAt}</p>
        )}
        {myPending.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <p className="lk-small"><b>Your pending approvals</b> — signing here asks QoreX; the broadcast button below sends it on chain.</p>
            {myPending.map((p) => (
              <p key={p.id} className="lk-small" style={{ marginTop: 6 }}>
                Request <b className="lk-nums">#{p.id}</b> (you are member {p.memberIndex + 1}){' '}
                {p.expired ? (
                  <span className="lk-pill lk-pill--veto" title={`Expiry block ${p.expiryBlock.toLocaleString('en-US')} has passed — the vault refuses any approve on this request (RequestExpired).`}>
                    Expired
                  </span>
                ) : null}
                {p.expired ? <span className="lk-muted"> expired at block <span className="lk-nums">{p.expiryBlock.toLocaleString('en-US')}</span> — approve would revert</span> : null}{' '}
                <button type="button" className="lk-btn lk-btn--sm" onClick={() => doApproveWithQorex(p.id)} disabled={signBusy || p.expired === true}>
                  <span>Approve with QoreX</span>
                </button>
              </p>
            ))}
          </div>
        )}
        {myInDelay.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <p className="lk-small"><b>Requests in delay — veto or re-seal</b></p>
            <FactRows label="Requests in delay" rows={[
              { label: 'Delay', value: '10-block window — any member can veto.' },
              { label: 'Veto', value: 'Ends the request.' },
              { label: 'Re-seal', value: 'Commits your share to the requester.' },
            ]} />
            {myInDelay.map((p) => (
              <p key={p.id} className="lk-small" style={{ marginTop: 6 }}>
                Request <b className="lk-nums">#{p.id}</b> (you are member {p.memberIndex + 1} · release at block <span className="lk-nums">{p.releaseBlock.toLocaleString('en-US')}</span>){' '}
                <button type="button" className="lk-btn lk-btn--sm" onClick={() => doVetoWithQorex(p.id)} disabled={signBusy}>
                  <span>Veto with QoreX</span>
                </button>
              </p>
            ))}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10, alignItems: 'center' }}>
              <label className="lk-small">
                Re-seal request{' '}
                <input
                  type="text"
                  inputMode="numeric"
                  value={resealRequestId}
                  onChange={(e) => setResealRequestId(e.target.value)}
                  placeholder={myInDelay[0] ? String(myInDelay[0].id) : 'id'}
                  aria-label="Request id to re-seal"
                  style={{ width: 70, padding: '8px 10px', borderRadius: 8, border: '1px solid var(--lk-field-line)', background: 'var(--lk-field-bg)', color: 'inherit' }}
                />
              </label>
              <label className="lk-small" style={{ flex: '1 1 280px' }}>
                Envelope hash{' '}
                <input
                  type="text"
                  value={resealEnvelopeHash}
                  onChange={(e) => setResealEnvelopeHash(e.target.value)}
                  placeholder="0x… (keccak of your re-sealed envelope)"
                  aria-label="Re-sealed envelope hash"
                  style={{ width: '100%', maxWidth: 460, padding: '8px 10px', borderRadius: 8, border: '1px solid var(--lk-field-line)', background: 'var(--lk-field-bg)', color: 'inherit', fontFamily: 'ui-monospace, Menlo, monospace', boxSizing: 'border-box' }}
                />
              </label>
              <button type="button" className="lk-btn lk-btn--sm" onClick={() => void doResealWithQorex()} disabled={signBusy || !address}>
                <span>Sign re-seal with QoreX</span>
              </button>
            </div>
            <FactRows label="Re-seal rules" rows={[
              { label: 'Who', value: 'Only a member who approved this request, once.' },
              { label: 'Envelope', value: 'Built off chain (CLI reseal step) — this page only signs its hash.' },
            ]} />
          </div>
        )}
        {signNote && <p role="status" className="lk-small" style={{ marginTop: 10 }}>{signNote}</p>}
        {signError && <p role="alert" className="lk-small" style={{ marginTop: 10, color: 'var(--lk-error)' }}>{signError}</p>}
        {pendingBroadcast && (
          <div style={{ marginTop: 12 }}>
            <button
              type="button"
              className="lk-btn lk-btn--primary"
              onClick={() => void doBroadcastPending()}
              disabled={broadcastBusy || !provider || !onDiana}
            >
              <span>{broadcastBusy ? 'Broadcasting…' : `Broadcast on chain — ${pendingBroadcast.label}`}</span>
            </button>
            {!provider && <p className="lk-small lk-muted" style={{ marginTop: 8 }}>Connect a wallet above to broadcast — the signature is real, but nothing can send it yet.</p>}
            {provider && !onDiana && <p className="lk-small lk-muted" style={{ marginTop: 8 }}>The connected wallet is not on Diana (9800) — switch networks above before broadcasting.</p>}
            <FactRows label="Broadcast gas" rows={[
              { label: 'Gas', value: 'Receipts show 750,000 gas used per approve / veto / re-seal (50% floor of the 1,500,000 limit) — paid by the broadcasting wallet.' },
              { label: 'Safety', value: 'The vault verifies your ML-DSA-87 signature — the broadcaster can never forge it, only send it.' },
            ]} />
            <p className="lk-small lk-mono" style={{ marginTop: 8, wordBreak: 'break-all' }}>CLI fallback (needs the repo and a funded relayer key): <code>{pendingBroadcast.cliCommand}</code></p>
          </div>
        )}
        {broadcastNote && (
          <p role="status" className="lk-small" style={{ marginTop: 10, wordBreak: 'break-all' }}>
            {broadcastNote}{' '}
            <a href={`${EXPLORER}/tx/${broadcastNote.split('tx ')[1]?.split(' ')[0] ?? ''}`} target="_blank" rel="noreferrer" style={{ color: 'var(--lk-link)' }}>
              Open the tx in the explorer ↗
            </a>
          </p>
        )}
        {broadcastError && <p role="alert" className="lk-small" style={{ marginTop: 10, color: 'var(--lk-error)' }}>{broadcastError}</p>}
      </section>

      {/* Key file (Pattern C) — inside the member-tools fold (round 3). */}
      <details className="lk-fold" id="member-tools" open={toolsOpen} onToggle={(e) => setToolsOpen(e.currentTarget.open)}>
        <summary className="lk-fold__summary">
          <span>Member tools <span className="lk-muted">· key file &amp; no-QoreX member</span></span>
          <Tag kind="LIVE" title="The key file and the no-QoreX member run live in this browser — no server, no keys typed in." />
        </summary>
      <section className="lk-panel" id="b4-keyfile" aria-label="Key file">
        <div className="lk-panel__head">
          <h2>Key file — your decryption key</h2>
          <Tag kind="LIVE" title="The key is generated in this page with @qorechain/qoreseal (ML-KEM-1024) and never leaves it except as your encrypted download." />
        </div>
        <FactRows label="Key file facts" rows={[
          { label: 'Key', value: 'ML-KEM-1024 decryption key, generated in this page.' },
          { label: 'File', value: 'Encrypted key file (AES-256-GCM, PBKDF2 210,000 rounds).' },
          { label: 'Storage', value: 'Never stored on any server.' },
          { label: 'Recovery', value: 'Lose the file and the passphrase and the identity cannot be recovered.' },
        ]} />
        <label className="lk-small" style={{ display: 'block', marginTop: 12 }}>
          Key file passphrase (at least 8 characters):{' '}
          <input
            type="password"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            autoComplete="new-password"
            style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--lk-field-line)', background: 'var(--lk-field-bg)', color: 'inherit', minWidth: 220 }}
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
          <FactRows label="Browser identity" rows={[
            { label: 'Identity', value: <span className="lk-mono">{identity.cosmos}</span> },
            { label: 'EVM', value: <span className="lk-mono">{identity.evmAddress}</span> },
            { label: 'KEM public key hash', value: <span className="lk-mono" style={{ wordBreak: 'break-all' }}>{kemHash}</span> },
            ...(keyFile ? [{ label: 'Key file', value: (<span><span className="lk-mono">{keyFile.magic}</span>{' · '}created {keyFile.createdAt}</span>) }] : []),
          ]} />
        )}
        {identityNote && <p role="status" className="lk-small" style={{ marginTop: 10 }}>{identityNote}</p>}
        {identityError && <p role="alert" className="lk-small" style={{ marginTop: 10, color: 'var(--lk-error)' }}>{identityError}</p>}
      </section>

      {/* Member without QoreX (Pattern C, proven live 29 Nov 2026) */}
      <section className="lk-panel" id="b4-pattern-c" aria-label="Member without QoreX">
        <div className="lk-panel__head">
          <h2>Member without QoreX — this browser</h2>
          <Tag kind="LIVE" title="Proven live 29 Nov 2026: the Pattern C end-to-end passed on Diana with a fresh browser identity (Node half registered the key with PoP; the page registered the KEM card and approved request 0 on the throwaway B4 vault 0xb861803a…, same source as the production vault). In-page key registration was fixed 1 Dec 2026 (absolute Cosmos RPC URL) and is re-tested from the page." />
        </div>
        <FactRows label="Member without QoreX" rows={[
          { label: 'How', value: 'This page generates the ML-DSA-87 + ML-KEM-1024 keys, registers them with proof of possession, and approves on chain.' },
          { label: 'Funding', value: 'The account must be funded first — registration answers “account does not exist” until then.' },
          { label: 'Status', value: 'Proven live 29 Nov 2026 on Diana (fresh browser identity, throwaway B4 vault).' },
        ]} />
        <p className="lk-small" style={{ marginTop: 10 }}>
          Get test QOR: <a href="https://dashboard.qorechain.io/faucet" target="_blank" rel="noreferrer">dashboard faucet ↗</a> (100 QOR per claim, sign-in required).
        </p>
        <label className="lk-small" style={{ display: 'block', marginTop: 12 }}>
          Vault:{' '}
          <input
            type="text"
            value={cVault}
            onChange={(e) => setCVault(e.target.value)}
            aria-label="Vault address"
            style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--lk-field-line)', background: 'var(--lk-field-bg)', color: 'inherit', width: '100%', maxWidth: 480, minWidth: 0, fontFamily: 'ui-monospace, Menlo, monospace', boxSizing: 'border-box' }}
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
              style={{ width: 70, padding: '8px 10px', borderRadius: 8, border: '1px solid var(--lk-field-line)', background: 'var(--lk-field-bg)', color: 'inherit' }}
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
              style={{ width: 70, padding: '8px 10px', borderRadius: 8, border: '1px solid var(--lk-field-line)', background: 'var(--lk-field-bg)', color: 'inherit' }}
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
            <a href={`${EXPLORER}/tx/${cNote.split('tx ')[1]?.split(' ')[0] ?? ''}`} target="_blank" rel="noreferrer" style={{ color: 'var(--lk-link)' }}>
              Open the tx in the explorer ↗
            </a>
          </p>
        )}
        {cError && <p role="alert" className="lk-small" style={{ marginTop: 10, color: 'var(--lk-error)' }}>{cError}</p>}
      </section>
      </details>
    </>
  );
}
