import { useMemo } from 'react';
import type { RaterPeriodKey } from '../data/format.ts';
import { easternToday } from '../domain/dates.ts';
import { isScoringComplete } from '../domain/scoring.ts';
import {
  formatDelta, formatValue, projectedImpact, rateSample, RATE_WINDOWS, remainingFrom, remainingGameDates,
  type ImpactPlayer, type PlayerLine, type ProjectedRow,
} from '../domain/tradeImpact.ts';
import type { Player } from '../domain/types.ts';
import { PosBadges } from './common.tsx';
import { useApp } from './context.ts';
import { usePlayerRater } from './usePlayerRater.ts';

const shortDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const toneClass = (t: 'good' | 'bad' | 'even') => (t === 'good' ? 'delta-pos' : t === 'bad' ? 'delta-neg' : 'impact-even');

/** A player in the tested trade. Goalies stay in the trade but have no `impact`: Trade Lab calculates nothing for them (owner decision 2026-12-03). */
export interface TradeEntry {
  id: string;
  name: string;
  positions: Player['positions'];
  onIr: boolean;
  impact?: ImpactPlayer;
}

/**
 * The players of the tested trade with their remaining scheduled games in the selected period (NHL schedule only: the user's lineup capacity plays no part) and their
 * production rate in the selected window. Games already played never count (`remainingFrom`).
 */
export function useTradeEntries(incoming: string[], outgoing: string[], gameDates: (id: string, side: 'in' | 'out') => string[], window: RaterPeriodKey, periodEnd: string) {
  const { resolve, state } = useApp();
  const rater = usePlayerRater();
  const from = remainingFrom(easternToday(), rater.file?.gamesThrough);
  const entries = (ids: string[], side: 'in' | 'out'): TradeEntry[] =>
    ids.flatMap((id) => {
      const p = resolve(id);
      if (!p) return [];
      const onIr = side === 'out' && state.roster.find((e) => e.playerId === id)?.onIr === true;
      if (p.positions.includes('G')) return [{ id, name: p.name, positions: p.positions, onIr }];
      const all = gameDates(id, side);
      const defenseman = p.nhlId !== undefined && rater.file?.skaters[`nhl-${p.nhlId}`]?.pos === 'D';
      return [{ id, name: p.name, positions: p.positions, onIr, impact: { id, name: p.name, defenseman, scheduled: remainingGameDates(all, from).length, periodGames: all.length, rate: rateSample(rater.file, p.nhlId, window) } }];
    });
  const ins = entries(incoming, 'in'), outs = entries(outgoing, 'out');
  return { ins, outs, rater, periodOver: from > periodEnd };
}

/** "2 of 3 games left"; a goalie has no text at all, his name is the end of his row. */
function gamesText(e: TradeEntry): string | undefined {
  const p = e.impact;
  if (!p) return undefined;
  return p.periodGames !== undefined && p.periodGames > p.scheduled ? `${p.scheduled} of ${p.periodGames} games left` : `${p.scheduled} ${p.scheduled === 1 ? 'game' : 'games'}`;
}

/** Who goes out and who comes in. */
export function TradeSummary({ ins, outs }: { ins: TradeEntry[]; outs: TradeEntry[] }) {
  const side = (label: 'Out' | 'In', list: TradeEntry[]) => (
    <div className={`ts-side ts-${label.toLowerCase()}`}>
      <span className="ts-label">{label}</span>
      {list.map((e) => {
        const g = gamesText(e);
        return (
          <div key={e.id} className="ts-player">
            <b>{e.name}</b> <PosBadges positions={e.positions} />
            {e.onIr && <span className="badge">IR</span>}
            {g && <span className="muted"> — {g}</span>}
          </div>
        );
      })}
    </div>
  );
  return (
    <div className="trade-summary">
      {side('Out', outs)}
      <span className="ts-arrow" aria-hidden="true">→</span>
      {side('In', ins)}
    </div>
  );
}

/** One player's own calculation: "0.40 × 2 = 0.8". */
function CalcLine({ row, l }: { row: ProjectedRow; l: PlayerLine }) {
  const avg = row.kind === 'average';
  return (
    <li className="pp-line">
      <span className="pp-name">{l.name}</span>
      <span className={`pp-calc${l.rate === null ? ' muted' : ''}`}>
        {l.rate === null ? 'n/a' : avg ? `${formatValue(row.id, l.rate, 'rate')} per game` : `${formatValue(row.id, l.rate, 'rate')} × ${l.games} = ${formatValue(row.id, l.value ?? 0, 'total')}`}
      </span>
    </li>
  );
}

