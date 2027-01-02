/**
 * Full-roster Add (Batch 3; also a persistent Opponent Team's, 2026-12-16, in that team's scoped context; immediate actions since R49, 2026-12-30): the whole roster, players on IR included, each with
 * team, positions and health status, and the actions that make room for one incoming player. Every action asks at once and Confirm commits it together with the incoming player as ONE
 * planner transaction, so nothing is ever staged and a drop can never go through without the addition. Move to IR with a full IR asks which player on IR to activate; that swap (one
 * transaction too) leaves the active roster full, so the screen stays open. Every validity decision comes from the shared planner (`useApp().transact`), and the reducer commits atomically.
 */
import { useEffect, useRef, useState } from 'react';
import { requestFor } from '../domain/cardActions.ts';
import { irEligible } from '../domain/injury.ts';
import { easternToday, formatShort, weekday } from '../domain/dates.ts';
import { effectivePositions } from '../domain/roster.ts';
import { IR_FULL_MESSAGE, irSwapRequest, refusedOnlyForFullIr, ROSTER_FULL_MESSAGE } from '../domain/irSwap.ts';
import { guidedQuestion, guidedRequest, otherErrors, type GuidedAction, type IncomingKind } from '../domain/guidedAdd.ts';
import type { TransactionPlan } from '../domain/rosterTransactions.ts';
import type { ISODate, RosterEntry } from '../domain/types.ts';
import { LOOK } from './CardActions.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { InjuryTag } from './PlayerCard.tsx';
import { useApp } from './context.ts';

/** A second tap this soon belongs to the tap that opened the question (the dialog can appear under the finger): it answers nothing. */
export const DOUBLE_TAP_MS = 350;

/** What the user is asked to confirm; `basis` is the roster and lineups it was asked about. `swapFor`: the player waiting to go to IR, whom an activation makes room for. */
interface Ask { action: GuidedAction; id: string; swapFor: string | null; basis: string; updated: boolean }

