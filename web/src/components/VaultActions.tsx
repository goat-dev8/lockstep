/**
 * Vault actions — create / request / release, from the connected wallet.
 *
 * This is the fix for the outside-user simulation finding F1: the site was
 * a read-only showcase — no stranger could create a vault, open a request
 * or release one from it, and the only next step after a QoreX signature
 * was a `node relay-vault.mjs …` command that reads the deployer's seed
 * from disk. These three calls need no PQ signature at all (createSecret,
 * request and release are plain EVM transactions), so the connected wallet
 * sends them directly and pays the gas. Approvals, vetoes and re-seals
 * still need a member's ML-DSA-87 signature — those live in B4Panels,
 * where QoreX signs and this same broadcast path sends them.
 *
 * Honesty rules for this panel:
 * - A created secret is only openable if its shares were really sealed.
 *   The form's placeholder hashes (random bytes32) make a real on-chain
 *   secret whose lifecycle can be exercised end to end — request, approve,
 *   veto, release — but nobody can decrypt it. The copy says so, and a
 *   real sealed secret still comes from the CLI.
 * - No key is ever typed into this page. The wallet signs/sends; the page
 *   only builds calldata.
 * - Every action reports its tx hash with an explorer link, or the
 *   wallet/chain error in words. Nothing claims to be on chain before the
 *   receipt lands.
 */
import { useState } from 'react';
import { getAddress } from 'ethers';
import { FactRows, Tag } from './bits';
import { VAULT } from '../lib/live';
import type { Eip1193Provider, LiveSecret } from '../lib/wallet';

const EXPLORER = 'https://explore.qore.network';

async function loadBrowserWallet() {
  return import('../lib/browserWallet');
}

function isAddress(v: string): boolean {
  try {
    getAddress(v);
    return true;
  } catch {
    return false;
  }
}

