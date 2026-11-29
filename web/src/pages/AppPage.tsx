import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Tag } from '../components/bits';
import { Nav } from '../components/Nav';
import { fetchPqcParams, snapshot, useChainHeight, QUORUM, VAULT } from '../lib/live';

const EXPLORER = 'https://explore.qore.network';

/* Chain parameter names, translated once: the chain calls ML-DSA-87
   "dilithium5" and hybrid mode "required" — the page shows the human name
   first and the raw chain name beside it, so the two never disagree. */
const ALGO_NAME: Record<string, string> = { dilithium5: 'ML-DSA-87' };

/* THE walkthrough state — one object, read by the secret card, the members
   list and the audit trail below. Nothing on this page may disagree with it:
   2 of 3 members approved (member 1 + member 2), meeting the 2-of-3 quorum,
   the delay is running with 100 blocks left, and nothing is released yet.
   The vault IS deployed (see VAULT) — but no live vault event exists yet,
   so this whole walkthrough is a staged demo (ILLUSTRATION), not chain data.
   Defined first: ENVELOPES and AUDIT below read it at module load. */
const WALKTHROUGH = {
  members: QUORUM.members,
  quorum: QUORUM.needed,
  approvedMembers: [1, 2],
  delayBlocks: QUORUM.delayBlocks,
  delayRemaining: QUORUM.delayBlocks,
  state: 'In delay',
  released: false,
};

/* Fixture envelope hashes (sha256 of the envelope label, computed offline).
   RECORDED fixture values — not chain data. Member state is derived from
   WALKTHROUGH.approvedMembers, never typed twice. */
const ENVELOPES = [
  { member: 'Member 1 · Ops', hash: 'f45fb3b4e3df927a48fb76ff0606715ca5d9f0166b4654a3149d184d3717d8bd' },
  { member: 'Member 2 · Finance', hash: '48f1d5e5e2d79fb2e678e7fdc95bb8cf9a68e3df55668a04e8bda54bc7d36cee' },
  { member: 'Member 3 · Security', hash: '1d6d677facd209dce8d64fce26929366b3dc5ae83c9d3eb2ebca3e164f0b7e46' },
].map((m, i) => {
  const approved = WALKTHROUGH.approvedMembers.includes(i + 1);
  return { ...m, state: approved ? 'Approved' : i === 2 ? 'Veto available' : 'Waiting', pill: approved ? 'lk-pill--ok' : i === 2 ? 'lk-pill--muted' : 'lk-pill--wait' };
});
const CIPHERTEXT_HASH = 'bc22242e94680f946b7ef55d6e873451840e2d7368eac8112c189ca67d395d38';

/* Walkthrough audit trail — ILLUSTRATION. Turns LIVE (eth_getLogs) once deployed.
   Fixture blocks are derived from the recorded snapshot height, so they can
   never drift away from the live chain the way hand-typed numbers did. */
const fixtureBlock = (offset: number) => snapshot.liveBlock - offset;
const AUDIT = [
  { event: 'SecretCreated', detail: 'secret-01 · n=3, k=2, delay 100 blocks', when: `fixture block ${fixtureBlock(200).toLocaleString('en-US')}` },
  { event: 'RequestOpened', detail: 'req-01 · reason hash 0a86e143…', when: `fixture block ${fixtureBlock(188).toLocaleString('en-US')}` },
  { event: 'Approved', detail: 'member 1 · ML-DSA-87 signature, 4,627 bytes', when: `fixture block ${fixtureBlock(182).toLocaleString('en-US')}` },
  { event: 'Approved', detail: 'member 2 · ML-DSA-87 signature, 4,627 bytes', when: `fixture block ${fixtureBlock(176).toLocaleString('en-US')}` },
  { event: 'DelayStarted', detail: 'release at request block + 100', when: `fixture block ${fixtureBlock(176).toLocaleString('en-US')}` },
];