export function GuidedAdd({ incomingId, allDates = false, date, onDone, onCancel }: { incomingId: string; /** The day a Matchup Planner Lineups tab is showing: the whole transaction is dated there. Otherwise today. */ date?: ISODate; /** Team-wide Add and Drop (a Matchup Planner Rosters tab). */ allDates?: boolean; onDone: () => void; onCancel: () => void }) {
  const { state, transact, dispatch, resolve, team: scope } = useApp();
  const [ask, setAsk] = useState<Ask | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  /** The player whose Move to IR found the IR full; it ends when any other action is chosen. */
  const [swapFor, setSwapFor] = useState<string | null>(null);
  const busy = useRef(false);
  const openedAt = useRef(0);
  const swapRow = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (swapFor) swapRow.current?.scrollIntoView?.({ block: 'center' });
  }, [swapFor]);

  const today = date ?? easternToday();
  const dated = date !== undefined;
  const when = date ? `${weekday(date)} ${formatShort(date)}` : '';
  const nameOf = (id: string) => resolve(id)?.name ?? id;
  const incoming = nameOf(incomingId);
  // A player on IR whose Activate found the active roster full: the same screen; the planner request ends with `activate` instead of `add`.
  const kind: IncomingKind = state.roster.some((e) => e.playerId === incomingId && e.onIr) ? 'activate' : 'add';
  const isGoalie = (e: RosterEntry) => { const p = resolve(e.playerId); return !!p && effectivePositions(e, p).every((x) => x === 'G'); };
  const rank = (e: RosterEntry) => (e.onIr ? 2 : isGoalie(e) ? 1 : 0); // the roster list's order: skaters, goalies, IR
  const rows = [...state.roster].sort((a, b) => rank(a) - rank(b));
  const firstIr = rows.find((e) => e.onIr)?.playerId;
  const base = transact(guidedRequest(incomingId, {}, today, kind, allDates, dated));
  const others = otherErrors(base);

  const requestOf = (a: Pick<Ask, 'action' | 'id' | 'swapFor'>) => {
    const day = date ?? easternToday();
    if (a.action === 'activate') {
      const req = a.swapFor ? irSwapRequest(a.swapFor, a.id, day) : requestFor('activate', a.id, day);
      return dated && req.type === 'apply' ? { ...req, ops: req.ops.map((o) => ({ ...o, fromLineup: true })) } : req;
    }
    return guidedRequest(incomingId, a.action === 'incoming' ? {} : { [a.id]: a.action }, day, kind, allDates, dated);
  };
  /** Why the planner refuses it, in the site's words. */
  const reasonOf = (plan: TransactionPlan) => otherErrors(plan)[0] ?? (refusedOnlyForFullIr(plan) ? IR_FULL_MESSAGE : ROSTER_FULL_MESSAGE);
  const refuse = (text: string) => {
    setAsk(null);
    setSwapFor(null);
    openedAt.current = performance.now();
    setRefused(text);
  };

  const choose = (action: GuidedAction, entry?: RosterEntry) => {
    const id = entry?.playerId ?? incomingId;
    const next = { action, id, swapFor: action === 'activate' ? swapFor : null };
    const plan = transact(requestOf(next));
    openedAt.current = performance.now();
    if (action !== 'activate') setSwapFor(null); // one thing at a time: another action replaces the waiting Move to IR
    if (action === 'ir' && refusedOnlyForFullIr(plan)) return setSwapFor(id);
    if (!plan.valid) return refuse(action === 'drop' && entry?.onIr && otherErrors(plan).length === 0 ? `${nameOf(id)} is on IR, so dropping this player would not open a roster spot for ${incoming}.` : reasonOf(plan));
    busy.current = false;
    setAsk({ ...next, basis: plan.basis, updated: false });
  };
  const answered = (run: () => void) => () => {
    if (performance.now() - openedAt.current >= DOUBLE_TAP_MS) run();
  };
  const confirm = () => {
    if (!ask || busy.current) return; // a second click while the first is being committed
    const fresh = transact(requestOf(ask));
    if (!fresh.valid) return refuse(reasonOf(fresh));
    if (fresh.basis !== ask.basis) {
      openedAt.current = performance.now();
      setAsk({ ...ask, basis: fresh.basis, updated: true }); // the roster or lineups moved under the question: nothing is committed, ask again
      return;
    }
    busy.current = true;
    dispatch({ type: 'rosterTransaction', plan: fresh });
    setAsk(null);
    if (ask.action === 'activate') return setSwapFor(null); // only the swap: the incoming player still needs a spot
    window.scrollTo(0, 0);
    onDone();
  };

  const question = ask && guidedQuestion(ask.action, nameOf(ask.id), incoming, kind, ask.swapFor ? nameOf(ask.swapFor) : undefined);
  const button = (action: 'drop' | 'ir' | 'activate', e: RosterEntry) => (
    <button key={action} type="button" className={LOOK[action].cls} onClick={() => choose(action, e)}>
      <svg viewBox="0 0 16 16" width={LOOK[action].size} height={LOOK[action].size} aria-hidden="true">
        <path d={LOOK[action].path} transform={LOOK[action].turn ? 'rotate(-45 8 8)' : undefined} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {action === 'drop' ? 'Drop' : action === 'ir' ? 'Move to IR' : 'Activate'}
    </button>
  );

  return (
    <section className="guided" aria-label={`Make room on ${scope?.labels?.owner ?? 'your'} roster`}>
      <div className="guided-head">
        <h2 className="guided-title">{kind === 'activate' ? 'Activating' : 'Adding'} {incoming}</h2>
        {date && <p className="small muted guided-date">Effective {when}</p>}
        <div className="guided-buttons">
          {/* Only when room appeared meanwhile (a player dropped in another tab, or an activation there). */}
          {base.valid && <button type="button" className="btn small primary" onClick={() => choose('incoming')}>{kind === 'activate' ? 'Activate' : 'Add'}</button>}
          <button type="button" className="btn small" onClick={onCancel}>Cancel</button>
        </div>
      </div>
      {!base.valid && others.length === 0 && <div className="notice small" role="status">{ROSTER_FULL_MESSAGE}</div>}
      {others.length > 0 && <div className="notice error small" role="alert">{others.map((m) => <div key={m}>{m}</div>)}</div>}
      <ul className="guided-list">
        {rows.map((e) => {
          const p = resolve(e.playerId);
          const row = (
            <li key={e.playerId} className="guided-row">
              <span className="guided-player">
                <span className="guided-name">{nameOf(e.playerId)}</span>
                {p && (
                  <span className="guided-meta">
                    {p.team} · {effectivePositions(e, p).join(', ')}
                    <InjuryTag status={p.injuryStatus} />
                  </span>
                )}
              </span>
              {e.playerId === incomingId ? (
                <span className="small muted">{kind === 'activate' ? 'Activating' : 'Already on the roster'}</span>
              ) : (
                <>
                  {button('drop', e)}
                  {/* As in the roster list: Move to IR for an eligible player, whether or not a slot is free (a full IR is explained on the tap); not offered without the designation or in a league without IR. */}
                  {e.onIr ? button('activate', e) : state.league.irSlots !== 0 && irEligible(p) && button('ir', e)}
                </>
              )}
            </li>
          );
          if (e.playerId !== firstIr) return row;
          return [
            <li key="on-ir" className="guided-sub">On IR</li>,
            swapFor && (
              <li key="swap" className="ir-swap" ref={swapRow}>
                <span className="notice small" role="status">{IR_FULL_MESSAGE}</span>
                <button type="button" className="btn small" onClick={() => setSwapFor(null)}>Cancel</button>
              </li>
            ),
            row,
          ];
        })}
      </ul>
      {ask && question && (
        <ConfirmDialog
          title={question.title}
          message={`${ask.updated ? 'Your roster changed. Please confirm again.\n' : ''}${question.message}${date ? `\nEffective ${when}.` : ''}`}
          actions={[{ label: 'Cancel', run: answered(() => setAsk(null)) }, { label: 'Confirm', look: 'primary', run: answered(confirm) }]}
        />
      )}
      {refused && <ConfirmDialog title="Roster not changed" message={refused} actions={[{ label: 'Close', run: answered(() => setRefused(null)) }]} />}
    </section>
  );
}
