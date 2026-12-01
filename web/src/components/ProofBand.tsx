/**
 * The proof band — the dark vault-room strip under the flow stepper.
 *
 * Every number here is read live on this visit (vault state + eth_getLogs),
 * tagged LIVE with the read time. Nothing is rendered from a fixture: while
 * the reads are still loading the counters show "—" and say so. The tx
 * chips are the latest real vault events — copyable, each linking to its
 * transaction in the Diana explorer.
 */
import { useState } from 'react';
import { Tag } from './bits';
import { VaultDial } from './VaultDial';
import { VAULT } from '../lib/live';
import { EXPLORER_TX, type VaultEvent } from '../lib/vaultEvents';
import type { VaultState } from '../lib/wallet';

export interface ProofBandProps {
  vault: VaultState | null;
  events: VaultEvent[];
  eventsStatus: 'loading' | 'live' | 'error';
  eventsFetchedAt: string | null;
}

/** The latest N events, newest first. Pure — unit-tested in proof.test.ts. */
export function latestEvents(events: VaultEvent[], n = 3): VaultEvent[] {
  return [...events].slice(-n).reverse();
}

function shortHash(hash: string): string {
  return `${hash.slice(0, 10)}…`;
}

export function ProofBand({ vault, events, eventsStatus, eventsFetchedAt }: ProofBandProps) {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = async (hash: string) => {
    try {
      await navigator.clipboard.writeText(hash);
      setCopied(hash);
      window.setTimeout(() => setCopied((c) => (c === hash ? null : c)), 1500);
    } catch {
      /* Clipboard unavailable — the explorer link next to the chip still works. */
    }
  };
  const counts = vault
    ? {
        requests: vault.requestCount,
        released: vault.requests.filter((r) => r.statusName === 'RELEASED').length,
        vetoed: vault.requests.filter((r) => r.statusName === 'VETOED').length,
        delay: vault.requests.filter((r) => r.statusName === 'DELAY').length,
      }
    : null;
  const live = eventsStatus === 'live';
  const readTime = eventsFetchedAt ? new Date(eventsFetchedAt).toLocaleTimeString('en-GB') : null;
  return (
    <section className="lk-proofband" id="proof-band" aria-label="Live proof from the vault" data-dark>
      <VaultDial className="lk-proofband__dial" />
      <div className="lk-proofband__in">
        <div className="lk-proofband__head">
          <h2>Proof on chain</h2>
          {live ? (
            <Tag kind="LIVE" title={`Vault state and ${events.length} events read live on this visit${readTime ? ` — read ${readTime}` : ''}`} />
          ) : (
            <Tag kind="SNAPSHOT" title="Live read pending — counters below stay blank until the chain answers" />
          )}
        </div>
        <p className="lk-proofband__lead">
          {counts
            ? `${counts.requests} requests, ${live ? events.length : '—'} events since deploy block ${VAULT.deployBlock.toLocaleString('en-US')}.`
            : 'Reading the vault from Diana…'}
        </p>
        <div className="lk-proofband__nums">
          <div className="lk-proofband__num">
            <span className="lk-proofband__value lk-nums">{counts ? counts.requests : '—'}</span>
            <span className="lk-proofband__label">Requests on chain</span>
          </div>
          <div className="lk-proofband__num">
            <span className="lk-proofband__value lk-nums">{live ? events.length : '—'}</span>
            <span className="lk-proofband__label">Events since deploy</span>
          </div>
          <div className="lk-proofband__num">
            <span className="lk-proofband__value lk-nums">{counts ? counts.released : '—'}</span>
            <span className="lk-proofband__label">Released</span>
          </div>
          <div className="lk-proofband__num">
            <span className="lk-proofband__value lk-nums">{counts ? counts.vetoed : '—'}</span>
            <span className="lk-proofband__label">Vetoed</span>
          </div>
          <div className="lk-proofband__num">
            <span className="lk-proofband__value lk-nums">{counts ? counts.delay : '—'}</span>
            <span className="lk-proofband__label">In delay</span>
          </div>
        </div>
        <div className="lk-proofband__txs">
          <span className="lk-proofband__txs-label">Latest on chain</span>
          {live && latestEvents(events, 3).map((e) => (
            <span className="lk-txchip" key={`${e.txHash}-${e.logIndex}`}>
              <span className="lk-txchip__name">{e.name}</span>
              <span className="lk-txchip__detail">{e.detail}</span>
              <button
                type="button"
                className="lk-txchip__copy lk-mono"
                onClick={() => void copy(e.txHash)}
                title={`Copy full tx hash ${e.txHash}`}
                aria-label={`Copy transaction hash for ${e.name}`}
              >
                {copied === e.txHash ? 'Copied' : `tx ${shortHash(e.txHash)}`}
              </button>
              <a href={`${EXPLORER_TX}${e.txHash}`} target="_blank" rel="noreferrer" className="lk-txchip__link" aria-label={`Open ${e.name} transaction in the explorer`}>
                ↗
              </a>
            </span>
          ))}
          {!live && <span className="lk-proofband__txs-empty">Latest transactions appear here once the chain read lands.</span>}
        </div>
        <p className="lk-proofband__foot">
          Vault deployed{' '}
          <a href={`${EXPLORER_TX}${VAULT.deployTx}`} target="_blank" rel="noreferrer" className="lk-mono">
            tx {shortHash(VAULT.deployTx)} ↗
          </a>{' '}
          · block {VAULT.deployBlock.toLocaleString('en-US')} · 9,179 bytes, byte-identical to source
          {readTime ? ` · read ${readTime}` : ''}.
        </p>
      </div>
    </section>
  );
}
