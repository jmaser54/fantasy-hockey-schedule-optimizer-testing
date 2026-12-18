/**
 * Bulk-add roster room (owner request 2026-12-18), shared by My Team and persistent Opponent Teams: the players an import could not add because the roster is full stay PENDING here
 * until the user frees the exact number of spots. IR-eligible players are offered first; drops are offered only when IR moves cannot free enough. Nothing is chosen for the user and
 * nothing is written until the single Confirm, which commits the selected moves AND the pending additions as one planner transaction (`pendingRequest`). The pending list and the
 * selections are saved with the app state per team (`AppState.pendingImport`, `OpponentTeam.pendingImport`), so Back, collapsing the tools, leaving the page, reloading or editing the
 * roster below keep them; they are revalidated on every render (stale players and choices fall away) and cleared only when the additions complete or the user cancels.
 */
import { useEffect, useRef, useState } from 'react';
import { easternToday } from '../domain/dates.ts';
import { injuryLabel, IR_INELIGIBLE_HINT } from '../domain/injury.ts';
import { otherErrors, togglePick, type GuidedPick } from '../domain/guidedAdd.ts';
import { effectivePicks, livePending, pendingDone, pendingRequest, pendingSummary, players, roomFacts, spots, stillNeeded, type PendingImport } from '../domain/pendingAdds.ts';
import type { TransactionPlan } from '../domain/rosterTransactions.ts';
import { LOOK } from './CardActions.tsx';
import { useApp } from './context.ts';

