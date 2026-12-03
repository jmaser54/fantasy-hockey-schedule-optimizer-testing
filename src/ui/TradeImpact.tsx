import { Fragment, useEffect, useMemo, useState } from 'react';
import { loadGameLog, type GameLogResult } from '../data/load.ts';
import { easternToday } from '../domain/dates.ts';
import { isScoringComplete } from '../domain/scoring.ts';
import {
  appearanceShare, BASES, formatDelta, formatValue, perGameComparison, projectedGames, projectedImpact, RECENT_BASES, recentSample, remainingFrom, remainingGameDates, seasonSample,
  type ImpactPlayer, type PerGameRow, type ProjectedRow,
} from '../domain/tradeImpact.ts';
import { InfoTip, PosBadges } from './common.tsx';
import { useApp } from './context.ts';
import { usePlayerRater } from './usePlayerRater.ts';

/** One game-log request per player per visit (a failed one is tried again next time). */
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
 * Category impact of the tested trade (2026-12-03): what the incoming players add and the outgoing players take away, category by category, over the selected period
 * (projected totals), plus the per-game production behind it (season and recent form). All numbers come from `src/domain/tradeImpact.ts`.
 */
export function TradeImpact({ incoming, outgoing, gameDates, periodName, periodEnd }: { incoming: string[]; outgoing: string[]; /** Dates of the player's games in the whole selected period (played or not). */ gameDates: (id: string, side: 'in' | 'out') => string[]; periodName: string; periodEnd: string }) {
  const { state, resolve, openSettings } = useApp();
  const rater = usePlayerRater();
  const [logs, setLogs] = useState<Record<number, GameLogResult>>({});
  const [picks, setPicks] = useState<Record<string, string>>({});

  const nhlIds = useMemo(() => {
    const ids = new Set<number>();
    for (const id of [...incoming, ...outgoing]) {
      const n = resolve(id)?.nhlId;
      if (n !== undefined) ids.add(n);
    }
    return [...ids].sort((a, b) => a - b);
  }, [incoming, outgoing, resolve]);
  useEffect(() => {
    let live = true;
    for (const n of nhlIds) void fetchLog(n).then((r) => live && setLogs((prev) => (prev[n] === r ? prev : { ...prev, [n]: r })));
    return () => {
      live = false;
    };
  }, [nhlIds]);
  const logsPending = nhlIds.some((n) => logs[n] === undefined);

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
    const defenseman = kind === 'S' && (p.nhlId !== undefined && rater.file?.skaters[`nhl-${p.nhlId}`]?.pos === 'D' ? true : log?.d === true);
    return {
      id, name: p.name, kind, defenseman, scheduled: sch, periodGames: all.length, share: kind === 'S' ? 1 : appearanceShare(log),
      season: seasonSample(rater.file, p.nhlId, kind),
      recent: Object.fromEntries(RECENT_BASES.map((b) => [b.id, recentSample(log, b.games)])),
    };
  };
  const ins = useMemo(() => incoming.map((id) => build(id, 'in')).filter((p): p is ImpactPlayer => p !== undefined), [incoming, gameDates, from, resolve, logs, rater.file]); // eslint-disable-line react-hooks/exhaustive-deps
  const outs = useMemo(() => outgoing.map((id) => build(id, 'out')).filter((p): p is ImpactPlayer => p !== undefined), [outgoing, gameDates, from, resolve, logs, rater.file]); // eslint-disable-line react-hooks/exhaustive-deps

  const periodOver = from > periodEnd;
  const started = !periodOver && (ins.concat(outs).some((p) => (p.periodGames ?? 0) > p.scheduled));
  const scoring = state.scoring;
  const projected = useMemo(() => projectedImpact(ins, outs, scoring.skater, scoring.goalie), [ins, outs, scoring]);

  let body;
  if (incoming.length === 0 && outgoing.length === 0) {
    body = <div className="panel-body small muted">Add or drop players below to see how the trade changes each of your league’s categories.</div>;
  } else if (!isScoringComplete(scoring)) {
    body = (
      <div className="panel-body stack" style={{ gap: 8 }}>
        <div className="small muted">Confirm your scoring categories in League Settings to see the category impact.</div>
        <div>
          <button className="btn small primary" onClick={openSettings}>
            League Settings
          </button>
        </div>
      </div>
    );
  } else if (!rater.ready) {
    body = <div className="panel-body small muted">Loading player statistics…</div>;
  } else if (!rater.file) {
    body = <div className="panel-body small muted">Season statistics are not available right now.</div>;
  } else {
    const kinds = (['S', 'G'] as const).filter((k) => ins.some((p) => p.kind === k) && outs.some((p) => p.kind === k));
    body = (
      <div className="impact-body">
        <div className="impact-sides">
          <SideList label="Out" players={outs} onIr={(id) => state.roster.find((e) => e.playerId === id)?.onIr === true} />
          <SideList label="In" players={ins} />
        </div>

        <div className="impact-block impact-proj">
          <h3>Projected production</h3>
          <div className="small muted">Season rate × games remaining in {periodName}{started ? ` (from ${shortDate(from)})` : ''}</div>
          {periodOver ? <div className="small muted impact-note">{periodName} has no games left, so there is nothing to project.</div> : <ProjectedTable projected={projected} />}
        </div>

        <div className="impact-block impact-pergame">
          <h3>Production per game</h3>
          <div className="small muted">Season, and recent form for context</div>
          {kinds.length === 0 && <div className="small muted impact-note">Drop and add players of the same kind (skaters or goalies) to compare their per-game production.</div>}
          {kinds.map((k) => {
            const outList = outs.filter((p) => p.kind === k), inList = ins.filter((p) => p.kind === k);
            const o = outList.find((p) => p.id === picks[`${k}-out`]) ?? outList[0]!;
            const i = inList.find((p) => p.id === picks[`${k}-in`]) ?? inList[0]!;
            const ids = k === 'S' ? scoring.skater : scoring.goalie;
            return (
              <div key={k} className="impact-pair">
                {(outList.length > 1 || inList.length > 1) && (
                  <div className="impact-pick small">
                    {outList.length > 1 ? <PlayerPick label="Out" value={o.id} players={outList} onChange={(id) => setPicks((x) => ({ ...x, [`${k}-out`]: id }))} /> : <span><b>Out</b> {o.name}</span>}
                    {inList.length > 1 ? <PlayerPick label="In" value={i.id} players={inList} onChange={(id) => setPicks((x) => ({ ...x, [`${k}-in`]: id }))} /> : <span><b>In</b> {i.name}</span>}
                  </div>
                )}
                {kinds.length > 1 && <div className="impact-kind small muted">{k === 'S' ? 'Skaters' : 'Goalies'}</div>}
                <PerGameTable rows={perGameComparison(o, i, ids)} pending={logsPending} />
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <section className="panel impact">
      <div className="panel-head">
        <h2>Category Impact</h2>
        <InfoTip label="How category impact is calculated">
          <b>Category Impact</b>
          <span>
            Projected production is each player’s full-season per-game rate times his remaining scheduled games in the selected period (games already played don’t count; today’s games do until the data reports them complete), added up for the players coming in and going out. Goalie games are
            scaled by the share of his team’s games he has played this season.
          </span>
          <span>Save percentage and goals-against average are calculated from projected saves, shots against, goals against and minutes, never by multiplying a percentage. Averages such as time on ice have no projected total.</span>
          <span>Last 20, 10 and 5 games are the player’s most recent appearances. They are shown for context and don’t change the projection.</span>
        </InfoTip>
      </div>
      {body}
    </section>
  );
}

function SideList({ label, players, onIr }: { label: string; players: ImpactPlayer[]; onIr?: (id: string) => boolean }) {
  const { resolve } = useApp();
  return (
    <div className="impact-side">
      <span className="impact-side-label">{label}</span>
      {players.length === 0 && <span className="small muted">—</span>}
      {players.map((p) => {
        const r = resolve(p.id);
        const g = projectedGames(p);
        return (
          <div key={p.id} className="impact-player">
            <span className="impact-name">{p.name}</span> {r && <PosBadges positions={r.positions} />}
            {onIr?.(p.id) && <span className="badge">IR</span>}
            <span className="small muted impact-games">
              {p.periodGames !== undefined && p.periodGames > p.scheduled ? `${p.scheduled} of ${p.periodGames} games left` : `${p.scheduled} ${p.scheduled === 1 ? 'game' : 'games'}`}
              {p.kind === 'G' && g !== null && p.scheduled > 0 && ` · ~${g.toFixed(1)} expected`}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function PlayerPick({ label, value, players, onChange }: { label: string; value: string; players: ImpactPlayer[]; onChange: (id: string) => void }) {
  return (
    <label className="impact-select">
      <b>{label}</b>
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={`${label} player`}>
        {players.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function ProjectedTable({ projected }: { projected: ReturnType<typeof projectedImpact> }) {
  const groups = [
    { key: 'S', title: 'Skaters', rows: projected.skater },
    { key: 'G', title: 'Goalies', rows: projected.goalie },
  ].filter((g) => g.rows.length > 0);
  if (groups.length === 0) return <div className="small muted impact-note">No scoring categories apply to these players.</div>;
  const cell = (r: ProjectedRow, v: number | null, den: number | null | undefined) =>
    v === null ? (
      <span className="muted" title={r.missing.length ? `No reliable data for ${r.missing.join(', ')}` : undefined}>{r.missing.length ? 'n/a' : '—'}</span>
    ) : (
      <>
        {formatValue(r.id, v, 'total')}
        {r.kind === 'ratio' && den !== null && den !== undefined && <small>{`${den.toFixed(r.denLabel === 'SA' ? 0 : 1)} ${r.denLabel}`}</small>}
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
                        <td className="n">{cell(r, r.out, r.outDen)}</td>
                        <td className="n">{cell(r, r.incoming, r.inDen)}</td>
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

function PerGameTable({ rows, pending }: { rows: PerGameRow[]; pending: boolean }) {
  if (rows.length === 0) return <div className="small muted impact-note">No scoring categories apply to these players.</div>;
  let anyShort = false;
  const table = (
    <div className="table-wrap">
      <table className="impact-table impact-pg">
        <thead>
          <tr>
            <th>Category</th>
            {BASES.map((b) => (
              <th key={b.id} className="n">{b.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td title={r.title}>
                <b>{r.label}</b>
              </td>
              {BASES.map((b) => {
                const c = r.cells[b.id];
                if (c.delta === null || c.out === null || c.incoming === null) {
                  return (
                    <td key={b.id} className="n">
                      <span className="muted">{pending && b.id !== 'season' ? '…' : 'n/a'}</span>
                    </td>
                  );
                }
                const d = formatDelta(r.id, c.delta, r.lower, 'rate');
                if (c.short) anyShort = true;
                return (
                  <td key={b.id} className={b.id === 'season' ? 'n' : 'n recent'} title={`${b.label}: ${formatValue(r.id, c.out, 'rate')} out, ${formatValue(r.id, c.incoming, 'rate')} in${c.short ? ` (fewer games than the window: ${c.outGames} out, ${c.inGames} in)` : ''}`}>
                    <span className={toneClass(d.tone)}>{d.text}</span>
                    {c.short && <span className="muted">*</span>}
                    <small>{`${formatValue(r.id, c.out, 'rate')}\u2009→\u2009${formatValue(r.id, c.incoming, 'rate')}`}</small>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  return (
    <>
      {table}
      {anyShort && <div className="small muted">* Fewer games than the window.</div>}
    </>
  );
}
