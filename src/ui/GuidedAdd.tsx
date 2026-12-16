/**
 * Guided full-roster Add (Batch 3; also a persistent Opponent Team's, 2026-12-16, in that team's scoped context): a stripped-down roster screen for making room for one incoming player. Nothing is written until the single final Confirm; the incoming player and the
 * Drop / Move to IR selections are held here. Every validity decision comes from the shared planner (`useApp().transact`), and the reducer commits the whole thing atomically.
 */
import { useMemo, useRef, useState } from 'react';
import { irEligible, IR_INELIGIBLE_HINT } from '../domain/injury.ts';
import { easternToday } from '../domain/dates.ts';
import { ROSTER_FULL_MESSAGE } from '../domain/irSwap.ts';
import { guidedRequest, guidedSummary, irBlocked, otherErrors, togglePick, type GuidedPick, type GuidedPicks, type IncomingKind } from '../domain/guidedAdd.ts';
import type { TransactionPlan } from '../domain/rosterTransactions.ts';
import { LOOK } from './CardActions.tsx';
import { useApp } from './context.ts';


export function GuidedAdd({ incomingId, onDone, onCancel }: { incomingId: string; onDone: () => void; onCancel: () => void }) {
  const { state, transact, dispatch, toast, resolve, team: scope } = useApp();
  const [picks, setPicks] = useState<GuidedPicks>({});
  const [confirming, setConfirming] = useState<{ plan: TransactionPlan; updated: boolean } | null>(null);
  const busy = useRef(false);
  const today = easternToday();
  const nameOf = (id: string) => resolve(id)?.name ?? id;
  const team = state.teamName || 'Your Team';
  const incoming = nameOf(incomingId);
  // A player on IR whose Activate found the active roster full: the same screen, the same selections; the planner request ends with `activate` instead of `add`.
  const kind: IncomingKind = state.roster.some((e) => e.playerId === incomingId && e.onIr) ? 'activate' : 'add';
  const active = state.roster.filter((e) => !e.onIr && e.playerId !== incomingId);
  const plan = transact(guidedRequest(incomingId, picks, today, kind));
  const blockedIr = useMemo(() => new Map(active.map((e) => [e.playerId, irBlocked(transact, picks, e.playerId, today, { kind, playerId: incomingId })])), [active, picks, transact, today, kind, incomingId]);
  const others = otherErrors(plan);

  const pick = (id: string, p: GuidedPick) => setPicks((cur) => togglePick(cur, id, p));
  const commit = () => {
    if (busy.current) return; // a second click while the first is being committed
    const fresh = transact(guidedRequest(incomingId, picks, easternToday(), kind));
    if (confirming && fresh.basis !== confirming.plan.basis) {
      setConfirming({ plan: fresh, updated: true }); // the roster or lineups moved under the confirmation: nothing is committed, ask again
      return;
    }
    if (!fresh.valid) return;
    busy.current = true;
    dispatch({ type: 'rosterTransaction', plan: fresh });
    toast(`${kind === 'activate' ? 'Activated' : 'Added'} ${incoming}`);
    onDone();
  };

  if (confirming) {
    const s = guidedSummary(incoming, picks, nameOf, team, kind);
    const ok = confirming.plan.valid;
    return (
      <section className="guided" role="region" aria-label="Confirm roster changes">
        <div className="card-review" style={{ maxHeight: 'none' }}>
          {ok ? (
            <>
              <div className="card-review-title">{s.title}</div>
              <ul className="card-review-list">{s.lines.map((l) => <li key={l}>{l}</li>)}</ul>
            </>
          ) : (
            <div className="notice error small" role="alert">This combination is no longer allowed. Go back and choose again.</div>
          )}
          {confirming.updated && ok && <p className="small card-review-note" role="status">Your roster changed. Please confirm again.</p>}
          <div className="card-review-buttons">
            {ok && <button type="button" className="btn small primary" onClick={commit}>Confirm</button>}
            {!ok && <button type="button" className="btn small" onClick={() => setConfirming(null)}>Back</button>}
            <button type="button" className="btn small" onClick={onCancel}>Cancel</button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="guided" aria-label={`Make room on ${scope?.labels?.owner ?? 'your'} roster`}>
      <div className="guided-head">
        <h2 className="guided-title">{kind === 'activate' ? 'Activating' : 'Adding'} {incoming}</h2>
        <div className="guided-buttons">
          <button type="button" className="btn small primary" disabled={!plan.valid} onClick={() => setConfirming({ plan, updated: false })}>Update Roster</button>
          <button type="button" className="btn small" onClick={onCancel}>Cancel</button>
        </div>
      </div>
      <div className="notice small" role="status">{ROSTER_FULL_MESSAGE}</div>
      {others.length > 0 && <div className="notice error small" role="alert">{others.map((m) => <div key={m}>{m}</div>)}</div>}
      <ul className="guided-list">
        {active.map((e) => {
          const chosen = picks[e.playerId];
          const irOff = blockedIr.get(e.playerId) === true;
          return (
            <li key={e.playerId} className="guided-row">
              <span className="guided-name">{nameOf(e.playerId)}</span>
              {(['drop', 'ir'] as const).map((k) => {
                const noDesignation = k === 'ir' && !irEligible(resolve(e.playerId)); // fantasy IR needs an explicit injury designation
                const disabled = noDesignation || (k === 'ir' && irOff && chosen !== 'ir');
                return (
                  <button
                    key={k}
                    type="button"
                    className={`${LOOK[k].cls}${chosen === k ? ' selected' : ''}`}
                    aria-pressed={chosen === k}
                    disabled={disabled}
                    title={noDesignation ? IR_INELIGIBLE_HINT : undefined}
                    onClick={() => pick(e.playerId, k)}
                  >
                    <svg viewBox="0 0 16 16" width={LOOK[k].size} height={LOOK[k].size} aria-hidden="true">
                      <path d={LOOK[k].path} transform={LOOK[k].turn ? 'rotate(-45 8 8)' : undefined} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    {k === 'drop' ? 'Drop' : 'Move to IR'}
                  </button>
                );
              })}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
