/**
 * Player Card roster actions for My Team (Batch 2): Add, Drop, Move to IR, Activate. Rendered only for a card whose target is My Team (src/domain/cardActions.ts); the card passes
 * nothing else in, and the plan is always made by the shared planner for the user's team (`useApp().transact`, read at click time, never from a scoped view's closure).
 *
 * Choosing an action only PLANS: the review shows the planner's own plan, and nothing is written until Confirm. Confirm plans again against the state as it is then; if that plan
 * differs from the one reviewed (the basis moved) it is shown as an updated review and nothing is committed. The reducer re-checks the plan atomically on commit.
 */
import { useState } from 'react';
import { irEligible } from '../domain/injury.ts';
import { actionsFor, CARD_ACTION_LABEL, requestFor, type CardAction } from '../domain/cardActions.ts';
import { refusedOnlyForFullRoster } from '../domain/guidedAdd.ts';
import { refusedOnlyForFullIr } from '../domain/irSwap.ts';
import type { TransactionPlan } from '../domain/rosterTransactions.ts';
import type { RosterStatus } from '../domain/rosterTimeline.ts';
import { easternToday } from '../domain/dates.ts';
import { ActionConfirm } from './ActionConfirm.tsx';
import { useApp } from './context.ts';
import { useGuidedAdd, useIrSwap } from './guidedAddContext.ts';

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
}

export function CardActions({ name, playerId, status, teamName, onDone }: { name: string; playerId: string; status: RosterStatus; /** The saved team name, else "Your Team". */ teamName: string; onDone: () => void }) {
  const { transact, state, resolve } = useApp();
  const [pending, setPending] = useState<Pending | null>(null);
  const guided = useGuidedAdd();
  const swap = useIrSwap();
  const plan = (action: CardAction) => transact(requestFor(action, playerId, easternToday()));

  if (!pending) {
    return (
      <div className="card-actions" role="group" aria-label="Change My Team">
        {actionsFor(status).filter((a) => !(a === 'ir' && (state.league.irSlots === 0 || !irEligible(resolve(playerId))))).map((a) => ( // no IR slots in the league, or no injury designation: Move to IR is not offered
          <button key={a} type="button" className={LOOK[a].cls} onClick={() => {
            const p = plan(a);
            // A full active roster is not an error screen: the guided Add takes over (for an Activate too: the player on IR is the incoming one) (the card closes; the incoming player is kept there).
            if ((a === 'add' || a === 'activate') && guided && refusedOnlyForFullRoster(p)) {
              guided.start(playerId);
              onDone();
              return;
            }
            // A full IR is not an error screen either: My Team asks which player on IR to activate, and the swap is one transaction (2026-12-16).
            if (a === 'ir' && swap && refusedOnlyForFullIr(p)) {
              swap.start(playerId);
              onDone();
              return;
            }
            setPending({ action: a, plan: p });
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

  return <ActionConfirm action={pending.action} playerId={playerId} name={name} teamName={teamName} plan={pending.plan} onCancel={() => setPending(null)} onDone={onDone} />;
}