export function VaultActions({
  address,
  provider,
  onDiana,
  chainBlock,
  liveSecrets,
  onAction,
}: {
  address: string | null;
  provider: Eip1193Provider | null;
  onDiana: boolean;
  chainBlock: number | null;
  liveSecrets: Record<string, LiveSecret>;
  /** Called with the tx hash when an action lands on chain — the /app flow
      stepper marks step 4 done only on a real tx. */
  onAction?: (txHash: string) => void;
}) {
  const firstSecret = Object.entries(liveSecrets)[0];
  const liveDelay = firstSecret ? firstSecret[1].delayBlocks : 10;

  /* --- create secret --- */
  const [m1, setM1] = useState('');
  const [m2, setM2] = useState('');
  const [m3, setM3] = useState('');
  const [k, setK] = useState('2');
  const [delay, setDelay] = useState(String(liveDelay));
  const [secretId, setSecretId] = useState('');
  const [ciphertextHash, setCiphertextHash] = useState('');
  const [shareCommits, setShareCommits] = useState<string[]>(['', '', '']);

  /* --- open request --- */
  const [reqSecretId, setReqSecretId] = useState('');
  const [reasonHash, setReasonHash] = useState('');

  /* --- release --- */
  const [releaseId, setReleaseId] = useState('');

  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canSend = !!address && !!provider && onDiana;

  function prefillFromAddress() {
    if (address) setM1(address);
  }

  async function doPlaceholders() {
    const { randomBytes32 } = await loadBrowserWallet();
    setSecretId(randomBytes32());
    setCiphertextHash(randomBytes32());
    setShareCommits([randomBytes32(), randomBytes32(), randomBytes32()]);
  }

  async function doCreate() {
    if (!address || !provider) return;
    const members = [m1.trim(), m2.trim(), m3.trim()];
    if (members.some((m) => !isAddress(m))) {
      setError('Enter three valid member addresses (0x…).');
      return;
    }
    if (new Set(members.map((m) => m.toLowerCase())).size !== 3) {
      setError('The three members must be different addresses.');
      return;
    }
    const kk = Number(k);
    if (!Number.isInteger(kk) || kk < 1 || kk > 3) {
      setError('Quorum k must be 1, 2 or 3 for a 3-member secret.');
      return;
    }
    const delayBlocks = Number(delay);
    if (!Number.isInteger(delayBlocks) || delayBlocks < 1 || delayBlocks > 17280) {
      setError('Delay must be between 1 and 17,280 blocks.');
      return;
    }
    if (!/^0x[0-9a-fA-F]{64}$/.test(secretId.trim()) || !/^0x[0-9a-fA-F]{64}$/.test(ciphertextHash.trim()) || shareCommits.some((s) => !/^0x[0-9a-fA-F]{64}$/.test(s.trim()))) {
      setError('Secret id, ciphertext hash and the three share commits must each be 0x + 64 hex characters — use “Fill demo placeholders” to generate them.');
      return;
    }
    setBusy('create');
    setError(null);
    setNote(null);
    try {
      const { createSecretViaWallet } = await loadBrowserWallet();
      const { txHash, blockNumber } = await createSecretViaWallet(provider, address, VAULT.address, {
        secretId: secretId.trim(),
        members: members.map((m) => getAddress(m)),
        k: kk,
        delayBlocks,
        shareCommits: shareCommits.map((s) => s.trim()),
        ciphertextHash: ciphertextHash.trim(),
      });
      setNote(`Secret created on chain: tx ${txHash} · block ${blockNumber}. Its id is ${secretId.trim()} — open a request for it below.`);
      onAction?.(txHash);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Create failed.');
    } finally {
      setBusy(null);
    }
  }

  async function doRequest() {
    if (!address || !provider) return;
    const sid = (reqSecretId.trim() || firstSecret?.[0] || '');
    if (!/^0x[0-9a-fA-F]{64}$/.test(sid)) {
      setError('Enter the secret id (0x + 64 hex) — or leave it blank to use the live secret above.');
      return;
    }
    const secret = liveSecrets[sid.toLowerCase()] ?? liveSecrets[Object.keys(liveSecrets).find((id) => id.toLowerCase() === sid.toLowerCase()) ?? ''];
    const delayBlocks = secret?.delayBlocks ?? liveDelay;
    if (chainBlock === null) {
      setError('The live block height has not loaded yet — wait a moment and try again.');
      return;
    }
    if (!/^0x[0-9a-fA-F]{64}$/.test(reasonHash.trim())) {
      setError('Enter a reason hash (0x + 64 hex) — use “Random reason hash” to generate one.');
      return;
    }
    setBusy('request');
    setError(null);
    setNote(null);
    try {
      const { openRequestViaWallet } = await loadBrowserWallet();
      const { txHash, blockNumber } = await openRequestViaWallet(provider, address, VAULT.address, {
        secretId: sid,
        requester: address,
        reasonHash: reasonHash.trim(),
        // The request must outlive the delay AND the whole multi-wallet
        // ceremony (2 approvals + 2 re-seals + release, with wallet
        // switches). At ~1.4 s/block the old +100-block margin (~2.5 min)
        // expired mid-ceremony twice live (#13/#14): approvals alone took
        // ~84 blocks through the browser, leaving 26 for both re-seals.
        // +600 blocks (~14 min) still sits far under the vault's
        // MAX_EXPIRY_BLOCKS (17280) and fits a human ceremony.
        expiryBlock: chainBlock + delayBlocks + 600,
      });
      setNote(`Request opened on chain: tx ${txHash} · block ${blockNumber}. Members can now approve it (QoreX panel below) — or veto it once it enters delay.`);
      onAction?.(txHash);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request failed.');
    } finally {
      setBusy(null);
    }
  }

  async function doRelease() {
    if (!address || !provider) return;
    const requestId = Number(releaseId);
    if (!Number.isInteger(requestId) || requestId < 0) {
      setError('Enter the request id to release (a whole number).');
      return;
    }
    setBusy('release');
    setError(null);
    setNote(null);
    try {
      const { releaseViaWallet } = await loadBrowserWallet();
      const { txHash, blockNumber } = await releaseViaWallet(provider, address, VAULT.address, requestId);
      setNote(`Request #${requestId} released on chain: tx ${txHash} · block ${blockNumber}.`);
      onAction?.(txHash);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Release failed. It only succeeds after the delay, once k re-seals are committed.');
    } finally {
      setBusy(null);
    }
  }

  /* One clean field: label above the input, 48px tall, full width. */
  const inputStyle = {
    padding: '12px',
    minHeight: 48,
    borderRadius: 8,
    border: '1px solid var(--lk-line)',
    background: 'var(--lk-surface)',
    color: 'inherit',
    width: '100%',
    fontSize: '1rem',
    fontFamily: 'ui-monospace, Menlo, monospace',
    boxSizing: 'border-box' as const,
  };

  return (
    <section className="lk-panel" id="vault-actions" aria-label="Vault actions">
      <div className="lk-panel__head">
        <h2>Do something real — create, request, release</h2>
        <Tag kind="LIVE" title="These buttons send real transactions from your connected wallet to the deployed vault. No key is ever typed into this page." />
      </div>
      <p className="lk-panel__lead">Create, request, release — all from this page.</p>
      <FactRows label="Vault action facts" rows={[
        { label: 'Broadcast', value: 'Your wallet sends the transaction and pays the gas.' },
        { label: 'Demo placeholders', value: 'Random hashes make a real on-chain secret you can run end to end — but nobody can decrypt it. A real sealed secret comes from the CLI.' },
        { label: 'Delay', value: `The live secret’s delay is ${liveDelay} blocks. New secrets default to it.` },
        { label: 'Approvals', value: 'Approvals, vetoes and re-seals need a member’s ML-DSA-87 signature — in the QoreX panel below.' },
      ]} />
      {!canSend && (
        <p className="lk-small lk-muted" style={{ marginTop: 10 }}>
          {!address ? 'Connect a wallet above to use these actions.' : !provider ? 'No wallet provider is connected.' : 'Switch the connected wallet to Diana (9800) above first.'}
        </p>
      )}

      {/* Create a secret */}
      <h3 style={{ marginTop: 18 }}>1 · Create a secret</h3>
      <div className="lk-form" style={{ marginTop: 8 }}>
        {[['Member 1 address', m1, setM1], ['Member 2 address', m2, setM2], ['Member 3 address', m3, setM3]].map(([label, value, set]) => (
          <label key={label as string} className="lk-field">
            <span className="lk-field__label">{label as string}</span>
            <input type="text" value={value as string} onChange={(e) => (set as (v: string) => void)(e.target.value)} placeholder="0x…" aria-label={label as string} style={inputStyle} />
          </label>
        ))}
        <div className="lk-fieldrow">
          <label className="lk-field">
            <span className="lk-field__label">Quorum k — members needed</span>
            <input type="text" inputMode="numeric" value={k} onChange={(e) => setK(e.target.value)} aria-label="Quorum k" style={inputStyle} />
          </label>
          <label className="lk-field">
            <span className="lk-field__label">Delay — blocks before release</span>
            <input type="text" inputMode="numeric" value={delay} onChange={(e) => setDelay(e.target.value)} aria-label="Delay in blocks" style={inputStyle} />
          </label>
        </div>
        <label className="lk-field">
          <span className="lk-field__label">Secret id</span>
          <input type="text" value={secretId} onChange={(e) => setSecretId(e.target.value)} placeholder="0x… (64 hex)" aria-label="Secret id" style={inputStyle} />
        </label>
        <label className="lk-field">
          <span className="lk-field__label">Ciphertext hash</span>
          <input type="text" value={ciphertextHash} onChange={(e) => setCiphertextHash(e.target.value)} placeholder="0x… (64 hex)" aria-label="Ciphertext hash" style={inputStyle} />
        </label>
        {shareCommits.map((s, i) => (
          <label key={i} className="lk-field">
            <span className="lk-field__label">Share commit {i + 1}</span>
            <input type="text" value={s} onChange={(e) => setShareCommits((prev) => prev.map((v, j) => (j === i ? e.target.value : v)))} placeholder="0x… (64 hex)" aria-label={`Share commit ${i + 1}`} style={inputStyle} />
          </label>
        ))}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
        <button type="button" className="lk-btn lk-btn--ghost" onClick={prefillFromAddress} disabled={!address}>
          <span>Use my address as member 1</span>
        </button>
        <button type="button" className="lk-btn lk-btn--ghost" onClick={() => void doPlaceholders()}>
          <span>Fill demo placeholders</span>
        </button>
        <button type="button" className="lk-btn lk-btn--primary" onClick={() => void doCreate()} disabled={!canSend || busy !== null}>
          <span>{busy === 'create' ? 'Creating…' : 'Create secret on chain'}</span>
        </button>
      </div>

      {/* Open a request */}
      <h3 style={{ marginTop: 22 }}>2 · Open a request</h3>
      <div className="lk-form" style={{ marginTop: 8 }}>
        <label className="lk-field">
          <span className="lk-field__label">Secret id</span>
          <input type="text" value={reqSecretId} onChange={(e) => setReqSecretId(e.target.value)} placeholder={firstSecret ? `${firstSecret[0].slice(0, 18)}… (the live secret)` : '0x… (64 hex)'} aria-label="Secret id to request" style={inputStyle} />
        </label>
        <label className="lk-field">
          <span className="lk-field__label">Reason hash</span>
          <input type="text" value={reasonHash} onChange={(e) => setReasonHash(e.target.value)} placeholder="0x… (64 hex)" aria-label="Reason hash" style={inputStyle} />
        </label>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
        <button
          type="button"
          className="lk-btn lk-btn--ghost"
          onClick={async () => {
            const { randomBytes32 } = await loadBrowserWallet();
            setReasonHash(randomBytes32());
          }}
        >
          <span>Random reason hash</span>
        </button>
        <button type="button" className="lk-btn lk-btn--primary" onClick={() => void doRequest()} disabled={!canSend || busy !== null}>
          <span>{busy === 'request' ? 'Opening…' : 'Open request on chain'}</span>
        </button>
      </div>
      <FactRows label="Request expiry" rows={[
        { label: 'Expiry', value: 'Live block + delay + 600 blocks (~14 min) — the request must outlive the delay and the whole approval + re-seal ceremony, or the vault refuses it.' },
      ]} />

      {/* Release */}
      <h3 style={{ marginTop: 22 }}>3 · Release a request</h3>
      <FactRows label="Release rule" rows={[
        { label: 'Release rule', value: 'Anyone may release — only after the delay and k re-seals. The vault enforces both on chain.' },
      ]} />
      <div className="lk-form" style={{ marginTop: 8 }}>
        <label className="lk-field">
          <span className="lk-field__label">Request id</span>
          <input type="text" inputMode="numeric" value={releaseId} onChange={(e) => setReleaseId(e.target.value)} placeholder="e.g. 10" aria-label="Request id to release" style={inputStyle} />
        </label>
        <button type="button" className="lk-btn lk-btn--primary" onClick={() => void doRelease()} disabled={!canSend || busy !== null}>
          <span>{busy === 'release' ? 'Releasing…' : 'Release on chain'}</span>
        </button>
      </div>

      {note && (
        <p role="status" className="lk-small" style={{ marginTop: 12, wordBreak: 'break-all' }}>
          {note}{' '}
          <a href={`${EXPLORER}/tx/${note.split('tx ')[1]?.split(' ')[0] ?? ''}`} target="_blank" rel="noreferrer" style={{ color: 'var(--lk-brass-deep)' }}>
            Open the tx in the explorer ↗
          </a>
        </p>
      )}
      {error && <p role="alert" className="lk-small" style={{ marginTop: 12, color: 'var(--lk-red)' }}>{error}</p>}
    </section>
  );
}
