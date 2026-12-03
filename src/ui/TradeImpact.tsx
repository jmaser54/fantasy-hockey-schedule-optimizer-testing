import { Fragment, useEffect, useMemo, useState } from 'react';
import { loadGameLog, type GameLogResult } from '../data/load.ts';
import type { RaterPeriodKey } from '../data/format.ts';
import { easternToday } from '../domain/dates.ts';
import { isScoringComplete } from '../domain/scoring.ts';
import {
  appearanceShare, formatDelta, formatValue, projectedGames, projectedImpact, rateSample, RATE_WINDOWS, remainingFrom, remainingGameDates,
  type ImpactPlayer, type ProjectedRow,
} from '../domain/tradeImpact.ts';
import { InfoTip } from './common.tsx';
import { useApp } from './context.ts';
import { usePlayerRater } from './usePlayerRater.ts';

/** One game-log request per goalie per visit (a failed one is tried again next time). Game logs feed only a goalie's appearance share. */
const logCache = new Map<number, Promise<GameLogResult>>();
function fetchLog(nhlId: number): Promise<GameLogResult> {
  let p = logCache.get(nhlId);
  if (!p) {
    p = loadGameLog(nhlId);
    logCache.set(nhlId, p);
    void p.then((r) => r.status === 'error' && logCache.delete(nhlId));
  }
  return p;
}

const shortDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const toneClass = (t: 'good' | 'bad' | 'even') => (t === 'good' ? 'delta-pos' : t === 'bad' ? 'delta-neg' : 'impact-even');

/**
 * Projected production of the tested trade (2026-12-03), shown inside the Trade Impact section: each player's per-category rate over the selected rolling window
 * (7D / 15D / 30D / Season) times his remaining scheduled games in the period, summed per side. All numbers come from `src/domain/tradeImpact.ts`.
 */
