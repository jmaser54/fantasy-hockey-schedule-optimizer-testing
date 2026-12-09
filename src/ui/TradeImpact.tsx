import { useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { easternToday } from '../domain/dates.ts';
import {
  availableBases, customWindow, effectiveBasis, parseCustomDays, rateSampleFor, RATE_BASES, seasonAvailable, CUSTOM_DAYS_MAX, CUSTOM_DAYS_MIN,
  type RateBasis,
} from '../domain/productionRate.ts';
import { isScoringComplete } from '../domain/scoring.ts';
import {
  categorySummary, formatDelta, formatValue, projectedImpact, remainingFrom, remainingGameDates,
  type CategorySummary, type ImpactPlayer, type PlayerLine, type ProjectedRow,
} from '../domain/tradeImpact.ts';
import type { Player } from '../domain/types.ts';
import { PosBadges } from './common.tsx';
import { useApp } from './context.ts';
import { PlayerName } from './PlayerCard.tsx';
import { usePlayerRater } from './usePlayerRater.ts';
import { useRateSources } from './useRateSources.ts';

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

/** The user's production-basis choice: `basis` null until they pick one (the default then depends on the season), and the Custom day count, kept while they switch bases. */
export interface RateChoice {
  basis: RateBasis | null;
  customDays: number;
}
/** The basis in use and what the selector needs to show it. */
export interface RateInfo {
  basis: RateBasis;
  bases: RateBasis[];
  customDays: number;
  /** Current-season data exists (Season and Custom are offered). */
  seasonData: boolean;
  /** The completed season Last Season reads (e.g. "20252026"), if there is one. */
  lastSeason: string | undefined;
  /** The rates' files have loaded. */
  ready: boolean;
  /** The latest complete game night in the snapshot: where a Custom window ends. */
  anchor: string | null | undefined;
}

/**
 * The players of the tested trade with their remaining scheduled games in the selected period (NHL schedule only: the user's lineup capacity plays no part) and their
 * production rate under the selected production basis (productionRate.ts; the same read for every player of both sides). Games already played never count (`remainingFrom`),
 * so the games that built a rate are never projected again.
 */
export function useTradeEntries(incoming: string[], outgoing: string[], gameDates: (id: string, side: 'in' | 'out') => string[], choice: RateChoice, periodEnd: string) {
  const { resolve, state } = useApp();
  const rater = usePlayerRater();
  const from = remainingFrom(easternToday(), rater.file?.gamesThrough);
  // Until the current season's file has loaded the default is the season's own (nothing else is fetched meanwhile).
  const seasonData = rater.ready ? seasonAvailable(rater.file) : true;
  const basis = effectiveBasis(choice.basis, seasonData);
  const nhlIds = [...incoming, ...outgoing].flatMap((id) => {
    const p = resolve(id);
    return p && !p.positions.includes('G') && p.nhlId !== undefined ? [p.nhlId] : [];
  });
  const { ready, sources, lastSeason } = useRateSources({ basis, customDays: choice.customDays }, rater.file, nhlIds);
  const sel = { basis, customDays: choice.customDays };
  const entries = (ids: string[], side: 'in' | 'out'): TradeEntry[] =>
    ids.flatMap((id) => {
      const p = resolve(id);
      if (!p) return [];
      const onIr = side === 'out' && state.roster.find((e) => e.playerId === id)?.onIr === true;
      if (p.positions.includes('G')) return [{ id, name: p.name, positions: p.positions, onIr }];
      const all = gameDates(id, side);
      const defenseman = p.nhlId !== undefined && rater.file?.skaters[`nhl-${p.nhlId}`]?.pos === 'D';
      return [{ id, name: p.name, positions: p.positions, onIr, impact: { id, name: p.name, defenseman, scheduled: remainingGameDates(all, from).length, periodGames: all.length, rate: rateSampleFor(sel, sources, p.nhlId) } }];
    });
  const ins = entries(incoming, 'in'), outs = entries(outgoing, 'out');
  const rate: RateInfo = { basis, bases: availableBases(seasonData), customDays: choice.customDays, seasonData, lastSeason, ready, anchor: rater.file?.gamesThrough };
  return { ins, outs, rater, rate, periodOver: from > periodEnd };
}

/** "2 of 3 games left"; a goalie has no text at all, his name is the end of his row. */
function gamesText(e: TradeEntry): string | undefined {
  const p = e.impact;
  if (!p) return undefined;
  return p.periodGames !== undefined && p.periodGames > p.scheduled ? `${p.scheduled} of ${p.periodGames} games left` : `${p.scheduled} ${p.scheduled === 1 ? 'game' : 'games'}`;
}

/** A trade player's name; opens the Player Card (plain text for a player without an NHL id). Presentation only: the id is resolved from the directory. */
function Named({ id, name }: { id: string; name: string }) {
  const { resolve } = useApp();
  return <PlayerName nhlId={resolve(id)?.nhlId} name={name} />;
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
            <b><Named id={e.id} name={e.name} /></b> <PosBadges positions={e.positions} />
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
 * The production-basis controls (Season / Last Season / Custom and the Custom day count). They govern both Projected Production and Projection Breakdown, so they sit with Projected
 * Production at the top (2026-12-09); the markup, options and behavior are unchanged from when they were in the Projection Breakdown header.
 */
export function ProductionControls({ rate, onBasis, onCustomDays }: { rate: RateInfo; onBasis: (b: RateBasis) => void; onCustomDays: (n: number) => void }) {
  // What was typed in the Custom box; the count in use only changes when it is a whole number from 1 to 365, and it is kept when another basis is chosen and Custom returns.
  const [draft, setDraft] = useState(String(rate.customDays));
  const draftValid = parseCustomDays(draft) !== null;
  return (
    <div className="impact-controls">
        <div className="impact-window" role="group" aria-label="Production basis">
          {RATE_BASES.filter((b) => rate.bases.includes(b.id)).map((b) => (
            <button key={b.id} type="button" data-label={b.label} className={rate.basis === b.id ? 'on' : ''} aria-pressed={rate.basis === b.id} onClick={() => onBasis(b.id)}>
              {b.label}
            </button>
          ))}
        </div>
        <div className="impact-custom-slot">
      {rate.basis === 'custom' && (
        <label className="impact-custom small">
          <span className="impact-custom-last">Last</span>
          <input
            type="text"
            inputMode="numeric"
            aria-label="Custom production days"
            aria-invalid={!draftValid}
            title={`A whole number of days, ${CUSTOM_DAYS_MIN} to ${CUSTOM_DAYS_MAX}`}
            value={draft}
            maxLength={3}
            onChange={(e) => {
              setDraft(e.target.value);
              const n = parseCustomDays(e.target.value);
              if (n !== null) onCustomDays(n);
            }}
            onBlur={() => setDraft(String(rate.customDays))}
          />
          <span className="impact-custom-days">Days</span>
        </label>
      )}
        </div>
        </div>
  );
}

const seasonLabel = (s: string | undefined) => (s && s.length === 8 ? `${s.slice(0, 4)}–${s.slice(6)}` : '');

/**
 * Projected production: each skater's rate under the selected production basis times his own remaining games, summed per side, with every player's calculation shown under the
 * total. Goalies are not part of it.
 */
export function ProjectedProduction({ ins, outs, rater, rate, periodName, periodOver }: {
  ins: TradeEntry[]; outs: TradeEntry[]; rater: ReturnType<typeof usePlayerRater>; rate: RateInfo; periodName: string; periodOver: boolean;
}) {
  const { state, openSettings, data } = useApp();
  const scoring = state.scoring;
  const inP = useMemo(() => ins.flatMap((e) => (e.impact ? [e.impact] : [])), [ins]);
  const outP = useMemo(() => outs.flatMap((e) => (e.impact ? [e.impact] : [])), [outs]);
  const projected = useMemo(() => projectedImpact(inP, outP, scoring.skater), [inP, outP, scoring]);
  const baseLabel = RATE_BASES.find((b) => b.id === rate.basis)!.label;
  const win = rate.basis === 'custom' && rate.anchor ? customWindow(rate.anchor, rate.customDays) : undefined;
  const detail =
    rate.basis === 'season' ? seasonLabel(data.season)
    : rate.basis === 'last-season' ? seasonLabel(rate.lastSeason) || 'not available'
    : `last ${rate.customDays} ${rate.customDays === 1 ? 'day' : 'days'}, ${win ? `${shortDate(win.from)}–${shortDate(win.to)}` : 'no games yet'}; this season’s games only`;
  const noRateWhere = rate.basis === 'season' ? 'this season' : rate.basis === 'last-season' ? 'last season' : `the last ${rate.customDays} ${rate.customDays === 1 ? 'day' : 'days'}`;

  // The results last shown for this trade. While another basis' statistics load they stay on screen (dimmed) instead of collapsing to a one-line message: that collapse shrank the
  // page and made the browser clamp the scroll position, so tapping Last Season or Custom jumped the screen (2026-12-07).
  const shown = useRef<{ key: string; node: ReactNode }>();
  const shownKey = `${[...inP, ...outP].map((x) => x.id).join('|')}#${scoring.skater.join(',')}#${periodName}`;

  let body: ReactNode;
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
  } else if (!rater.ready || !rate.ready) {
    body =
      shown.current?.key === shownKey ? (
        <div className="pp-body pp-stale" aria-busy="true">
          {shown.current.node}
        </div>
      ) : (
        <div className="small muted pp-note">Loading player statistics…</div>
      );
  } else if (!rater.file) {
    body = <div className="small muted pp-note">Player statistics are not available right now.</div>;
  } else if (periodOver) {
    body = <div className="small muted pp-note">{periodName} has no games left, so there is nothing to project.</div>;
  } else if (projected.rows.length === 0) {
    body = <div className="small muted pp-note">No skater scoring categories apply.</div>;
  } else {
    const results = (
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
            {projected.noRate.join(', ')} {projected.noRate.length === 1 ? 'has' : 'have'} no games in {noRateWhere}, so {projected.noRate.length === 1 ? 'that player’s' : 'those players’'} rates are unavailable.
          </div>
        )}
        <div className="small muted pp-note">Each line is a player’s per-game rate × their own remaining games. A side’s total is the sum of its players. Goalies aren’t projected.</div>
      </>
    );
    body = <div className="pp-body">{results}</div>;
    shown.current = { key: shownKey, node: results };
  }

  return (
    <section className="tl-card tl-production">
      <div className="tl-card-head">
        <h3>Projection Breakdown</h3>
      </div>
      <div className="small muted impact-basis">
        <b>{baseLabel}</b> rate ({detail}) × games remaining in {periodName}
      </div>
      {body}
    </section>
  );
}

