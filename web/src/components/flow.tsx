/**
 * The vault ritual, as the /app flow stepper.
 *
 * Lockstep's ritual is Seal → Request → Approve → Delay → Release, but the
 * visitor's journey through THIS page is four steps: connect a wallet, read
 * the live vault state, check membership, do something real. Each step is a
 * tumbler on a brass rail: it fills only when its condition is really true
 * on this visit — never on a schedule, never from a fixture.
 *
 * The step labels are the exact strings the e2e suite asserts on
 * ("1 · Connect QoreX" … "4 · Do something real"); the label is the whole
 * text of its anchor, so getByText(..., { exact: true }) keeps matching.
 * State chips ("Done" / "Your turn" / "Next") are siblings of the anchor,
 * never inside it.
 */
import { useReducedMotion } from 'framer-motion';
import type { CSSProperties } from 'react';

export type FlowStepState = 'done' | 'current' | 'next';

export interface FlowInput {
  /** A wallet address is connected. */
  connected: boolean;
  /** nextRequestId + getRequest + getSecret have read live from the vault. */
  vaultLoaded: boolean;
  /** Membership read finished for the connected address. */
  membershipLoaded: boolean;
  /** The connected address is a member of at least one live secret. */
  isMember: boolean | null;
  /** The connected wallet is on Diana (9800). */
  onDiana: boolean;
  /** Tx hash of the last action this visit sent from VaultActions. */
  lastActionTx: string | null;
}

export interface FlowStep {
  n: number;
  label: string;
  href: string;
  state: FlowStepState;
  stateLabel: string;
  /** One short honest detail — e.g. why a step is still open. */
  detail: string;
}

const STATE_LABEL: Record<FlowStepState, string> = {
  done: 'Done',
  current: 'Your turn',
  next: 'Next',
};

export function shortTx(hash: string): string {
  return `${hash.slice(0, 10)}…`;
}

/** Pure — unit-tested in flow.test.ts. */
export function computeFlowSteps(input: FlowInput): FlowStep[] {
  const doneFlags = [
    input.connected,
    input.vaultLoaded,
    input.membershipLoaded && input.isMember === true,
    input.lastActionTx !== null,
  ];
  const firstOpen = doneFlags.findIndex((d) => !d);
  const base: Array<Omit<FlowStep, 'state' | 'stateLabel'>> = [
    {
      n: 1,
      label: 'Connect QoreX',
      href: '#wallet',
      detail: input.connected
        ? 'Wallet connected — only your public address is revealed.'
        : 'Connect once — it reveals only your public address.',
    },
    {
      n: 2,
      label: 'See the live vault state',
      href: '#live-vault',
      detail: input.vaultLoaded
        ? 'Read live from the vault — every request on chain.'
        : 'Reading the vault from Diana…',
    },
    {
      n: 3,
      label: 'Check my membership',
      href: '#my-membership',
      detail:
        input.membershipLoaded && input.isMember === true
          ? 'You are a member — approvals and vetoes are open to you.'
          : input.connected
            ? 'Connected — this address is not a member of a live secret.'
            : 'Needs a connected wallet.',
    },
    {
      n: 4,
      label: 'Do something real',
      href: '#vault-actions',
      detail: input.lastActionTx
        ? `Sent this visit — tx ${shortTx(input.lastActionTx)}`
        : input.connected && input.onDiana
          ? 'Wallet is on Diana — create, request or release below.'
          : 'Needs a wallet on Diana (9800).',
    },
  ];
  return base.map((s, i) => {
    const state: FlowStepState = doneFlags[i] ? 'done' : i === firstOpen ? 'current' : 'next';
    return { ...s, state, stateLabel: STATE_LABEL[state] };
  });
}

export function FlowStepper({ input }: { input: FlowInput }) {
  const still = useReducedMotion();
  const steps = computeFlowSteps(input);
  const doneCount = steps.filter((s) => s.state === 'done').length;
  const fillPct = (doneCount / steps.length) * 100;
  return (
    <ol className="lk-flow" aria-label="Your journey through this page">
      {/* The brass rail: a track plus a fill that grows as tumblers set.
          Fill is --lk-fill (done / 4); CSS scales it on X (desktop) or Y
          (mobile rail) with transform only, so it stays compositor-cheap. */}
      <div className="lk-flow__rail" aria-hidden>
        <span className="lk-flow__rail-track" />
        <span
          className="lk-flow__rail-fill"
          style={{ '--lk-fill': String(fillPct / 100) } as CSSProperties}
        />
      </div>
      {steps.map((s) => (
        <li key={s.n} className={`lk-flow__step is-${s.state}`}>
          <span className="lk-flow__tumbler" aria-hidden>
            {s.state === 'done' ? (
              <svg viewBox="0 0 44 44" width="44" height="44">
                <circle cx="22" cy="22" r="20" className="lk-flow__tumbler-ring" />
                <path d="M14 22.5 L20 28 L30 16" className="lk-flow__tumbler-tick" />
              </svg>
            ) : (
              <svg viewBox="0 0 44 44" width="44" height="44">
                <circle cx="22" cy="22" r="20" className="lk-flow__tumbler-ring" />
                <text x="22" y="27" textAnchor="middle" className="lk-flow__tumbler-n">{s.n}</text>
              </svg>
            )}
            {!still && s.state === 'current' && <span className="lk-flow__pulse" />}
          </span>
          <a href={s.href} className="lk-flow__link">
            {s.n} · {s.label}
          </a>
          <span className={`lk-flow__state lk-flow__state--${s.state}`}>{s.stateLabel}</span>
          <span className="lk-flow__detail">{s.detail}</span>
        </li>
      ))}
    </ol>
  );
}