export function TradeImpact({ incoming, outgoing, gameDates, periodName, periodEnd }: { incoming: string[]; outgoing: string[]; /** Dates of the player's games in the whole selected period (played or not). */ gameDates: (id: string, side: 'in' | 'out') => string[]; periodName: string; periodEnd: string }) {
  const { state, resolve, openSettings } = useApp();
  const rater = usePlayerRater();
  const [window, setWindow] = useState<RaterPeriodKey>('s');
  const [logs, setLogs] = useState<Record<number, GameLogResult>>({});

  const goalieNhlIds = useMemo(() => {
    const ids = new Set<number>();
    for (const id of [...incoming, ...outgoing]) {
      const p = resolve(id);
      if (p?.nhlId !== undefined && p.positions.includes('G')) ids.add(p.nhlId);
    }
    return [...ids].sort((a, b) => a - b);
  }, [incoming, outgoing, resolve]);
  useEffect(() => {
    let live = true;
    for (const n of goalieNhlIds) void fetchLog(n).then((r) => live && setLogs((prev) => (prev[n] === r ? prev : { ...prev, [n]: r })));
    return () => {
      live = false;
    };
  }, [goalieNhlIds]);

  // Remaining games only (2026-12-03): games already played in the period never count toward the projected impact.
  const from = remainingFrom(easternToday(), rater.file?.gamesThrough);
  const build = (id: string, side: 'in' | 'out'): ImpactPlayer | undefined => {
    const all = gameDates(id, side);
    const sch = remainingGameDates(all, from).length;
    const p = resolve(id);
    if (!p) return undefined;
    const kind = p.positions.includes('G') ? 'G' : 'S';
    const logRes = p.nhlId === undefined ? undefined : logs[p.nhlId];
    const log = logRes?.status === 'ok' ? logRes.file : undefined;
    const defenseman = kind === 'S' && p.nhlId !== undefined && rater.file?.skaters[`nhl-${p.nhlId}`]?.pos === 'D';
    return {
      id, name: p.name, kind, defenseman, scheduled: sch, periodGames: all.length, share: kind === 'S' ? 1 : appearanceShare(log),
      rate: rateSample(rater.file, p.nhlId, kind, window),
    };
  };
  const ins = useMemo(() => incoming.map((id) => build(id, 'in')).filter((p): p is ImpactPlayer => p !== undefined), [incoming, gameDates, from, resolve, logs, rater.file, window]); // eslint-disable-line react-hooks/exhaustive-deps
  const outs = useMemo(() => outgoing.map((id) => build(id, 'out')).filter((p): p is ImpactPlayer => p !== undefined), [outgoing, gameDates, from, resolve, logs, rater.file, window]); // eslint-disable-line react-hooks/exhaustive-deps

  const periodOver = from > periodEnd;
  const started = !periodOver && ins.concat(outs).some((p) => (p.periodGames ?? 0) > p.scheduled);
  const scoring = state.scoring;
  const projected = useMemo(() => projectedImpact(ins, outs, scoring.skater, scoring.goalie), [ins, outs, scoring]);
  const winDef = RATE_WINDOWS.find((w) => w.id === window)!;
  const range = window === 's' ? undefined : rater.file?.periods[window];
  const winLabel = winDef.label === 'Season' ? 'Season' : `${winDef.label}`;
  const hasGoalie = ins.concat(outs).some((p) => p.kind === 'G');

  let body;
  if (incoming.length === 0 || outgoing.length === 0) {
    body = (
      <div className="small muted impact-note impact-prompt">
        Add at least one player and drop at least one player to see the projected production.
      </div>
    );
  } else if (!isScoringComplete(scoring)) {
    body = (
      <div className="stack" style={{ gap: 8 }}>
        <div className="small muted">Confirm your scoring categories in League Settings to see the projected production.</div>
        <div>
          <button className="btn small primary" onClick={openSettings}>
            League Settings
          </button>
        </div>
      </div>
    );
  } else if (!rater.ready) {
    body = <div className="small muted impact-note">Loading player statistics…</div>;
  } else if (!rater.file) {
    body = <div className="small muted impact-note">Player statistics are not available right now.</div>;
  } else {
    body = (
      <>
        <div className="small muted impact-basis">
          <b>{winLabel}</b> rate{range ? ` (${shortDate(range.from)}–${shortDate(range.to)})` : ' (full season)'} × games remaining in {periodName}
          {started ? ` (from ${shortDate(from)})` : ''}
        </div>
        <SideList label="Out" players={outs} onIr={(id) => state.roster.find((e) => e.playerId === id)?.onIr === true} />
        <SideList label="In" players={ins} />
        {periodOver ? (
          <div className="small muted impact-note">{periodName} has no games left, so there is nothing to project.</div>
        ) : (
          <>
            <ProjectedTable projected={projected} />
            {projected.noRate.length > 0 && (
              <div className="small muted impact-note">
                {projected.noRate.join(', ')} {projected.noRate.length === 1 ? 'has' : 'have'} no games in the {winLabel} window, so {projected.noRate.length === 1 ? 'that player’s' : 'those players’'} rates are unavailable. Try a longer window.
              </div>
            )}
            {hasGoalie && <div className="small muted impact-note">Goalie games are an estimate: remaining team games × the share of his team’s games he has played this season.</div>}
          </>
        )}
      </>
    );
  }

  return (
    <div className="impact-proj">
      <div className="impact-head">
        <h3>Projected Production</h3>
        <InfoTip label="How projected production is calculated">
          <b>Projected Production</b>
          <span>
            Each player’s per-game rate in the selected window (rolling calendar days, ending at the latest completed game night) times his remaining scheduled games in the selected period, added up for the players coming in and going out. Games already played in the period don’t count; today’s games do until the data reports them complete. Changing the window changes the rate, never the games.
          </span>
          <span>
            A player with no games in the window has no rate there (shown as n/a), never zero. Save percentage and goals-against average are calculated from projected saves, shots against, goals against and minutes, never by multiplying a percentage. Averages such as time on ice have no projected total.
          </span>
          <span>
            Goalie games are an estimate: remaining team games times the share of his team’s games he has appeared in this season. It doesn’t know who will start.
          </span>
        </InfoTip>
        <div className="impact-window" role="group" aria-label="Rate window">
          {RATE_WINDOWS.map((w) => (
            <button key={w.id} type="button" className={window === w.id ? 'on' : ''} aria-pressed={window === w.id} onClick={() => setWindow(w.id)}>
              {w.label}
            </button>
          ))}
        </div>
      </div>
      {body}
    </div>
  );
}

