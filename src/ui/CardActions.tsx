/**
 * Player Card roster actions for My Team (Batch 2): Add, Drop, Move to IR, Activate. Rendered only for a card whose target is My Team (src/domain/cardActions.ts); the card passes
 * nothing else in, and the plan is always made by the shared planner for the user's team (`useApp().transact`, read at click time, never from a scoped view's closure).
 *
 * Choosing an action only PLANS: the review shows the planner's own plan, and nothing is written until Confirm. Confirm plans again against the state as it is then; if that plan
 * differs from the one reviewed (the basis moved) it is shown as an updated review and nothing is committed. The reducer re-checks the plan atomically on commit.
 */
import { useRef, useState } from 'react';
import { actionsFor, CARD_ACTION_LABEL, requestFor, reviewPlan, type CardAction } from '../domain/cardActions.ts';
import { expandSeats } from '../domain/optimizer.ts';
import type { TransactionPlan } from '../domain/rosterTransactions.ts';
import type { RosterStatus } from '../domain/rosterTimeline.ts';
import { easternToday } from '../domain/dates.ts';
import { useApp } from './context.ts';

/** Each action's look: the site's own button, with its green (Add), destructive (Drop), amber (Move to IR) or accent (Activate) colour and a small icon. */
const LOOK: Record<CardAction, { cls: string; path: string }> = {
  add: { cls: 'btn small act-add', path: 'M8 3v10M3 8h10' },
  drop: { cls: 'btn small danger', path: 'M3 8h10' },
  ir: { cls: 'btn small act-ir', path: 'M8 3v7M5 7.5L8 10.5L11 7.5M4 13h8' },
  activate: { cls: 'btn small act-activate', path: 'M8 13V6M5 8.5L8 5.5L11 8.5M4 3h8' },
};

interface Pending {
  action: CardAction;
  plan: TransactionPlan;
  /** Shown when the review was replaced because the roster or lineups changed under it. */
  updated: boolean;
}

export function CardActions({ name, playerId, status, onDone }: { name: string; playerId: string; status: RosterStatus; onDone: () => void }) {
  const { transact, dispatch, toast, resolve, state } = useApp();
  const [pending, setPending] = useState<Pending | null>(null);
  const busy = useRef(false);
  const seatLabels = new Map(expandSeats(state.league.slots).map((s) => [s.key, s.label]));
  const nameOf = (id: string) => resolve(id)?.name ?? id;
  const plan = (action: CardAction) => transact(requestFor(action, playerId, easternToday()));

  if (!pending) {
    return (
      <div className="card-actions" role="group" aria-label="Change My Team">
        {actionsFor(status).filter((a) => !(a === 'ir' && state.league.irSlots === 0)).map((a) => ( // no IR slots in the league: Move to IR is not offered
          <button key={a} type="button" className={LOOK[a].cls} onClick={() => setPending({ action: a, plan: plan(a), updated: false })}>
            <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
              <path d={LOOK[a].path} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            {CARD_ACTION_LABEL[a]}
          </button>
        ))}
      </div>
    );
  }

  const { action, plan: shown } = pending;
  const review = reviewPlan(shown, nameOf, (k) => seatLabels.get(k) ?? k);
  const confirm = () => {
    if (busy.current) return; // a second click while the first is being committed
    const fresh = plan(action);
    if (fresh.basis !== shown.basis) {
      // The roster, lineups or date moved since the review: show the new consequences and wait for another Confirm.
      setPending({ action, plan: fresh, updated: true });
      return;
    }
    if (!fresh.valid) return;
    busy.current = true;
    dispatch({ type: 'rosterTransaction', plan: fresh });
    toast(`${CARD_ACTION_LABEL[action].replace(' to My Team', '')}: ${name} (My Team)`);
    onDone();
  };
  return (
    <div className="card-review" role="region" aria-label={`Review: ${CARD_ACTION_LABEL[action]} ${name}`}>
      <div className="card-review-title">
        <b>{CARD_ACTION_LABEL[action]}</b>: {name}
      </div>
      <div className="small muted">
        Team: <b>My Team</b>
        {review.effective && <> · {review.effective}</>}
      </div>
      {pending.updated && (
        <p className="small card-review-note" role="status">
          My Team changed while you were reviewing. These are the updated changes; confirm again to apply them.
        </p>
      )}
      {!review.valid && (
        <div className="notice error small" role="alert">
          {review.errors.length ? review.errors.map((m, i) => <div key={i}>{m}</div>) : 'This change is not allowed.'}
        </div>
      )}
      {review.valid && (
        <>
          <ul className="small card-review-list" aria-label="Roster and IR count">
            {review.capacity.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
          {review.lineup.length > 0 ? (
            <ul className="small card-review-list" aria-label="Lineup changes">
              {review.lineup.slice(0, 8).map((t, i) => (
                <li key={i}>{t}</li>
              ))}
              {review.lineup.length > 8 && <li>…and {review.lineup.length - 8} more.</li>}
            </ul>
          ) : (
            <p className="small muted">No lineup seats change.</p>
          )}
          {review.notes.map((t, i) => (
            <p key={i} className="small muted">
              {t}
            </p>
          ))}
        </>
      )}
      <div className="card-review-buttons">
        {review.valid && (
          <button type="button" className="btn small primary" onClick={confirm}>
            Confirm
          </button>
        )}
        <button type="button" className="btn small" onClick={() => setPending(null)}>
          Cancel
        </button>
      </div>
    </div>
  );
}
