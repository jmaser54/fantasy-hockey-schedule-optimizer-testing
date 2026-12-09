/**
 * Matchup Planner (2026-12-09): the user's team against one opponent over a period: a category scoreboard (actual to date, projected remaining, projected final), and per-date lineups for both teams.
 * Everything here is matchup-only state (`state.matchup`); the saved roster, Games Optimizer's lineups and Trade Lab are never written. The reused editor pieces run in scoped contexts (matchupScope.ts).
 */
import { useMemo, useState } from 'react';
import { weekday, formatShort, easternToday } from '../domain/dates.ts';
import { isLeagueComplete } from '../domain/league.ts';
import { teamDays, type TeamDay } from '../domain/matchupLineup.ts';
import { buildScoreboard, type TeamCategory, type TeamScoreInput } from '../domain/matchupScore.ts';
import { expandSeats } from '../domain/optimizer.ts';
import { formatValue } from '../domain/tradeImpact.ts';
import type { RateChoice } from './TradeImpact.tsx';
import { ProductionControls } from './TradeImpact.tsx';
import type { ISODate } from '../domain/types.ts';
import type { MembershipInterval, TeamKey } from '../state/matchupState.ts';
import { PlayerSearch } from './common.tsx';
import { Ctx, useApp } from './context.ts';
import { FillSheet, DayLineup, PlayerSheet } from './Lineup.tsx';
import { PlayerName } from './PlayerCard.tsx';
import { RosterView } from './Roster.tsx';
import { buildTeamModel, opponentRosterCtx, teamEditorCtx, type TeamModel } from './matchupScope.ts';
import { useGameLogs } from './gameLogs.ts';
import { useRateInfo } from './useRateInfo.ts';

const fmtCount = (x: number | null) => (x === null ? 'n/a' : Number.isInteger(x) ? String(x) : x.toFixed(1));
const fmtCat = (id: string, kind: 'count' | 'average', x: number | null) => (x === null ? 'n/a' : kind === 'average' ? formatValue(id, x, 'rate') : formatValue(id, x, 'total'));

/** "2 + 1.0": what has happened plus what is projected, under the projected final. */
function Split({ id, kind, c }: { id: string; kind: 'count' | 'average'; c: TeamCategory }) {
  if (kind === 'average') return <span className="small muted">{c.toDate === null ? 'no games yet' : `${fmtCat(id, kind, c.toDate)} so far`}</span>;
  return (
    <span className="small muted">
      {fmtCat(id, kind, c.toDate)} + {fmtCat(id, kind, c.remaining)}
    </span>
  );
}