function SideList({ label, players, onIr }: { label: string; players: ImpactPlayer[]; onIr?: (id: string) => boolean }) {
  return (
    <div className="impact-side small">
      <span className="impact-side-label">{label}</span>
      {players.map((p) => {
        const g = projectedGames(p);
        return (
          <span key={p.id} className="impact-player">
            <b>{p.name}</b>
            {onIr?.(p.id) && <span className="badge">IR</span>}
            <span className="muted">
              {' '}
              {p.periodGames !== undefined && p.periodGames > p.scheduled ? `${p.scheduled} of ${p.periodGames} games left` : `${p.scheduled} ${p.scheduled === 1 ? 'game' : 'games'}`}
              {p.kind === 'G' && g !== null && p.scheduled > 0 && ` · ~${g.toFixed(1)} est.`}
            </span>
          </span>
        );
      })}
    </div>
  );
}

function ProjectedTable({ projected }: { projected: ReturnType<typeof projectedImpact> }) {
  const groups = [
    { key: 'S', title: 'Skaters', rows: projected.skater },
    { key: 'G', title: 'Goalies', rows: projected.goalie },
  ].filter((g) => g.rows.length > 0);
  if (groups.length === 0) return <div className="small muted impact-note">No scoring categories apply to these players.</div>;
  const cell = (r: ProjectedRow, v: number | null, den: number | null | undefined, basis?: { rate: number; games: number }) =>
    v === null ? (
      <span className="muted" title={r.missing.length ? `No reliable data for ${r.missing.join(', ')}` : undefined}>{r.missing.length ? 'n/a' : '—'}</span>
    ) : (
      <>
        {formatValue(r.id, v, 'total')}
        {r.kind === 'ratio' && den !== null && den !== undefined && <small>{`${den.toFixed(r.denLabel === 'SA' ? 0 : 1)} ${r.denLabel}`}</small>}
        {r.kind === 'count' && basis && <small>{`${formatValue(r.id, basis.rate, 'rate')} × ${basis.games.toFixed(Number.isInteger(basis.games) ? 0 : 1)}`}</small>}
      </>
    );
  return (
    <div className="table-wrap">
      <table className="impact-table">
        <thead>
          <tr>
            <th>Category</th>
            <th className="n">Out</th>
            <th className="n">In</th>
            <th className="n">Net</th>
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => (
            <Fragment key={g.key}>
              {groups.length > 1 && (
                <tr className="impact-group">
                  <th colSpan={4}>{g.title}</th>
                </tr>
              )}
              {g.rows.map((r) => {
                const d = r.net === null ? undefined : formatDelta(r.id, r.net, r.lower, 'total');
                return (
                  <tr key={r.id}>
                    <td title={r.title}>
                      <b>{r.label}</b>
                    </td>
                    {r.kind === 'average' ? (
                      <td colSpan={3} className="n muted small">per game only</td>
                    ) : (
                      <>
                        <td className="n">{cell(r, r.out, r.outDen, r.outBasis)}</td>
                        <td className="n">{cell(r, r.incoming, r.inDen, r.inBasis)}</td>
                        <td className="n">{d ? <span className={toneClass(d.tone)}>{d.text}</span> : <span className="muted">{r.missing.length ? 'n/a' : '—'}</span>}</td>
                      </>
                    )}
                  </tr>
                );
              })}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}
