/**
 * Individual Player Production Rates of a matchup or, since PP-003, a simulated trade (owner request 2026-12-24; docs/PROJECT_SOURCE_OF_TRUTH.md §P "Player timeframes"): every skater of the matchup with the production timeframe his projections use,
 * the matchup's or one of his own. A page of its own, built on the Player Stat Corrections page (MatchupProjections.tsx, `.mpj`; docs/APPROVED_UI_DESIGN_PATTERNS.md); it replaces the results until Back.
 *
 * Changes are staged here and written only by Save. The reset of every player's timeframe is on the results page (`AdjustmentResets`). Presentational: MatchupResults.tsx owns the state and every write; manual corrections are never touched.
 */
import { useEffect, useRef, useState } from 'react';
import type { RateBasis } from '../domain/productionRate.ts';
import type { SavedRate } from '../state/matchupScenarios.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { PlayerName } from './PlayerCard.tsx';
import { PlayerRateControl } from './PlayerRateControl.tsx';
import type { RateInfo } from './TradeImpact.tsx';
import { useLeaveGuard, type LeaveGuard, type Leaving } from './useLeaveGuard.ts';

type Side = 'in' | 'out';
export interface AdjustedPlayer {
  id: string;
  nhlId: number | undefined;
  name: string;
  /** His saved timeframe; undefined while he inherits the matchup's. */
  saved: SavedRate | undefined;
}
export interface RateChange {
  side: Side;
  id: string;
  /** Null: inherits the matchup's again. */
  rate: SavedRate | null;
}
/** Shown before leaving with unsaved changes, by Back and by another tab (owner's wording, 2026-12-24). */
const UNSAVED = 'Your player production rate adjustments have not been saved.';

/** Two choices that give the same rate: a day count or dates left over from another option do not count. */
const same = (a: SavedRate | null, b: SavedRate | null) =>
  a === b || (!!a && !!b && a.basis === b.basis && (a.basis !== 'days' || a.customDays === b.customDays) && (a.basis !== 'range' || (a.from === b.from && a.to === b.to)));

export interface PlayerAdjustmentsProps {
  /** The first one is listed first and shown on opening. `card`: the matchup team his Player Card is read for; Trade Lab has none. */
  teams: { side: Side; label: string; players: AdjustedPlayer[]; card?: 'me' | 'opponent' }[];
  /** Trade Lab's own words; the Matchup Planner's by default. */
  scope?: 'matchup' | 'trade';
  /** The matchup's own timeframe: a player's first choice starts from its day count and dates. */
  matchup: SavedRate;
  bases: readonly RateBasis[];
  infoOf: (rate: SavedRate) => RateInfo;
  onSave: (changes: RateChange[]) => void;
  onBack: () => void;
  leaveGuard?: LeaveGuard;
}

export function PlayerAdjustments({ teams, matchup, bases, infoOf, onSave, onBack, leaveGuard, scope = 'matchup' }: PlayerAdjustmentsProps) {
  const [staged, setStaged] = useState<Record<string, SavedRate | null>>({});
  // The team listed below the switch. Both teams' changes are staged and saved together whichever one is shown.
  const [shown, setShown] = useState<Side>(teams[0]!.side);
  const team = teams.find((t) => t.side === shown)!;
  const [asking, setAsking] = useState<Leaving | null>(null);
  const heading = useRef<HTMLHeadingElement | null>(null);
  const backBtn = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.closest('.mpj')?.scrollIntoView?.({ block: 'start' });
  }, []);

  const keyOf = (side: Side, id: string) => `${side}:${id}`;
  const rateOf = (side: Side, p: AdjustedPlayer) => {
    const mine = staged[keyOf(side, p.id)];
    return mine === undefined ? p.saved ?? null : mine;
  };
  const all = teams.flatMap((t) => t.players.map((p) => ({ side: t.side, p })));
  const changes: RateChange[] = all.flatMap(({ side, p }) => (same(rateOf(side, p), p.saved ?? null) ? [] : [{ side, id: p.id, rate: rateOf(side, p) }]));
  const dirty = changes.length > 0;
  const save = () => {
    onSave(changes);
    setStaged({});
  };

  useLeaveGuard(dirty, leaveGuard, setAsking);

  return (
    <section className="mpj ipa" aria-labelledby="ipa-title">
      <div className="mpj-bar">
        <button ref={backBtn} type="button" className="mpj-back" onClick={() => (dirty ? setAsking({ leave: onBack, from: backBtn.current }) : onBack())}><span aria-hidden="true">‹</span> Back</button>
        <button
          type="button"
          className="btn small primary mpj-commit"
          disabled={!dirty}
          onClick={() => {
            save();
            heading.current?.focus({ preventScroll: true }); // the button is off once everything is saved
          }}
        >
          Save
        </button>
      </div>
      <header className="ipa-head">
        <h2 id="ipa-title" className="mpj-player" ref={heading} tabIndex={-1}>Individual Player Production Rates</h2>
        <div className="mpj-context">Choose a production rate timeframe to apply to all projected statistics for the selected player.</div>
      </header>
      <div className="segmented ipa-teams" role="group" aria-label={scope === 'trade' ? 'Players' : 'Team'}>
        {teams.map((t) => <button key={t.side} type="button" aria-pressed={t.side === shown} onClick={() => setShown(t.side)}>{t.label}</button>)}
      </div>
      <section className="mpj-game ipa-team" data-side={team.side} aria-label={team.label}>
        {team.players.length === 0 && <div className="small muted ipa-row">{scope === 'trade' ? 'No skaters on this side of the trade.' : 'No skaters on this roster.'}</div>}
        {team.players.map((p) => {
          const own = rateOf(team.side, p);
          return (
            <div key={keyOf(team.side, p.id)} className="ipa-row" role="group" aria-label={p.name} data-player={p.id}>
              <span className="ipa-name"><PlayerName nhlId={p.nhlId} name={p.name} {...(team.card ? { team: team.card } : {})} readOnly /></span>
              <PlayerRateControl name={p.name} own={own} rate={own && infoOf(own)} matchup={matchup} defaultLabel={scope === 'trade' ? 'Trade default' : 'Matchup default'} bases={bases} onChange={(next) => setStaged((s) => ({ ...s, [keyOf(team.side, p.id)]: next }))} />
            </div>
          );
        })}
      </section>
      {asking && (
        <ConfirmDialog
          title="Save Changes?"
          message={UNSAVED}
          actions={[
            { label: 'Cancel', run: () => { setAsking(null); asking.from?.focus({ preventScroll: true }); } },
            { label: 'Discard', run: asking.leave },
            { label: 'Save', look: 'primary', run: () => { save(); asking.leave(); } },
          ]}
        />
      )}
    </section>
  );
}