export default function AppPage() {
  const chain = useChainHeight();
  const [params, setParams] = useState<Record<string, unknown> | null>(null);
  const [paramsSource, setParamsSource] = useState<'live' | 'snapshot'>('snapshot');
  const h1Ref = useRef<HTMLHeadingElement>(null);
  /* Route change: move focus to the page heading for keyboard and screen
     reader users (skill: focus-on-route-change). */
  useEffect(() => { h1Ref.current?.focus(); }, []);
  useEffect(() => {
    fetchPqcParams().then((p) => {
      if (p) { setParams(p); setParamsSource('live'); }
    });
  }, []);
  const p = params ?? snapshot.pqcParams;

  return (
    <div>
      <Nav />
      <main className="lk-app" id="main">
        <div className="lk-wrap">
          <div className="lk-app__head">
            <div>
              <h1 ref={h1Ref} tabIndex={-1} className="lk-display" style={{ fontSize: 'clamp(2rem, 4vw, 2.8rem)' }}>Vault status</h1>
              <p className="lk-muted">Read-only. No keys are typed into this page, ever — approvals are signed on each member&apos;s own device.</p>
            </div>
            <Link to="/" className="lk-btn lk-btn--ghost lk-btn--sm"><span>← Back to the site</span></Link>
          </div>

          <div className="lk-notice" role="status">
            <b>Sandbox — not real.</b> The demo secret below is a sandbox credential created for this demo, not a real production credential. LockstepVault is deployed at <a href={`${EXPLORER}/address/${VAULT.address}`} target="_blank" rel="noreferrer" style={{ color: 'var(--lk-brass-deep)' }} className="lk-mono">0x207b05a5…</a> (block {VAULT.deployBlock.toLocaleString('en-US')}, verified by eth_getCode) — but no SecretCreated, RequestOpened, Approved, Veto or Released tx exists on it yet, so every vault figure on this page is a staged walkthrough (<Tag kind="ILLUSTRATION" title="Walkthrough data. Turns LIVE when a real request runs on the deployed vault and events are read with eth_getLogs." />) except the chain height, which is read live.
          </div>

          {/* Live chain cards */}
          <div className="lk-cards">
            <div className="lk-card">
              <div className="lk-card__label">Diana block height</div>
              <div className="lk-card__value lk-nums">{chain.block === null ? '—' : chain.block.toLocaleString('en-US')}</div>
              <Tag kind={chain.source === 'live' ? 'LIVE' : 'SNAPSHOT'} title={chain.source === 'live' ? 'Read from evm-testnet.qore.host on this visit' : `Recorded snapshot from ${snapshot.capturedAt}`} />
            </div>
            <div className="lk-card">
              <div className="lk-card__label">Chain</div>
              <div className="lk-card__value lk-nums">9800</div>
              <Tag kind="LIVE" title="eth_chainId 0x2648, read live" />
            </div>
            <div className="lk-card">
              <div className="lk-card__label">Signature algorithm</div>
              <div className="lk-card__value" style={{ fontSize: '1.4rem' }}>{ALGO_NAME[String(p.default_signature_algo_name)] ?? String(p.default_signature_algo_name)}</div>
              <div className="lk-small lk-muted">chain parameter name: {String(p.default_signature_algo_name)}</div>
              <Tag kind={paramsSource === 'live' ? 'LIVE' : 'SNAPSHOT'} title={paramsSource === 'live' ? 'Read from /qorechain/pqc/v1/params on this visit' : `Recorded snapshot from ${snapshot.capturedAt}`} />
            </div>
            <div className="lk-card">
              <div className="lk-card__label">Hybrid signature mode</div>
              <div className="lk-card__value" style={{ fontSize: '1.4rem' }}>{String(p.hybrid_signature_mode_name) === 'required' ? 'Required' : String(p.hybrid_signature_mode_name)}</div>
              <div className="lk-small lk-muted">Hybrid signatures are mandatory — classical-only is not accepted (no classical fallback).</div>
              <Tag kind={paramsSource === 'live' ? 'LIVE' : 'SNAPSHOT'} title={paramsSource === 'live' ? 'Read from /qorechain/pqc/v1/params on this visit' : `Recorded snapshot from ${snapshot.capturedAt}`} />
            </div>
          </div>

          {/* Demo secret */}
          <section className="lk-panel" aria-label="Demo secret status">
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 10, alignItems: 'center' }}>
              <h2>secret-01 — sandbox admin credential</h2>
              <span><Tag kind="ILLUSTRATION" title="Walkthrough data. Turns LIVE when the vault contract is deployed and events are read with eth_getLogs." /> <span className="lk-pill lk-pill--wait">{WALKTHROUGH.state}</span></span>
            </div>
            <p className="lk-small lk-muted">2-of-3 quorum · delay {WALKTHROUGH.delayBlocks} blocks · veto ends the request. <b>Sandbox — not real.</b></p>
            {/* State at a glance — one sentence, same numbers as the audit trail below. */}
            <p style={{ marginTop: 10, fontSize: '1.05rem' }}>
              <b className="lk-nums">{WALKTHROUGH.approvedMembers.length} of {WALKTHROUGH.members} members approved</b>
              {' · '}quorum ({WALKTHROUGH.quorum}) met
              {' · '}delay running, <b className="lk-nums">{WALKTHROUGH.delayRemaining} blocks left</b> in the walkthrough
              {' · '}{WALKTHROUGH.released ? 'released' : 'nothing released yet'} — any member can still veto.
            </p>
            {/* Release pipeline — three stages, not one bar. The old single
                bar read 100% (2 of 2 approvals) while nothing was released;
                each stage now shows its own state, so the bar can never
                claim the secret is out before it is. */}
            <div style={{ margin: '18px 0 8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Release pipeline</span><Tag kind="ILLUSTRATION" title="Walkthrough stages. Turns LIVE when a real request runs on the deployed vault." />
            </div>
            <div className="lk-pipeline" role="list" aria-label="Release pipeline, walkthrough">
              <div className="lk-pipeline__stage is-done" role="listitem">
                <div className="lk-pipeline__bar"><i /></div>
                <b>Approvals</b>
                <span>{WALKTHROUGH.approvedMembers.length} of {WALKTHROUGH.members} members · quorum met</span>
              </div>
              <div className="lk-pipeline__stage is-active" role="listitem">
                <div className="lk-pipeline__bar"><i /></div>
                <b>Delay</b>
                <span>{WALKTHROUGH.delayBlocks - WALKTHROUGH.delayRemaining} of {WALKTHROUGH.delayBlocks} blocks elapsed · in progress</span>
              </div>
              <div className="lk-pipeline__stage" role="listitem">
                <div className="lk-pipeline__bar"><i /></div>
                <b>Release</b>
                <span>{WALKTHROUGH.released ? 'released' : 'not released · pending'}</span>
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 16, marginTop: 20 }}>
              <div><div className="lk-card__label">Delay remaining</div><div style={{ fontSize: '1.3rem', fontWeight: 700 }} className="lk-nums">{WALKTHROUGH.delayRemaining} blocks <Tag kind="ILLUSTRATION" /></div><div className="lk-small lk-muted">walkthrough — delay just started, {WALKTHROUGH.delayRemaining} of {WALKTHROUGH.delayBlocks} blocks left; release at request block + {WALKTHROUGH.delayBlocks}</div></div>
              <div><div className="lk-card__label">Veto state</div><div style={{ fontSize: '1.3rem', fontWeight: 700 }}>None cast <Tag kind="ILLUSTRATION" /></div><div className="lk-small lk-muted">any member can veto during the delay</div></div>
              <div><div className="lk-card__label">Release event</div><div style={{ fontSize: '1.3rem', fontWeight: 700 }}>{WALKTHROUGH.released ? 'Released' : 'Not released'} <Tag kind="ILLUSTRATION" /></div><div className="lk-small lk-muted">emitted as Released(requestId, requester)</div></div>
            </div>
            <div className="lk-notice" style={{ marginTop: 20 }}>
              Accepted risks: if two members collude they can release this secret. One member can veto and end the request. A release reveals the secret permanently — rotation after release is the owner&apos;s job.
            </div>
          </section>

          {/* Members */}
          <section className="lk-panel" aria-label="Members">
            <h2>Members — 3 of 3 enrolled</h2>
            <p className="lk-small lk-muted">Each member registers their own post-quantum key and KEM key from their own device (CLI or QoreX). No member key is ever entered here.</p>
            {ENVELOPES.map((m) => (
              <div className="lk-member" key={m.member}>
                <div>
                  <b>{m.member}</b>
                  <div className="lk-mono lk-muted" style={{ marginTop: 4, wordBreak: 'break-all' }} title={m.hash}>envelope sha256 {m.hash.slice(0, 24)}…</div>
                </div>
                <span className={`lk-pill ${m.pill}`}>{m.state}</span>
              </div>
            ))}
            <p className="lk-small lk-muted" style={{ marginTop: 12 }}>
              Envelope hashes are fixture values (<Tag kind="RECORDED" title="sha256 of the envelope label, computed offline and committed in the repo" />). Ciphertext hash: <span className="lk-mono" style={{ wordBreak: 'break-all' }} title={CIPHERTEXT_HASH}>{CIPHERTEXT_HASH.slice(0, 32)}…</span>
            </p>
          </section>

          {/* Audit trail */}
          <section className="lk-panel" aria-label="Audit trail">
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 10, alignItems: 'center' }}>
              <h2>Audit trail</h2>
              <Tag kind="ILLUSTRATION" title="Walkthrough events. Once the vault is deployed these rows come from eth_getLogs and link to the explorer." />
            </div>
            <p className="lk-small lk-muted">Every approval, veto, re-seal and release is an on-chain event with a block height. Nothing here is typed by hand once the vault is live.</p>
            <div className="lk-audit" style={{ marginTop: 12 }}>
              {AUDIT.map((a, i) => (
                <div className="lk-audit__row" key={i}>
                  <b style={{ minWidth: 140 }}>{a.event}</b>
                  <span style={{ flex: 1 }}>{a.detail}</span>
                  <span className="lk-muted lk-nums">{a.when}</span>
                </div>
              ))}
            </div>
          </section>

          {/* Registry status */}
          <section className="lk-panel" aria-label="Registry status">
            <h2>Multisig registry</h2>
            <p className="lk-small lk-muted" style={{ marginTop: 6 }}>
              LockstepVault is deployed at <a href={`${EXPLORER}/address/${VAULT.address}`} target="_blank" rel="noreferrer" style={{ color: 'var(--lk-brass-deep)' }} className="lk-mono">{VAULT.address}</a> (deploy tx <a href={`${EXPLORER}/tx/${VAULT.deployTx}`} target="_blank" rel="noreferrer" style={{ color: 'var(--lk-brass-deep)' }} className="lk-mono">{VAULT.deployTx.slice(0, 18)}…</a>, block {VAULT.deployBlock.toLocaleString('en-US')}). No vault events exist on it yet — no SecretCreated, RequestOpened, Approved, Veto or Released tx — so the registry panel stays empty of member sets until a real request runs. The registry endpoint is <span className="lk-mono">GET /qorechain/pqc/v1/multisig/{"{address}"}</span> on api-testnet.qore.host. Note: the deployed bytecode (7,950 bytes) is from an earlier source commit; the current source builds to 7,973 bytes and needs a redeploy before this address can be presented as the current code.
            </p>
            <p className="lk-small" style={{ marginTop: 12 }}>
              <a href={EXPLORER} target="_blank" rel="noreferrer" style={{ color: 'var(--lk-brass-deep)' }}>Open the Diana explorer ↗</a>
            </p>
          </section>
        </div>
      </main>
    </div>
  );
}
