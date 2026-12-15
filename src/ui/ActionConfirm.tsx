/**
 * The confirmation for one My Team roster action (Add, Drop, Move to IR, Activate), shared by the Player Card and the My Team list. Pure presentation of the shared planner's plan:
 * "Drop X from T?" with Confirm and Cancel, or only the planner's refusal. Nothing is written until Confirm. Confirm plans again against the state as it is then; if that plan's `basis`
 * differs from the one shown, the question is shown again and nothing is committed. The reducer re-checks the plan atomically on commit, and a busy guard stops a double submission.
 */
import { useRef, useState } from 'react';
import { CARD_ACTION_LABEL, confirmQuestion, DONE_VERB, planErrors, requestFor, type CardAction } from '../domain/cardActions.ts';
import { easternToday } from '../domain/dates.ts';
import type { TransactionPlan } from '../domain/rosterTransactions.ts';
import { useApp } from './context.ts';

export function ActionConfirm({ action, playerId, name, teamName, plan: first, onCancel, onDone }: { action: CardAction; playerId: string; name: string; teamName: string; plan: TransactionPlan; onCancel: () => void; onDone: () => void }) {
  const { transact, dispatch, toast } = useApp();
  const [shown, setShown] = useState({ plan: first, updated: false });
  const busy = useRef(false);
  const errors = planErrors(shown.plan);
  const confirm = () => {
    if (busy.current) return; // a second click while the first is being committed
    const fresh = transact(requestFor(action, playerId, easternToday()));
    if (fresh.basis !== shown.plan.basis) {
      // The roster, lineups or date moved since the question was shown: ask again against the current state, commit nothing.
      setShown({ plan: fresh, updated: true });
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
      {shown.updated && errors.length === 0 && (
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
        <button type="button" className="btn small" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