/**
 * The category comparison table (Trade Lab's Projected Production, and the Matchup Planner's results in the same form): one row for each side, each category's total, the change under them and the
 * record. `summary` is `categorySummary`'s result (the "in" side is the user's team); `out` and `incoming` are the row headers.
 */
export function CategoryTable({ summary, out, incoming, label = 'Projected Production' }: { summary: CategorySummary; out: ReactNode; incoming: ReactNode; label?: string }) {
  const { wins, losses, ties } = summary.record;
  const total = (v: number | null, id: string, bold: boolean) => (v === null ? <span className="muted">n/a</span> : bold ? <b>{formatValue(id, v, 'total')}</b> : formatValue(id, v, 'total'));
  const last = summary.columns.length - 1;
  // The category's position, so the phone layout (categories as rows) can place each cell by CSS without a second copy of the table.
  const at = (i: number) => ({ '--i': i }) as CSSProperties;
  const recState = wins > losses ? 'good' : losses > wins ? 'bad' : 'even';
  return (
    <div className="table-wrap tcs" role="region" aria-label={label} tabIndex={0}>
      <table className="tcs-table">
        <tbody>
          <tr className="tcs-head">
            <th className="tcs-names"><span className="sr-only">Players</span></th>
            {summary.columns.map((c, i) => (
              <th key={c.id} scope="col" style={at(i)} className={`tcs-num${i === last ? ' tcs-last' : ''}`} title={c.title}>{c.label}</th>
            ))}
            <td rowSpan={3} className="tcs-recc">
              <span className={`tcs-rec ${recState}`} data-record data-state={recState} aria-label={`Projected category record: ${wins} better, ${losses} worse, ${ties} unchanged`}>{wins}–{losses}–{ties}</span>
            </td>
          </tr>
          {([['out', out], ['in', incoming]] as const).map(([side, names]) => (
            <tr key={side} data-side={side}>
              <th scope="row" className="tcs-names">{names}</th>
              {summary.columns.map((c, i) => (
                <td key={c.id} style={at(i)} className={`tcs-num${i === last ? ' tcs-last' : ''}`} data-cat={c.label}>{total(side === 'out' ? c.out : c.incoming, c.id, c.winner === side)}</td>
              ))}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="tcs-impact">
            <td className="tcs-names" />
            {summary.columns.map((c, i) => (
              <td key={c.id} style={at(i)} className="tcs-num" data-cat={c.label} data-impact>
                {c.delta ? <span className={`tcs-delta ${toneClass(c.delta.tone)}`}>{c.delta.text}</span> : <span className="muted">n/a</span>}
              </td>
            ))}
            <td className="tcs-recc" />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/**
 * Projected Production, the category comparison at the top of the results (2026-12-08; the detailed section below is Projection Breakdown): one row for the players going out and one for those coming in, each category's projected total, the change in
 * the user's total under them and the category record. A presentation of `projectedImpact`, the same function with the same players and categories as Projected Production below:
 * it adds no calculation. Shown only when that section shows its results; while another basis loads the last one stays on screen, dimmed.
 */
export function CategorySummary({ ins, outs, rater, rate, onBasis, onCustomDays, periodOver }: { ins: TradeEntry[]; outs: TradeEntry[]; rater: ReturnType<typeof usePlayerRater>; rate: RateInfo; onBasis: (b: RateBasis) => void; onCustomDays: (n: number) => void; periodOver: boolean }) {
  const { state } = useApp();
  const scoring = state.scoring;
  const inP = useMemo(() => ins.flatMap((e) => (e.impact ? [e.impact] : [])), [ins]);
  const outP = useMemo(() => outs.flatMap((e) => (e.impact ? [e.impact] : [])), [outs]);
  const projected = useMemo(() => projectedImpact(inP, outP, scoring.skater), [inP, outP, scoring]);
  const summary = useMemo(() => categorySummary(projected.rows), [projected]);
  const shown = useRef<{ key: string; node: ReactNode }>();
  const key = `${[...inP, ...outP].map((x) => x.id).join('|')}#${scoring.skater.join(',')}`;
  const loading = !rater.ready || !rate.ready;
  const canShow = (inP.length > 0 || outP.length > 0) && isScoringComplete(scoring) && !!rater.file && !periodOver && summary.columns.length > 0;
  // The heading and the production controls are always shown (they govern this section and Projection Breakdown); only the table depends on the results being ready.
  const frame = (table: ReactNode) => (
    <section className="tcs-section">
      <div className="tl-card-head">
        <h3>Projected Production</h3>
        <ProductionControls rate={rate} onBasis={onBasis} onCustomDays={onCustomDays} />
      </div>
      {table}
    </section>
  );
  if (loading) return frame(shown.current?.key === key ? <div className="pp-stale tcs-stale" aria-busy="true">{shown.current.node}</div> : null);
  if (!canShow) return frame(null);
  const names = (list: ImpactPlayer[]) => (list.length === 0 ? <span className="muted">No skaters</span> : list.map((p) => <span key={p.id} className="tcs-name"><Named id={p.id} name={p.name} /></span>));
  const node = <CategoryTable summary={summary} out={names(outP)} incoming={names(inP)} />;
  shown.current = { key, node };
  return frame(node);
}