function Side({ label, total, row, lines }: { label: string; total: number | null; row: ProjectedRow; lines: PlayerLine[] }) {
  const avg = row.kind === 'average';
  return (
    <div className={`pp-side pp-${label.toLowerCase()}`}>
      <div className="pp-total">
        <span className="pp-side-label">{label}</span>
        {!avg && <b>{total === null ? <span className="muted">n/a</span> : formatValue(row.id, total, 'total')}</b>}
      </div>
      {lines.length > 0 && (
        <ul className="pp-lines">
          {lines.map((l) => (
            <CalcLine key={l.id} row={row} l={l} />
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Projected production: each skater's rate in the selected rolling window times his own remaining games, summed per side, with every player's calculation shown under the
 * total. Goalies are not part of it.
 */
export function ProjectedProduction({ ins, outs, rater, window, onWindow, periodName, periodOver }: {
  ins: TradeEntry[]; outs: TradeEntry[]; rater: ReturnType<typeof usePlayerRater>; window: RaterPeriodKey; onWindow: (w: RaterPeriodKey) => void; periodName: string; periodOver: boolean;
}) {
  const { state, openSettings } = useApp();
  const scoring = state.scoring;
  const inP = useMemo(() => ins.flatMap((e) => (e.impact ? [e.impact] : [])), [ins]);
  const outP = useMemo(() => outs.flatMap((e) => (e.impact ? [e.impact] : [])), [outs]);
  const projected = useMemo(() => projectedImpact(inP, outP, scoring.skater), [inP, outP, scoring]);
  const winDef = RATE_WINDOWS.find((w) => w.id === window)!;
  const range = window === 's' ? undefined : rater.file?.periods[window];

  let body;
  if (inP.length === 0 && outP.length === 0) {
    body = <div className="small muted pp-note">Goalies aren’t projected in Trade Lab. Add or drop a skater to see projected production.</div>;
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
    body = <div className="small muted pp-note">Loading player statistics…</div>;
  } else if (!rater.file) {
    body = <div className="small muted pp-note">Player statistics are not available right now.</div>;
  } else if (periodOver) {
    body = <div className="small muted pp-note">{periodName} has no games left, so there is nothing to project.</div>;
  } else if (projected.rows.length === 0) {
    body = <div className="small muted pp-note">No skater scoring categories apply.</div>;
  } else {
    body = (
      <>
        <div className="pp-rows">
          {projected.rows.map((r) => {
            const d = r.net === null ? undefined : formatDelta(r.id, r.net, r.lower, 'total');
            return (
              <div key={r.id} className="pp-row" data-cat={r.label}>
                <div className="pp-head">
                  <span className="pp-cat">{r.title}</span>
                  <span className="pp-net">{r.kind === 'average' ? <span className="muted small">per game only</span> : d ? <span className={toneClass(d.tone)}>{d.text}</span> : <span className="muted">n/a</span>}</span>
                </div>
                <div className="pp-sides">
                  <Side label="Out" total={r.out} row={r} lines={r.outLines} />
                  <Side label="In" total={r.incoming} row={r} lines={r.inLines} />
                </div>
              </div>
            );
          })}
        </div>
        {projected.noRate.length > 0 && (
          <div className="small muted pp-note">
            {projected.noRate.join(', ')} {projected.noRate.length === 1 ? 'has' : 'have'} no games in the {winDef.label} window, so {projected.noRate.length === 1 ? 'that player’s' : 'those players’'} rates are unavailable. Try a longer window.
          </div>
        )}
        <div className="small muted pp-note">Each line is a player’s per-game rate × their own remaining games. A side’s total is the sum of its players. Goalies aren’t projected.</div>
      </>
    );
  }

  return (
    <section className="tl-card tl-production">
      <div className="tl-card-head">
        <h3>Projected Production</h3>
        <div className="impact-window" role="group" aria-label="Rate window">
          {RATE_WINDOWS.map((w) => (
            <button key={w.id} type="button" className={window === w.id ? 'on' : ''} aria-pressed={window === w.id} onClick={() => onWindow(w.id)}>
              {w.label}
            </button>
          ))}
        </div>
      </div>
      <div className="small muted impact-basis">
        <b>{winDef.label}</b> rate ({range ? `${shortDate(range.from)}–${shortDate(range.to)}` : 'full season'}) × games remaining in {periodName}
      </div>
      {body}
    </section>
  );
}
