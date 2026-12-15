/**
 * Player Card roster actions for My Team (Batch 2): Add, Drop, Move to IR, Activate. Rendered only for a card whose target is My Team (src/domain/cardActions.ts); the card passes
 * nothing else in, and the plan is always made by the shared planner for the user's team (`useApp().transact`, read at click time, never from a scoped view's closure).
 *
 * Choosing an action only PLANS: the review shows the planner's own plan, and nothing is written until Confirm. Confirm plans again against the state as it is then; if that plan
 * differs from the one reviewed (the basis moved) it is shown as an updated review and nothing is committed. The reducer re-checks the plan atomically on commit.
 */
import { useRef, useState } from 'react';
import { actionsFor, CARD_ACTION_LABEL, confirmQuestion, DONE_VERB, planErrors, requestFor, type CardAction } from '../domain/cardActions.ts';
import { refusedOnlyForFullRoster } from '../domain/guidedAdd.ts';
import type { TransactionPlan } from '../domain/rosterTransactions.ts';
import type { RosterStatus } from '../domain/rosterTimeline.ts';
import { easternToday } from '../domain/dates.ts';
import { useApp } from './context.ts';
import { useGuidedAdd } from './guidedAddContext.ts';

/** Each action's look: the site's own button, with its green (Add), destructive (Drop), amber (Move to IR) or accent (Activate) colour and a small icon. */
export const LOOK: Record<CardAction, { cls: string; path: string; turn?: boolean; size: number }> = {
  add: { cls: 'btn small act-add', path: 'M8 3v10M3 8h10', size: 12 },
  drop: { cls: 'btn small danger', path: 'M6 2a2.6 2.6 0 1 0 0 5.2a2.6 2.6 0 1 0 0-5.2M1.5 14.5c0-3 2-5 4.5-5s4.5 2 4.5 5M11.5 7h3.5', size: 13 }, // a person with a minus
  ir: { cls: 'btn small act-ir', path: 'M4.5 4.5h7a3 3 0 0 1 0 7h-7a3 3 0 0 1 0-7zM6.5 4.5v7M9.5 4.5v7M8 6.7h.01M8 9.3h.01', turn: true, size: 15 }, // a Band-Aid, drawn flat and turned 45°
  activate: { cls: 'btn small act-activate', path: 'M8 13V6M5 8.5L8 5.5L11 8.5M4 3h8', size: 12 },
};

interface Pending {
  action: CardAction;
  plan: TransactionPlan;
  /** Shown when the review was replaced because the roster or lineups changed under it. */
  updated: boolean;
}

export function CardActions({ name, playerId, status, teamName, onDone }: { name: string; playerId: string; status: RosterStatus; /** The saved team name, else "Your Team". */ teamName: string; onDone: () => void }) {
  const { transact, dispatch, toast, state } = useApp();
  const [pending, setPending] = useState<Pending | null>(null);
  const busy = useRef(false);
  const guided = useGuidedAdd();
  const plan = (action: CardAction) => transact(requestFor(action, playerId, easternToday()));

  if (!pending) {
    return (
      <div className="card-actions" role="group" aria-label="Change My Team">
        {actionsFor(status).filter((a) => !(a === 'ir' && state.league.irSlots === 0)).map((a) => ( // no IR slots in the league: Move to IR is not offered
          <button key={a} type="button" className={LOOK[a].cls} onClick={() => {
            const p = plan(a);
            // A full active roster is not an error screen: the guided Add takes over (the card closes; the incoming player is kept there).
            if (a === 'add' && guided && refusedOnlyForFullRoster(p)) {
              guided.start(playerId);
              onDone();
              return;
            }
            setPending({ action: a, plan: p, updated: false });
          }}>
            <svg viewBox="0 0 16 16" width={LOOK[a].size} height={LOOK[a].size} aria-hidden="true">
              <path d={LOOK[a].path} transform={LOOK[a].turn ? 'rotate(-45 8 8)' : undefined} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            {CARD_ACTION_LABEL[a]}
          </button>
        ))}
      </div>
    );
  }

  const { action, plan: shown } = pending;
  const errors = planErrors(shown);
  const confirm = () => {
    if (busy.current) return; // a second click while the first is being committed
    const fresh = plan(action);
    if (fresh.basis !== shown.basis) {
      // The roster, lineups or date moved since the question was shown: ask again against the current state, commit nothing.
      setPending({ action, plan: fresh, updated: true });
      return;
    }
    if (!fresh.valid) return;
    busy.current = true;
    dispatch({ type: 'rosterTransaction', plan: fresh });
    toast(`${DONE_VERB[action]} ${name}`);
    onDone();
  };
  return (
    <div className="card-review" role="region" aria-label={`Confirm: ${CARD_ACTION_LABEL[action]} ${name}`}>
      {errors.length === 0 && <div className="card-review-title">{confirmQuestion(action, name, teamName)}</div>}
      {pending.updated && errors.length === 0 && (
        <p className="small card-review-note" role="status">
          Your roster changed. Please confirm again.
        </p>
      )}
      {errors.length > 0 && (
        <div className="notice error small" role="alert">
          {errors.map((m, i) => (
            <div key={i}>{m}</div>
          ))}
        </div>
      )}
      <div className="card-review-buttons">
        {errors.length === 0 && (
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
