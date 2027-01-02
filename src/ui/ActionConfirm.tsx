/**
 * The confirmation for one My Team roster action (Add, Drop, Move to IR, Activate), shared by the Player Card and the My Team list. Pure presentation of the shared planner's plan:
 * "Drop X from T?" with Confirm and Cancel, or only the planner's refusal. Nothing is written until Confirm. Confirm plans again against the state as it is then; if that plan's `basis`
 * differs from the one shown, the question is shown again and nothing is committed. The reducer re-checks the plan atomically on commit, and a busy guard stops a double submission.
 */
import { useRef, useState } from 'react';
import { CARD_ACTION_LABEL, confirmQuestion, planErrors, requestFor, type CardAction } from '../domain/cardActions.ts';
import { easternToday } from '../domain/dates.ts';
import type { TransactionPlan, TransactionRequest } from '../domain/rosterTransactions.ts';
import { useApp } from './context.ts';

export function ActionConfirm({ action, playerId, name, teamName, plan: first, onCancel, onDone, request, via, note, changed = 'Your roster changed. Please confirm again.' }: {
  action: CardAction; playerId: string; name: string; teamName: string; plan: TransactionPlan; onCancel: () => void; onDone: () => void;
  /** The request `plan` was made from, when it is not the one-player, dated-today one (the Matchup Planner's team-wide and date-specific Drops). */
  request?: () => TransactionRequest;
  /** Plans and commits somewhere other than the surrounding context (a Lineups day, whose context is not a roster's). */
  via?: { transact: (request: TransactionRequest) => TransactionPlan; commit: (action: { type: 'rosterTransaction'; plan: TransactionPlan }) => void };
  /** One line under the question (the Lineups Drop's effective date). */
  note?: string;
  changed?: string;
}) {
  const app = useApp();
  const transact = via?.transact ?? app.transact;
  const dispatch = via?.commit ?? app.dispatch;
  const [shown, setShown] = useState({ plan: first, updated: false });
  const busy = useRef(false);
  const errors = planErrors(shown.plan);
  const confirm = () => {
    if (busy.current) return; // a second click while the first is being committed
    const fresh = transact(request ? request() : requestFor(action, playerId, easternToday()));
    if (fresh.basis !== shown.plan.basis) {
      // The roster, lineups or date moved since the question was shown: ask again against the current state, commit nothing.
      setShown({ plan: fresh, updated: true });
      return;
    }
    if (!fresh.valid) return;
    busy.current = true;
    dispatch({ type: 'rosterTransaction', plan: fresh });
    onDone();
  };
  return (
    <div className="card-review" role="region" aria-label={`Confirm: ${CARD_ACTION_LABEL[action]} ${name}`}>
      {errors.length === 0 && <div className="card-review-title">{confirmQuestion(action, name, teamName)}</div>}
      {note && errors.length === 0 && <p className="small muted">{note}</p>}
      {shown.updated && errors.length === 0 && (
        <p className="small card-review-note" role="status">
          {changed}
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
        <button type="button" className="btn small" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