export function MatchupView({ onGoSettings }: { onGoSettings: () => void }) {
  const root = useApp();
  const { state, dispatch, selected, data, resolve } = root;
  const [choice, setChoice] = useState<RateChoice>({ basis: null, customDays: 30 });
  const seats = useMemo(() => expandSeats(state.league.slots), [state.league.slots]);
  const dates = selected.dates;
  const leagueOk = isLeagueComplete(state.league);

  const meModel = useMemo(() => buildTeamModel(root, 'me'), [state.matchup, state.roster, state.manual, resolve]); // eslint-disable-line react-hooks/exhaustive-deps
  const oppModel = useMemo(() => buildTeamModel(root, 'opponent'), [state.matchup, resolve]); // eslint-disable-line react-hooks/exhaustive-deps
  const meDays = useMemo(() => teamDays(dates, meModel.input, seats, data.schedule), [dates, meModel, seats, data.schedule]);
  const oppDays = useMemo(() => teamDays(dates, oppModel.input, seats, data.schedule), [dates, oppModel, seats, data.schedule]);

  // Everyone who could be seated in the period needs a rate (skaters) or a game log (all, for actuals, goalies included).
  const seated = (days: TeamDay[]) => new Set(days.flatMap((d) => d.result.seats.flatMap((s) => (s.playerId ? [s.playerId] : []))));
  const ids = useMemo(() => [...seated(meDays), ...seated(oppDays)], [meDays, oppDays]);
  const nhlOf = (id: string) => resolve(id)?.nhlId;
  const nhlIds = ids.flatMap((id) => (nhlOf(id) !== undefined ? [nhlOf(id)!] : []));
  const skaterNhl = ids.flatMap((id) => (nhlOf(id) !== undefined && !resolve(id)!.positions.includes('G') ? [nhlOf(id)!] : []));
  const { rate, rater, rateOf, isDefenseman, gamesThrough } = useRateInfo(choice, skaterNhl);
  const logs = useGameLogs(nhlIds);

  const input = (days: TeamDay[]): TeamScoreInput => ({
    days,
    logs: new Map(ids.map((id) => [id, nhlOf(id) !== undefined ? logs.logOf(nhlOf(id)!) : undefined])),
    rates: new Map(ids.map((id) => [id, rateOf(nhlOf(id))])),
    isDefenseman: (id) => isDefenseman(nhlOf(id)),
    isGoalie: (id) => resolve(id)?.positions.every((p) => p === 'G') ?? false,
  });
  const loaded = rater.ready && logs.ready && rate.ready;
  const board = useMemo(
    () => (loaded ? buildScoreboard({ gamesThrough, skaterCategories: state.scoring.skater, goalieCategories: state.scoring.goalie, me: input(meDays), opponent: input(oppDays) }) : null),
    [loaded, gamesThrough, meDays, oppDays, state.scoring, logs, rate.basis, rate.customDays], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const today = easternToday();
  const [pickedDate, setPickedDate] = useState<ISODate | null>(null);
  const date = pickedDate && dates.includes(pickedDate) ? pickedDate : dates.find((d) => d >= today) ?? dates[0];
  const [sheet, setSheet] = useState<{ team: TeamKey; kind: 'player'; id: string } | { team: TeamKey; kind: 'fill'; seatKey: string } | null>(null);

  if (!leagueOk) {
    return (
      <div className="notice">
        League Settings is incomplete, so there are no lineup slots to plan with.{' '}
        <button className="btn small" onClick={onGoSettings}>Open League Settings</button>
      </div>
    );
  }
  const oppName = state.matchup.opponent.name?.trim() || 'Opponent';

  const editor = (model: TeamModel, days: TeamDay[]) => teamEditorCtx(root, model, days, seats);
  const column = (key: TeamKey, model: TeamModel, days: TeamDay[], title: string) => {
    const ctx = editor(model, days);
    const day = days.find((d) => d.date === date);
    return (
      <div className="mp-col" key={key}>
        <h3 className="mp-col-title">{title}</h3>
        <Ctx.Provider value={ctx}>
          {date && (
            <DayLineup date={date} onPlayer={(id) => setSheet({ team: key, kind: 'player', id })} onFill={(seatKey) => setSheet({ team: key, kind: 'fill', seatKey })} />
          )}
          {sheet?.team === key && date && sheet.kind === 'player' && <PlayerSheet playerId={sheet.id} date={date} onClose={() => setSheet(null)} />}
          {sheet?.team === key && date && sheet.kind === 'fill' && <FillSheet date={date} seatKey={sheet.seatKey} onClose={() => setSheet(null)} />}
        </Ctx.Provider>
        {day && day.changed.length > 0 && (
          <p className="small muted mp-adjusted">
            Adjusted for roster changes: {day.changed.map((k) => seats.find((s) => s.key === k)?.label ?? k).join(', ')} {day.changed.length === 1 ? 'seat was' : 'seats were'} refilled or emptied because the player was not on the team that day.
          </p>
        )}
        <button className="btn small ghost" onClick={() => dispatch({ type: 'matchupClearOverrides', team: key, dates })} disabled={!dates.some((d) => model.input.overrides[d])}>
          Reset all matchup lineups in this period
        </button>
      </div>
    );
  };

  const tag = (d: ISODate) => {
    const m = meDays.find((x) => x.date === d);
    const o = oppDays.find((x) => x.date === d);
    const mine = m?.source === 'matchup' ? ['Edit', 'Matchup edit'] : m?.source === 'base' ? ['GO', 'Games Optimizer'] : null;
    const adjusted = !!m && m.changed.length > 0;
    const theirs = o?.source === 'matchup';
    return { mine, adjusted, theirs };
  };

  return (
    <div className="stack mp">
      <section className="panel mp-head">
        <div className="panel-head">
          <h2>Matchup Planner</h2>
        </div>
        <div className="panel-body stack">
          {!state.periodsReviewed && (
            <p className="small muted">
              Showing Next Week. Confirm your playoff round dates in{' '}
              <button type="button" className="link-btn" onClick={onGoSettings}>League Settings</button> to plan a round.
            </p>
          )}
          <label className="mp-opp-name">
            <span className="small muted">Opponent</span>
            <input aria-label="Opponent name" placeholder="Opponent name (optional)" maxLength={60} value={state.matchup.opponent.name ?? ''} onChange={(e) => dispatch({ type: 'matchupOpponentName', name: e.target.value })} />
          </label>
          <OpponentRoster empty={state.matchup.opponent.roster.length === 0} />
        </div>
      </section>

      <section className="panel mp-board" aria-label="Category scoreboard">
        <div className="panel-head">
          <h2>Scoreboard</h2>
          {board && (
            <span className="mp-record" aria-label="Projected category record">
              {board.record.wins}–{board.record.losses}–{board.record.ties}
              {board.record.undetermined > 0 && ` · ${board.record.undetermined} undetermined`}
            </span>
          )}
        </div>
        <div className="panel-body stack">
          <ProductionControls rate={rate} onBasis={(b) => setChoice({ ...choice, basis: b })} onCustomDays={(n) => setChoice({ ...choice, customDays: n })} />
          {!board ? (
            <div className="muted small" role="status">Loading game data…</div>
          ) : state.matchup.opponent.roster.length === 0 && Object.keys(state.matchup.opponent.overrides).length === 0 ? (
            <div className="muted small">Add the opponent’s roster above to compare categories.</div>
          ) : (
            <>
              <table className="mp-table">
                <thead>
                  <tr>
                    <th scope="col">Category</th>
                    <th scope="col">You</th>
                    <th scope="col">{oppName}</th>
                    <th scope="col">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {board.skaters.map((r) => {
                    const col = board.summary.columns.find((c) => c.id === r.id);
                    const result = !col || !col.delta ? 'n/a' : col.winner === 'in' ? 'You' : col.winner === 'out' ? oppName : 'Tie';
                    return (
                      <tr key={r.id} className={col?.winner === 'in' ? 'mp-win' : col?.winner === 'out' ? 'mp-loss' : ''}>
                        <th scope="row" title={r.title}>{r.label}</th>
                        <td>
                          <b>{fmtCat(r.id, r.kind, r.me.final)}</b>
                          <br />
                          <Split id={r.id} kind={r.kind} c={r.me} />
                        </td>
                        <td>
                          <b>{fmtCat(r.id, r.kind, r.opponent.final)}</b>
                          <br />
                          <Split id={r.id} kind={r.kind} c={r.opponent} />
                        </td>
                        <td>{result}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {board.goalies.length > 0 && (
                <table className="mp-table mp-goalies">
                  <caption className="small muted">Goalies: what has happened so far; nothing is projected.</caption>
                  <tbody>
                    {board.goalies.map((g) => (
                      <tr key={g.id}>
                        <th scope="row" title={g.title}>{g.label}</th>
                        <td>{g.id === 'svpct' ? (g.me === null ? 'n/a' : g.me.toFixed(3)) : g.id === 'gaa' ? (g.me === null ? 'n/a' : g.me.toFixed(2)) : fmtCount(g.me)}</td>
                        <td>{g.id === 'svpct' ? (g.opponent === null ? 'n/a' : g.opponent.toFixed(3)) : g.id === 'gaa' ? (g.opponent === null ? 'n/a' : g.opponent.toFixed(2)) : fmtCount(g.opponent)}</td>
                        <td className="muted">{g.outcome}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <p className="small muted mp-foot">
                To date is what has happened; Remaining is projected from the production basis above; Projected final is both. This is not your league’s official score: it is built from NHL data
                {gamesThrough ? ` through ${formatShort(gamesThrough)}` : ''} and the lineups shown below.
              </p>
            </>
          )}
        </div>
      </section>

      <section className="panel mp-days" aria-label="Lineups by date">
        <div className="panel-head">
          <h2>Lineups</h2>
        </div>
        <div className="panel-body stack">
          <div className="mp-strip" role="group" aria-label="Date">
            {dates.map((d) => {
              const t = tag(d);
              return (
                <button
                  key={d}
                  type="button"
                  className={`mp-date${d === date ? ' on' : ''}`}
                  aria-pressed={d === date}
                  aria-label={`${weekday(d)} ${formatShort(d)}${t.mine ? `, your lineup: ${t.mine[1]}` : ''}${t.adjusted ? ', adjusted for roster changes' : ''}${t.theirs ? ', opponent lineup edited' : ''}`}
                  onClick={() => setPickedDate(d)}
                >
                  <span>{weekday(d).slice(0, 3)}</span>
                  <b>{formatShort(d)}</b>
                  <span className="mp-tags">
                    {t.mine && <i className="mp-tag">{t.mine[0]}</i>}
                    {t.adjusted && <i className="mp-tag mp-adj">Adj</i>}
                    {t.theirs && <i className="mp-tag mp-opp">Opp</i>}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="small muted">GO = your Games Optimizer lineup · Edit = a lineup set here for this matchup · Adj = adjusted for roster changes · Opp = the opponent’s lineup was edited.</p>
          <div className="mp-cols">
            {column('me', meModel, meDays, 'You')}
            {column('opponent', oppModel, oppDays, oppName)}
          </div>
        </div>
      </section>

      <section className="panel mp-changes" aria-label="Roster changes">
        <div className="panel-body stack">
          <RosterChanges team="me" model={meModel} title="Your roster changes" />
          <RosterChanges team="opponent" model={oppModel} title={`${oppName} roster changes`} />
        </div>
      </section>
    </div>
  );
}

/** The opponent's roster entry: the app's own roster view, run in a scoped context so it reads and writes only the opponent's roster. */
function OpponentRoster({ empty }: { empty: boolean }) {
  const root = useApp();
  const [open, setOpen] = useState(empty);
  return (
    <div className="mp-opp-roster">
      <button type="button" className="btn small" aria-expanded={open || empty} onClick={() => setOpen(!open)} disabled={empty}>
        {empty ? 'Opponent roster' : open ? 'Hide opponent roster' : `Opponent roster (${root.state.matchup.opponent.roster.length})`}
      </button>
      {(open || empty) && (
        <Ctx.Provider value={opponentRosterCtx(root)}>
          <RosterView />
        </Ctx.Provider>
      )}
    </div>
  );
}

const dateOrNull = (v: string): ISODate | null => (v === '' ? null : v);

/** Who was on the team when: collapsed by default. A current player with no dates counts for the whole period; a former player counts only on the dates entered. */
function RosterChanges({ team, model, title }: { team: TeamKey; model: TeamModel; title: string }) {
  const { dispatch, selected, state } = useApp();
  const intervals = model.input.roster.intervals;
  const current = model.input.roster.current;
  const setIntervals = (playerId: string, next: Omit<MembershipInterval, 'playerId'>[]) => dispatch({ type: 'matchupSetIntervals', team, playerId, intervals: next });
  const of = (id: string) => intervals.filter((i) => i.playerId === id).map(({ from, to, estimated }) => ({ from, to, ...(estimated ? { estimated: true as const } : {}) }));
  const exclude = useMemo(() => new Set(model.players.map((p) => p.id)), [model.players]);
  const wholePeriod = { from: selected.start, to: selected.end };
  return (
    <details className="mp-roster-changes">
      <summary>{title}</summary>
      <div className="stack">
        <p className="small muted">A current player with no dates counts for the whole period. Add dates when a player joined or left during it; a former player counts only on the dates you enter.</p>
        {model.players.map((p) => {
          const own = of(p.id);
          const update = (i: number, patch: Partial<Omit<MembershipInterval, 'playerId'>>) => setIntervals(p.id, own.map((x, k) => (k === i ? { ...x, ...patch } : x)));
          return (
            <div key={p.id} className="mp-player-changes">
              <div>
                <b><PlayerName nhlId={p.nhlId} name={p.name} /></b>{' '}
                <span className="small muted">{own.length === 0 ? (current.has(p.id) ? 'On the team for the whole period' : 'No dates entered') : current.has(p.id) ? 'On the team on these dates' : 'Former player: on the team on these dates'}</span>
              </div>
              {own.map((iv, i) => (
                <div key={i} className="mp-interval">
                  <input type="date" aria-label={`${p.name} from`} value={iv.from ?? ''} onChange={(e) => update(i, { from: dateOrNull(e.target.value) })} />
                  –
                  <input type="date" aria-label={`${p.name} to`} value={iv.to ?? ''} onChange={(e) => update(i, { to: dateOrNull(e.target.value) })} />
                  <label className="small">
                    <input type="checkbox" checked={!!iv.estimated} onChange={(e) => update(i, { estimated: e.target.checked ? true : undefined })} /> Not sure of this date
                  </label>
                  <button className="icon-btn" aria-label={`Remove ${p.name} dates`} onClick={() => setIntervals(p.id, own.filter((_, k) => k !== i))}>✕</button>
                </div>
              ))}
              <button className="btn small ghost" onClick={() => setIntervals(p.id, [...own, wholePeriod])}>Add interval</button>
            </div>
          );
        })}
        <div>
          <span className="small muted">Add former player</span>
          <PlayerSearch exclude={exclude} placeholder="Add a former player by name…" onPick={(p) => setIntervals(p.id, [wholePeriod])} />
        </div>
        {intervals.length > 0 && (
          <button className="btn small ghost" onClick={() => dispatch({ type: 'matchupClearIntervals', team })}>Clear all dates for this team</button>
        )}
        {team === 'me' && state.roster.length === 0 && <p className="small muted">Your roster is empty; add players in My Roster.</p>}
      </div>
    </details>
  );
}
