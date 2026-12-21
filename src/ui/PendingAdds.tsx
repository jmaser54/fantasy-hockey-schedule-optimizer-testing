/**
 * Bulk roster upload (owner request 2026-12-21), shared by My Team and persistent Opponent Teams. When a paste or screenshot upload does not all fit the roster limit, NOTHING is added: every
 * recognized player is staged as a pending addition (saved per team: `AppState.pendingImport`, `OpponentTeam.pendingImport`) and this ONE panel resolves the whole roster:
 *  - the incoming players (marked as new, each with a "Don't add" ✕), the roster size they would make and how many spots are still to free;
 *  - every active roster player with Drop and (only when eligible: Out, NHL injured reserve, Suspended, and an IR slot is open) Move to IR, several selections at once, nothing chosen for the user;
 *  - ONE "Confirm Roster" enabled only while the planner accepts the whole transaction (limits, IR rules, lineup seats), committing drops, IR moves and every addition atomically (`pendingRequest`);
 *  - Cancel (asks first) discards the whole staged upload; nothing was written, so no partial import is left.
 * Selections are revalidated on every render (stale players and choices fall away).
 */
import { useEffect, useRef, useState } from 'react';
import { easternToday } from '../domain/dates.ts';
import { injuryLabel } from '../domain/injury.ts';
import { otherErrors, togglePick, type GuidedPick } from '../domain/guidedAdd.ts';
import { effectivePicks, livePending, pendingDone, pendingRequest, players, roomFacts, spots, stillNeeded, type PendingImport } from '../domain/pendingAdds.ts';
import { LOOK } from './CardActions.tsx';
import { useApp } from './context.ts';

