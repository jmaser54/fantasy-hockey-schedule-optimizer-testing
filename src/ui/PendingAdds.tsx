/**
 * Roster upload that does not fit (owner request 2026-12-18; simplified 2026-12-20), shared by My Team and persistent Opponent Teams. The players an upload could not add stay held (saved with the
 * app state per team: `AppState.pendingImport`, `OpponentTeam.pendingImport`) until one of two things happens:
 *  - IR moves alone can make the room: this panel lists ONLY the roster players who can move to IR (Out, NHL injured reserve, Suspended) with selection buttons, and ONE "Confirm Roster" commits the
 *    selected IR moves and the held additions together as a single planner transaction (`pendingRequest`). No pending-player list, no separate "Add Players" step, no second confirmation.
 *  - IR moves cannot free enough (no eligible player, no open IR slot, or too few): the established full-roster Add (`GuidedAdd`: Drop / Move to IR, "Roster is full. Drop or move a player to IR.")
 *    takes the held players one at a time; nothing else is invented.
 * Selections are saved and revalidated on every render (stale players and choices fall away); the held players are cleared only when added or when the user cancels.
 */
import { useEffect, useRef, useState } from 'react';
import { easternToday } from '../domain/dates.ts';
import { injuryLabel } from '../domain/injury.ts';
import { otherErrors, togglePick, type GuidedPick } from '../domain/guidedAdd.ts';
import { effectivePicks, livePending, pendingDone, pendingRequest, players, roomFacts, spots, stillNeeded, type PendingImport } from '../domain/pendingAdds.ts';
import { LOOK } from './CardActions.tsx';
import { useApp } from './context.ts';
import { GuidedAdd } from './GuidedAdd.tsx';

export function PendingAdds({ value, onChange, onFinish }: { value: PendingImport; onChange: (v: PendingImport | null) => void; /** The held players were added, or none are left to add. */ onFinish: () => void }) {
  const { state, transact, dispatch, toast, resolve, team: scope } = useApp();
  const [askCancel, setAskCancel] = useState(false);
  const busy = useRef(false);
  /** The final result, said once the committed players are on the roster (a transaction the reducer refused leaves the list as it was, with no message of success). */
  const done = useRef<string | null>(null);
  const box = useRef<HTMLElement>(null);
  const today = easternToday();
  const nameOf = (id: string) => resolve(id)?.name ?? id;
  const pending = livePending(value.ids, state.roster, scope?.persistent?.claimedElsewhere);
  const facts = roomFacts(state.roster, state.league, pending.length, resolve);
  const picks = effectivePicks(value.picks, state.roster, false, resolve);
  const remaining = stillNeeded(facts.needed, picks);
  const plan = transact(pendingRequest(pending, picks, today));
  const others = otherErrors(plan);
  const irPicked = Object.keys(picks).length;

  // Every held player was added elsewhere in the meantime (or is now on another team): nothing is left to do here.
  useEffect(() => {
    if (pending.length !== 0) return;
    if (done.current) toast(done.current);
    done.current = null;
    onChange(null);
    onFinish();
  }, [pending.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    box.current?.scrollIntoView?.({ block: 'nearest' });
  }, []);
  if (pending.length === 0) return null;

  const cancel = () => {
    onChange(null);
    onFinish();
  };
  // IR moves cannot free enough: the established full-roster Add, one held player at a time (the next appears when this one is on the roster; Cancel leaves the rest unadded).
  if (facts.needed > 0 && facts.dropsNeeded) return <GuidedAdd key={pending[0]} incomingId={pending[0]!} onDone={() => undefined} onCancel={cancel} />;

  const pick = (id: string, k: GuidedPick) => onChange({ ids: value.ids, picks: togglePick(picks, id, k) });
  const commit = () => {
    if (busy.current) return;
    const fresh = transact(pendingRequest(pending, picks, easternToday()));
    if (!fresh.valid) return;
    busy.current = true;
    done.current = pendingDone(pending, picks, nameOf);
    dispatch({ type: 'rosterTransaction', plan: fresh });
    busy.current = false;
  };

  const irText = facts.irSlots === null ? 'IR has no limit' : `IR: ${facts.irUsed} of ${facts.irSlots} used${facts.irOpen ? `, ${facts.irOpen} open` : ', full'}`;
  const ready = plan.valid && remaining === 0;
  const status =
    facts.needed === 0
      ? `There is room for ${pending.length === 1 ? 'this player' : 'these players'} now.`
      : remaining === 0
        ? `Ready: ${spots(facts.needed)} will be freed.`
        : `Roster is full. Move ${players(remaining)} to IR to fit your upload.`;

  return (
    <section className="pending-adds" role="region" aria-label="Make room for your roster upload" ref={box}>
      <div className="pending-head">
        <h3 className="pending-title">Your roster is full. {players(pending.length)} from your upload couldn’t be added.</h3>
        <div className="pending-buttons">
          <button type="button" className="btn small primary" disabled={!ready} onClick={commit}>
            Confirm Roster
          </button>
          <button type="button" className="btn small" aria-expanded={askCancel} onClick={() => setAskCancel(true)}>
            Cancel
          </button>
        </div>
      </div>
      {askCancel && (
        <div className="notice small pending-cancel" role="alertdialog" aria-label="Cancel the roster upload">
          <span>Don’t add the {players(pending.length)} that didn’t fit? Players already added stay on the roster.</span>
          <span className="pending-cancel-buttons">
            <button type="button" className="btn small danger" onClick={cancel}>Don’t Add</button>
            <button type="button" className="btn small" onClick={() => setAskCancel(false)}>Keep</button>
          </span>
        </div>
      )}
      <div className={`notice small${remaining === 0 ? ' ok-notice' : ''}`} role="status">{status}</div>
      {others.length > 0 && <div className="notice error small" role="alert">{others.map((m) => <div key={m}>{m}</div>)}</div>}
      {facts.needed > 0 && (
        <div className="pending-group">
          <div className="pending-group-head">
            <b>Move to IR</b>
            <span className="small muted">{irText}</span>
          </div>
          <ul className="guided-list">
            {facts.irCandidates.map((id) => {
              const chosen = picks[id] === 'ir';
              const full = facts.irOpen !== null && irPicked >= facts.irOpen;
              const disabled = !chosen && (remaining === 0 || full);
              return (
                <li key={id} className="guided-row">
                  <span className="guided-name">
                    {nameOf(id)} <span className="small muted">· {injuryLabel(resolve(id)?.injuryStatus)}</span>
                  </span>
                  <button
                    type="button"
                    className={`${LOOK.ir.cls}${chosen ? ' selected' : ''}`}
                    aria-pressed={chosen}
                    aria-label={`Move to IR ${nameOf(id)}`}
                    disabled={disabled}
                    title={!chosen && full ? 'No IR slot left' : undefined}
                    onClick={() => pick(id, 'ir')}
                  >
                    <svg viewBox="0 0 16 16" width={LOOK.ir.size} height={LOOK.ir.size} aria-hidden="true">
                      <path d={LOOK.ir.path} transform={LOOK.ir.turn ? 'rotate(-45 8 8)' : undefined} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    Move to IR
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