export function PendingAdds({ value, onChange, onFinish }: { value: PendingImport; onChange: (v: PendingImport | null) => void; /** The pending players were added, or none are left to add. */ onFinish: () => void }) {
  const { state, transact, dispatch, toast, resolve, team: scope } = useApp();
  const [confirming, setConfirming] = useState<{ plan: TransactionPlan; key: string; updated: boolean } | null>(null);
  const [askCancel, setAskCancel] = useState(false);
  const busy = useRef(false);
  /** The final result, said once the committed players are on the roster (a transaction the reducer refused leaves the list as it was, with no message of success). */
  const done = useRef<string | null>(null);
  const box = useRef<HTMLElement>(null);
  const today = easternToday();
  const nameOf = (id: string) => resolve(id)?.name ?? id;
  const team = state.teamName || 'Your Team';
  const pending = livePending(value.ids, state.roster, scope?.persistent?.claimedElsewhere);
  const facts = roomFacts(state.roster, state.league, pending.length, resolve);
  const picks = effectivePicks(value.picks, state.roster, facts.dropsNeeded, resolve);
  const remaining = stillNeeded(facts.needed, picks);
  const plan = transact(pendingRequest(pending, picks, today));
  const others = otherErrors(plan);
  const irPicked = Object.values(picks).filter((k) => k === 'ir').length;
  const active = state.roster.filter((e) => !e.onIr);

  // Every pending player was added elsewhere in the meantime (or is now on another team): nothing is left to do here.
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

  const pick = (id: string, k: GuidedPick) => onChange({ ids: value.ids, picks: togglePick(picks, id, k) });
  const remove = (id: string) => {
    const ids = value.ids.filter((x) => x !== id);
    onChange(ids.length ? { ids, picks: value.picks } : null);
    if (!ids.length) onFinish();
  };
  const requestKey = JSON.stringify(pendingRequest(pending, picks, today));
  const commit = () => {
    if (busy.current) return;
    const fresh = transact(pendingRequest(pending, picks, easternToday()));
    // The roster, or what would be done (a pending player taken by another team, a choice no longer valid), moved under the confirmation: nothing is committed, ask again.
    if (confirming && (fresh.basis !== confirming.plan.basis || requestKey !== confirming.key)) return setConfirming({ plan: fresh, key: requestKey, updated: true });
    if (!fresh.valid) return;
    busy.current = true;
    done.current = pendingDone(pending, picks, nameOf);
    dispatch({ type: 'rosterTransaction', plan: fresh });
    setConfirming(null);
    busy.current = false;
  };

  if (confirming) {
    const s = pendingSummary(pending, picks, nameOf, team, facts);
    const ok = confirming.plan.valid;
    return (
      <section className="pending-adds" role="region" aria-label="Confirm roster changes" ref={box}>
        <div className="card-review" style={{ maxHeight: 'none' }}>
          {ok ? (
            <>
              <div className="card-review-title">{s.title}</div>
              <ul className="card-review-list">{s.lines.map((l) => <li key={l}>{l}</li>)}</ul>
              {s.after && <p className="small card-review-note">{s.after}</p>}
            </>
          ) : (
            <div className="notice error small" role="alert">This combination is no longer allowed. Go back and choose again.</div>
          )}
          {confirming.updated && ok && <p className="small card-review-note" role="status">Your roster changed. Please confirm again.</p>}
          <div className="card-review-buttons">
            {ok && <button type="button" className="btn small primary" onClick={commit}>Confirm</button>}
            <button type="button" className="btn small" onClick={() => setConfirming(null)}>Back</button>
          </div>
        </div>
      </section>
    );
  }

  const toggle = (id: string, k: GuidedPick, disabled: boolean, title?: string) => (
    <button
      type="button"
      className={`${LOOK[k].cls}${picks[id] === k ? ' selected' : ''}`}
      aria-pressed={picks[id] === k}
      aria-label={`${k === 'drop' ? 'Drop' : 'Move to IR'} ${nameOf(id)}`}
      disabled={disabled}
      title={title}
      onClick={() => pick(id, k)}
    >
      <svg viewBox="0 0 16 16" width={LOOK[k].size} height={LOOK[k].size} aria-hidden="true">
        <path d={LOOK[k].path} transform={LOOK[k].turn ? 'rotate(-45 8 8)' : undefined} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {k === 'drop' ? 'Drop' : 'Move to IR'}
    </button>
  );
  const irText =
    facts.irSlots === null ? 'IR has no limit' : `IR: ${facts.irUsed} of ${facts.irSlots} used${facts.irOpen ? `, ${facts.irOpen} open` : ', full'}`;
  const ready = plan.valid && remaining === 0;
  const status =
    facts.needed === 0
      ? `There is room for ${pending.length === 1 ? 'this player' : 'these players'} now.`
      : remaining === 0
        ? `Ready: ${spots(facts.needed)} will be freed.`
        : `Roster is full. Free ${spots(remaining)} to add ${pending.length === 1 ? 'this player' : 'these players'}.`;

  return (
    <section className="pending-adds" role="region" aria-label="Players waiting for roster room" ref={box}>
      <div className="pending-head">
        <h3 className="pending-title">{players(pending.length)} not added yet</h3>
        <div className="pending-buttons">
          <button type="button" className="btn small primary" disabled={!ready} onClick={() => setConfirming({ plan, key: requestKey, updated: false })}>
            Add {pending.length} Player{pending.length === 1 ? '' : 's'}
          </button>
          <button type="button" className="btn small" aria-expanded={askCancel} onClick={() => setAskCancel(true)}>
            Cancel
          </button>
        </div>
      </div>
      {askCancel && (
        <div className="notice small pending-cancel" role="alertdialog" aria-label="Cancel the pending import">
          <span>Don’t add {pending.length === 1 ? nameOf(pending[0]!) : `these ${players(pending.length)}`}? Players already added stay on the roster.</span>
          <span className="pending-cancel-buttons">
            <button type="button" className="btn small danger" onClick={() => { onChange(null); onFinish(); }}>Don’t Add</button>
            <button type="button" className="btn small" onClick={() => setAskCancel(false)}>Keep</button>
          </span>
        </div>
      )}
      <ul className="pending-list" aria-label="Waiting to be added">
        {pending.map((id) => (
          <li key={id} className="pending-chip">
            <span>{nameOf(id)}</span>
            <button type="button" className="icon-btn" aria-label={`Don’t add ${nameOf(id)}`} title="Don’t add" onClick={() => remove(id)}>✕</button>
          </li>
        ))}
      </ul>
      <div className={`notice small${remaining === 0 ? ' ok-notice' : ''}`} role="status">{status}</div>
      {others.length > 0 && <div className="notice error small" role="alert">{others.map((m) => <div key={m}>{m}</div>)}</div>}
      {facts.needed > 0 && facts.irSlots !== 0 && (
        <div className="pending-group">
          <div className="pending-group-head">
            <b>Move to IR</b>
            <span className="small muted">{irText}</span>
          </div>
          {facts.irCandidates.length === 0 ? (
            <p className="small muted pending-empty">No one on the roster can move to IR. {IR_INELIGIBLE_HINT}</p>
          ) : (
            <ul className="guided-list">
              {facts.irCandidates.map((id) => {
                const chosen = picks[id] === 'ir';
                const full = facts.irOpen !== null && irPicked >= facts.irOpen;
                return (
                  <li key={id} className="guided-row">
                    <span className="guided-name">
                      {nameOf(id)} <span className="small muted">· {injuryLabel(resolve(id)?.injuryStatus)}</span>
                    </span>
                    {toggle(id, 'ir', !chosen && (remaining === 0 || full), !chosen && full ? 'No IR slot left' : undefined)}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
      {facts.needed > 0 && facts.dropsNeeded && (
        <div className="pending-group">
          <div className="pending-group-head">
            <b>Drop</b>
            <span className="small muted">
              {facts.irCanFree > 0 ? `IR moves can free only ${spots(facts.irCanFree)}. Choose who to drop for the rest.` : 'Choose who to drop.'}
            </span>
          </div>
          <ul className="guided-list">
            {active
              .filter((e) => picks[e.playerId] !== 'ir')
              .map((e) => (
                <li key={e.playerId} className="guided-row">
                  <span className="guided-name">{nameOf(e.playerId)}</span>
                  {toggle(e.playerId, 'drop', picks[e.playerId] !== 'drop' && remaining === 0)}
                </li>
              ))}
          </ul>
        </div>
      )}
    </section>
  );
}