const Icon = ({ k }: { k: 'drop' | 'ir' }) => (
  <svg viewBox="0 0 16 16" width={LOOK[k].size} height={LOOK[k].size} aria-hidden="true">
    <path d={LOOK[k].path} transform={LOOK[k].turn ? 'rotate(-45 8 8)' : undefined} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export function PendingAdds({ value, onChange, onFinish }: { value: PendingImport; onChange: (v: PendingImport | null) => void; /** The staged players were added, or none are left to add. */ onFinish: () => void }) {
  const { state, dispatch, transact, toast, resolve, team: scope } = useApp();
  const [askCancel, setAskCancel] = useState(false);
  const busy = useRef(false);
  const done = useRef<string | null>(null);
  const box = useRef<HTMLElement>(null);
  const today = easternToday();
  const nameOf = (id: string) => resolve(id)?.name ?? id;
  const pending = livePending(value.ids, state.roster, scope?.persistent?.claimedElsewhere);
  const facts = roomFacts(state.roster, state.league, pending.length, resolve);
  const picks = effectivePicks(value.picks, state.roster, true, resolve);
  const picked = Object.keys(picks).length;
  const remaining = stillNeeded(facts.needed, picks);
  const plan = transact(pendingRequest(pending, picks, today));
  const others = otherErrors(plan);
  const irPicked = Object.values(picks).filter((k) => k === 'ir').length;
  const irFull = facts.irOpen !== null && irPicked >= facts.irOpen;
  const activeIds = state.roster.filter((e) => !e.onIr).map((e) => e.playerId);
  const afterActive = activeIds.length + pending.length - picked;
  const afterIr = facts.irUsed + irPicked;
  const lineupSeats = plan.lineupChanges.filter((c) => c.kind === 'remove' || c.kind === 'fill').length;

  // Every staged player was added elsewhere in the meantime (or is now on another team): nothing is left to do here.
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
  const skip = (id: string) => onChange({ ids: value.ids.filter((x) => x !== id), picks: value.picks });
  const pick = (id: string, k: GuidedPick) => onChange({ ids: value.ids, picks: togglePick(picks, id, k) });
  const commit = () => {
    if (busy.current) return;
    const fresh = transact(pendingRequest(pending, picks, easternToday()));
    if (!fresh.valid || stillNeeded(roomFacts(state.roster, state.league, pending.length, resolve).needed, picks) > 0) return;
    busy.current = true;
    done.current = pendingDone(pending, picks, nameOf);
    dispatch({ type: 'rosterTransaction', plan: fresh });
    busy.current = false;
  };

  const sizeText = facts.rosterSize === null ? '' : ` of ${facts.rosterSize}`;
  const ready = plan.valid && remaining === 0;
  const status =
    facts.needed === 0
      ? `There is room: the roster will be ${afterActive}${sizeText}.`
      : remaining === 0
        ? `Ready: the roster will be ${afterActive}${sizeText} active${facts.irSlots === 0 ? '' : ` · IR ${afterIr}${facts.irSlots === null ? '' : ` of ${facts.irSlots}`}`}.`
        : `Free ${spots(remaining)} more: drop or move players to IR.`;

  return (
    <section className="pending-adds" role="region" aria-label="Make room for your roster upload" ref={box}>
      <div className="pending-head">
        <h3 className="pending-title">{players(pending.length)} to add · {facts.active} on roster{facts.needed > 0 ? ` · free ${spots(facts.needed)}` : ''}</h3>
      </div>
      <ul className="pending-list" aria-label="Players to add">
        {pending.map((id) => (
          <li key={id} className="pending-chip">
            <span className="pending-new">NEW</span> {nameOf(id)}
            <button type="button" className="icon-btn" aria-label={`Don’t add ${nameOf(id)}`} onClick={() => skip(id)}>✕</button>
          </li>
        ))}
      </ul>
      {others.length > 0 && <div className="notice error small" role="alert">{others.map((m) => <div key={m}>{m}</div>)}</div>}
      {lineupSeats > 0 && <div className="small muted">Lineup seats left empty by dropped or IR players are refilled automatically.</div>}
      <div className="pending-group-head">
        <b>Your roster</b>
        {facts.irSlots !== 0 && <span className="small muted">{facts.irSlots === null ? 'IR has no limit' : `IR: ${facts.irUsed} of ${facts.irSlots} used${facts.irOpen ? `, ${facts.irOpen} open` : ', full'}`}</span>}
      </div>
      <ul className="guided-list" aria-label="Your roster">
        {activeIds.map((id) => {
          const p = resolve(id);
          const chosen = picks[id];
          const canIr = facts.irCandidates.includes(id);
          return (
            <li key={id} className="guided-row">
              <span className="guided-name">
                {nameOf(id)} <span className="small muted">· {p?.positions.join('/')}{canIr ? ` · ${injuryLabel(p?.injuryStatus)}` : ''}</span>
              </span>
              <button type="button" className={`${LOOK.drop.cls}${chosen === 'drop' ? ' selected' : ''}`} aria-pressed={chosen === 'drop'} aria-label={`Drop ${nameOf(id)}`} disabled={!chosen && remaining === 0} onClick={() => pick(id, 'drop')}>
                <Icon k="drop" />
                Drop
              </button>
              {canIr && (
                <button
                  type="button"
                  className={`${LOOK.ir.cls}${chosen === 'ir' ? ' selected' : ''}`}
                  aria-pressed={chosen === 'ir'}
                  aria-label={`Move to IR ${nameOf(id)}`}
                  disabled={chosen !== 'ir' && ((!chosen && remaining === 0) || irFull)}
                  title={chosen !== 'ir' && irFull ? 'No IR slot left' : undefined}
                  onClick={() => pick(id, 'ir')}
                >
                  <Icon k="ir" />
                  Move to IR
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <div className="pending-bar">
        <div className={`notice small${ready ? ' ok-notice' : ''}`} role="status">{status}</div>
        {askCancel && (
          <div className="notice small pending-cancel" role="alertdialog" aria-label="Cancel the roster upload">
            <span>Discard this upload? None of the {players(pending.length)} will be added and nothing changes.</span>
            <span className="pending-cancel-buttons">
              <button type="button" className="btn small danger" onClick={cancel}>Discard</button>
              <button type="button" className="btn small" onClick={() => setAskCancel(false)}>Keep</button>
            </span>
          </div>
        )}
        <div className="pending-buttons">
          <button type="button" className="btn small primary" disabled={!ready} onClick={commit}>
            Confirm Roster
          </button>
          <button type="button" className="btn small" aria-expanded={askCancel} onClick={() => setAskCancel(true)}>
            Cancel
          </button>
        </div>
      </div>
    </section>
  );
}
