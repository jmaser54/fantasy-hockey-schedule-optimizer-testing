import { useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { easternToday } from '../domain/dates.ts';
import {
  availableBases, effectiveBasis, goalieSampleFor, parseCustomDays, rateSampleFor, rateSelectionOf, RATE_BASES, seasonAvailable, CUSTOM_DAYS_MAX, CUSTOM_DAYS_MIN,
  type GoalieSample, type RateBasis,
} from '../domain/productionRate.ts';
import { goalieColumnsFor, type GoalieLine } from '../domain/matchupScore.ts';
import { isScoringComplete } from '../domain/scoring.ts';
import { resolveStatWindow, windowIssueText, type ResolvedWindow } from '../domain/statWindow.ts';
import {
  categorySummary, formatDelta, formatValue, projectedImpact, remainingFrom, remainingGameDates,
  type CategorySummary, type ImpactPlayer, type PlayerLine, type ProjectedRow,
} from '../domain/tradeImpact.ts';
import type { Player } from '../domain/types.ts';
import { PosBadges } from './common.tsx';
import { useApp } from './context.ts';
import { goalieReferenceColumns, GOALIE_MISSING_NOTE, GOALIE_NOTE_TRADE } from './goalieReference.tsx';
import { PlayerName } from './PlayerCard.tsx';
import { usePlayerRater } from './usePlayerRater.ts';
import { useRateSources } from './useRateSources.ts';

const shortDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const toneClass = (t: 'good' | 'bad' | 'even') => (t === 'good' ? 'delta-pos' : t === 'bad' ? 'delta-neg' : 'impact-even');

/**
 * A player in the tested trade. Goalies have no `impact` (Trade Lab projects nothing for them, owner decision 2026-12-03); since 2026-12-20 they carry `goalie`: their ACTUAL totals under the
 * selected production basis (`sample`, undefined: no games in it), shown as reference-only goalie categories next to the projected skater categories.
 */
export interface TradeEntry {
  id: string;
  name: string;
  positions: Player['positions'];
  onIr: boolean;
  impact?: ImpactPlayer;
  goalie?: { sample: GoalieSample | undefined };
}

/** The user's production-basis choice: `basis` null until they pick one (the default then depends on the season), and the Custom day count, kept while they switch bases. */
export interface RateChoice {
  basis: RateBasis | null;
  customDays: number;
  /** Custom range: the inclusive From and To as typed; unset until the user types (the range then starts as the default 30-day window). */
  from?: string;
  to?: string;
}
/** The `RateInfo` of a selection: the one place the window dates are resolved for the controls and the notes (Trade Lab and the Matchup Planner both build theirs here). */
export function rateInfoOf(sel: ReturnType<typeof rateSelectionOf>, basis: RateBasis, bases: RateBasis[], seasonData: boolean, lastSeason: string | undefined, ready: boolean, anchor: string | null | undefined): RateInfo {
  const window = basis === 'days' ? resolveStatWindow({ kind: 'days', days: sel.customDays }, anchor) : basis === 'range' ? resolveStatWindow({ kind: 'range', from: sel.from ?? '', to: sel.to ?? '' }, anchor) : undefined;
  return { basis, bases, customDays: sel.customDays, from: sel.from ?? '', to: sel.to ?? '', window, seasonData, lastSeason, ready, anchor };
}
/** The basis in use and what the selector needs to show it. */
export interface RateInfo {
  basis: RateBasis;
  bases: RateBasis[];
  customDays: number;
  /** Custom range: the From and To in use (the typed values, or the default window until the user types). */
  from: string;
  to: string;
  /** The dates the selected window covers, or why it has none (Last X days and Custom range only). */
  window: ResolvedWindow | undefined;
  /** Current-season data exists (the rate windows are offered). */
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
    return p && p.nhlId !== undefined ? [p.nhlId] : []; // goalies too: their actual totals under the basis are shown (reference only)
  });
  const sel = rateSelectionOf(choice, basis, rater.file?.gamesThrough);
  const { ready, sources, lastSeason } = useRateSources(sel, rater.file, nhlIds);
  const entries = (ids: string[], side: 'in' | 'out'): TradeEntry[] =>
    ids.flatMap((id): TradeEntry[] => {
      const p = resolve(id);
      if (!p) return [];
      const onIr = side === 'out' && state.roster.find((e) => e.playerId === id)?.onIr === true;
      if (p.positions.includes('G')) return [{ id, name: p.name, positions: p.positions, onIr, goalie: { sample: goalieSampleFor(sel, sources, p.nhlId) } }];
      const all = gameDates(id, side);
      const defenseman = p.nhlId !== undefined && rater.file?.skaters[`nhl-${p.nhlId}`]?.pos === 'D';
      return [{ id, name: p.name, positions: p.positions, onIr, impact: { id, name: p.name, defenseman, scheduled: remainingGameDates(all, from).length, periodGames: all.length, rate: rateSampleFor(sel, sources, p.nhlId) } }];
    });
  const ins = entries(incoming, 'in'), outs = entries(outgoing, 'out');
  const rate = rateInfoOf(sel, basis, availableBases(seasonData), seasonData, lastSeason, ready, rater.file?.gamesThrough);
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
  return <PlayerName nhlId={resolve(id)?.nhlId} name={name} readOnly />;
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
 * The production-basis controls (Season / Last season / Last X days / Custom range, with the day count or the From and To dates). They govern both Projected Production and Projection
 * Breakdown, so they sit with Projected Production at the top. Desktop: the four segments on one row with the inputs beside them; phone: a 2 x 2 grid of segments with the inputs on a
 * row of their own below. The inputs' slot keeps its size whichever basis is chosen, so switching bases never moves the page (2026-12-10).
 */
export function ProductionControls({ rate, onBasis, onCustomDays, onRange }: { rate: RateInfo; onBasis: (b: RateBasis) => void; onCustomDays: (n: number) => void; onRange: (from: string, to: string) => void }) {
  return (
    <div className="impact-controls">
      <div className="impact-window" role="group" aria-label="Production basis">
        {RATE_BASES.filter((b) => rate.bases.includes(b.id)).map((b) => (
          <button key={b.id} type="button" data-label={b.label} className={rate.basis === b.id ? 'on' : ''} aria-pressed={rate.basis === b.id} onClick={() => onBasis(b.id)}>
            {b.label}
          </button>
        ))}
      </div>
      <RateInputs rate={rate} onCustomDays={onCustomDays} onRange={onRange} />
    </div>
  );
}

/** The day count (Last X Days) or the two dates (Custom Range) of the chosen timeframe; empty for the others. Part of `ProductionControls`, and of a player's row in Individual Player Adjustments. */
export function RateInputs({ rate, onCustomDays, onRange }: { rate: RateInfo; onCustomDays: (n: number) => void; onRange: (from: string, to: string) => void }) {
  // What was typed in the day-count box; the count in use only changes when it is a whole number from 1 to 365, and it is kept when another basis is chosen and Last X days returns.
  const [draft, setDraft] = useState(String(rate.customDays));
  const draftValid = parseCustomDays(draft) !== null;
  const rangeBad = rate.basis === 'range' && rate.window && !rate.window.ok ? rate.window.issue : null;
  const anchor = rate.anchor ?? undefined;
  return (
    <div className="impact-slot">
      {rate.basis === 'days' && (
        <label className="impact-days small">
          <span>Last</span>
          <input
            type="text"
            inputMode="numeric"
            aria-label="Last X Days: number of days"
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
          <span>days</span>
        </label>
      )}
      {rate.basis === 'range' && (
        <div className="impact-range small">
          <label>
            <span>From</span>
            <input type="date" aria-label="Custom Range: from date" aria-invalid={!!rangeBad} max={anchor} value={rate.from} onChange={(e) => onRange(e.target.value, rate.to)} />
          </label>
          <label>
            <span>To</span>
            <input type="date" aria-label="Custom Range: to date" aria-invalid={!!rangeBad} max={anchor} value={rate.to} onChange={(e) => onRange(rate.from, e.target.value)} />
          </label>
        </div>
      )}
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
  const win = rate.window?.ok ? rate.window : undefined;
  const span = win ? `${shortDate(win.from)}–${shortDate(win.to)}` : rate.window && !rate.window.ok ? windowIssueText(rate.window.issue, rate.anchor) : 'no games yet';
  const detail =
    rate.basis === 'season' ? seasonLabel(data.season)
    : rate.basis === 'last-season' ? seasonLabel(rate.lastSeason) || 'not available'
    : rate.basis === 'days' ? `last ${rate.customDays} ${rate.customDays === 1 ? 'day' : 'days'}, ${span}; this season’s games only`
    : `${span}; this season’s games only`;
  const noRateWhere = rate.basis === 'season' ? 'this season' : rate.basis === 'last-season' ? 'last season' : rate.basis === 'days' ? `the last ${rate.customDays} ${rate.customDays === 1 ? 'day' : 'days'}` : 'that range';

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
        <div className="small muted pp-note">Each line is a player’s per-game rate × their own remaining games. A side’s total is the sum of its players.</div>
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
export interface ReferenceColumn {
  id: string;
  label: string;
  title: string;
  out: ReactNode;
  incoming: ReactNode;
  /** The side's value is incomplete (a player has no statistics): `**` at the far right of its cell. */
  outFlag?: boolean;
  inFlag?: boolean;
}
/**
 * `partial` marks a side's total in a category as an incomplete projection (`**` at the far right of that team's own cell; the page's note explains it); `reference` appends categories that are
 * shown but decide nothing (the Matchup Planner's goalie categories: not projected, no bold, no difference, never in the record), each labelled with a single `*` that the page's note
 * explains. `first` is the team listed first (the left column on a phone, the top row on a desktop): the Matchup Planner lists the user's team first. `onPick` makes every category label a
 * button that selects its calculation breakdown (`pickedId` is the selected one; goalie categories are `goalie:<id>`). `notProjected` is the number of league categories with no projected outcome
 * (shown after the record as "· n NP", nothing when 0). Trade Lab passes none of these.
 */
export function CategoryTable({ summary, out, incoming, label = 'Projected Production', partial, reference = [], first = 'out', sideNames, onPick, pickedId, notProjected = 0 }: { summary: CategorySummary; out: ReactNode; incoming: ReactNode; label?: string; partial?: { out: ReadonlySet<string>; in: ReadonlySet<string> }; reference?: readonly ReferenceColumn[]; first?: 'out' | 'in'; /** The sides in words, for the numbers' labels. */ sideNames?: { out: string; in: string }; /** Makes the labels (no side) and each side's numbers buttons. */ onPick?: (id: string, side?: 'out' | 'in') => void; pickedId?: string; notProjected?: number }) {
  const { wins, losses, ties } = summary.record;
  const flag = (id: string, side: 'out' | 'in') => (partial?.[side].has(id) ? <><span className="tcs-flag" aria-hidden="true">**</span><span className="sr-only"> (incomplete projection)</span></> : null);
  const total = (v: number | null, id: string, bold: boolean) =>
    v === null ? <span className="muted">n/a</span> : bold ? <b>{formatValue(id, v, 'total')}</b> : formatValue(id, v, 'total');
  const last = summary.columns.length + reference.length - 1;
  // The category's position, so the phone layout (categories as rows) can place each cell by CSS without a second copy of the table.
  const at = (i: number) => ({ '--i': i }) as CSSProperties;
  const recState = wins > losses ? 'good' : losses > wins ? 'bad' : 'even';
  const sides = (first === 'in' ? [['in', incoming], ['out', out]] : [['out', out], ['in', incoming]]) as ['out' | 'in', ReactNode][];
  const head = (id: string, text: ReactNode, title: string) =>
    onPick ? <button type="button" className="tcs-cat" aria-pressed={pickedId === id} aria-label={`Show how ${title} is calculated`} onClick={() => onPick(id)}>{text}</button> : text;
  const value = (id: string, title: string, side: 'out' | 'in', shown: string, content: ReactNode) =>
    onPick ? <button type="button" className="tcs-val" aria-label={`${sideNames?.[side] ?? ''} ${shown}: Show how ${title} is calculated`.trim()} onClick={() => onPick(id, side)}>{content}</button> : content;
  const text = (v: number | null, id: string) => (v === null ? 'n/a' : formatValue(id, v, 'total'));
  return (
    <div className="table-wrap tcs" role="region" aria-label={label} tabIndex={0}>
      <table className={`tcs-table${onPick ? ' tcs-flags' : ''}`}>
        <tbody>
          <tr className="tcs-head">
            <th className="tcs-names"><span className="sr-only">Players</span></th>
            {summary.columns.map((c, i) => (
              <th key={c.id} scope="col" style={at(i)} className={`tcs-num${i === last ? ' tcs-last' : ''}`} title={c.title}>{head(c.id, c.label, c.title)}</th>
            ))}
            {reference.map((c, j) => {
              const i = summary.columns.length + j;
              return (
                <th key={c.id} scope="col" style={at(i)} className={`tcs-num tcs-ref${i === last ? ' tcs-last' : ''}`}>
                  {onPick ? <button type="button" className="tcs-cat" aria-pressed={pickedId === `goalie:${c.id}`} aria-label={`Show how ${c.title} is calculated`} onClick={() => onPick(`goalie:${c.id}`)}>{c.label}<span className="tcs-mark" aria-hidden="true">*</span></button> : <>{c.label}<span className="tcs-mark" aria-hidden="true">*</span></>}
                  <span className="sr-only"> (actual statistics, not projected)</span>
                </th>
              );
            })}
            <td rowSpan={3} className="tcs-recc">
              <span className={`tcs-rec ${recState}`} data-record data-state={recState} aria-label={`Projected category record: ${wins} better, ${losses} worse, ${ties} unchanged${notProjected > 0 ? `, ${notProjected} not projected` : ''}`}>{wins}–{losses}–{ties}</span>
              {notProjected > 0 && <span className="tcs-np" data-np title={`${notProjected} ${notProjected === 1 ? 'category is' : 'categories are'} not projected`}><span className="sr-only"> · </span>{notProjected} NP</span>}
            </td>
          </tr>
          {sides.map(([side, names], row) => (
            <tr key={side} data-side={side} data-pos={row === 0 ? 'first' : 'last'}>
              <th scope="row" className="tcs-names">{names}</th>
              {summary.columns.map((c, i) => (
                <td key={c.id} style={at(i)} className={`tcs-num${i === last ? ' tcs-last' : ''}`} data-cat={c.label}>{value(c.id, c.title, side, text(side === 'out' ? c.out : c.incoming, c.id), total(side === 'out' ? c.out : c.incoming, c.id, c.winner === side))}{flag(c.id, side)}</td>
              ))}
              {reference.map((c, j) => (
                <td key={c.id} style={at(summary.columns.length + j)} className={`tcs-num tcs-ref${summary.columns.length + j === last ? ' tcs-last' : ''}`} data-cat={c.label} data-not-projected>{value(`goalie:${c.id}`, c.title, side, String(side === 'out' ? c.out : c.incoming), side === 'out' ? c.out : c.incoming)}{(side === 'out' ? c.outFlag : c.inFlag) && <><span className="tcs-flag" aria-hidden="true">**</span><span className="sr-only"> (incomplete)</span></>}</td>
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
            {reference.map((c, j) => (
              <td key={c.id} style={at(summary.columns.length + j)} className="tcs-num tcs-ref" data-cat={c.label} data-not-projected><span className="muted">—</span></td>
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
export function CategorySummary({ ins, outs, rater, rate, onBasis, onCustomDays, onRange, periodOver }: { ins: TradeEntry[]; outs: TradeEntry[]; rater: ReturnType<typeof usePlayerRater>; rate: RateInfo; onBasis: (b: RateBasis) => void; onCustomDays: (n: number) => void; onRange: (from: string, to: string) => void; periodOver: boolean }) {
  const { state } = useApp();
  const scoring = state.scoring;
  const inP = useMemo(() => ins.flatMap((e) => (e.impact ? [e.impact] : [])), [ins]);
  const outP = useMemo(() => outs.flatMap((e) => (e.impact ? [e.impact] : [])), [outs]);
  const projected = useMemo(() => projectedImpact(inP, outP, scoring.skater), [inP, outP, scoring]);
  const summary = useMemo(() => categorySummary(projected.rows), [projected]);
  // Goalie categories (2026-12-20): the goalies' actual totals for reference, built by the Matchup Planner's own `goalieColumnsFor` (the incoming goalies are `me`, the outgoing `opponent`). Not projected.
  const goalieCols = useMemo(() => {
    const lines = (list: TradeEntry[]): GoalieLine[] => list.flatMap((e) => (e.goalie ? [{ id: e.id, sample: e.goalie.sample, dates: [] }] : []));
    const inG = lines(ins), outG = lines(outs);
    return inG.length + outG.length > 0 ? goalieColumnsFor(scoring.goalie, inG, outG, false) : [];
  }, [ins, outs, scoring.goalie]);
  const reference = useMemo(() => goalieReferenceColumns(goalieCols, true), [goalieCols]);
  const shown = useRef<{ key: string; node: ReactNode }>();
  const key = `${[...inP, ...outP].map((x) => x.id).join('|')}#${ins.concat(outs).filter((e) => e.goalie).map((e) => e.id).join('|')}#${scoring.skater.join(',')}#${scoring.goalie.join(',')}`;
  const loading = !rater.ready || !rate.ready;
  const canShow = (inP.length > 0 || outP.length > 0 || reference.length > 0) && isScoringComplete(scoring) && !!rater.file && !periodOver && (summary.columns.length > 0 || reference.length > 0);
  // The heading and the production controls are always shown (they govern this section and Projection Breakdown); only the table depends on the results being ready.
  const frame = (table: ReactNode) => (
    <section className="tcs-section">
      <div className="tl-card-head">
        <h3>Projected Production</h3>
        <ProductionControls rate={rate} onBasis={onBasis} onCustomDays={onCustomDays} onRange={onRange} />
      </div>
      {table}
    </section>
  );
  if (loading) return frame(shown.current?.key === key ? <div className="pp-stale tcs-stale" aria-busy="true">{shown.current.node}</div> : null);
  if (!canShow) return frame(null);
  // Every player of the trade is named on his side's row, goalies included (their statistics are reference-only, but the player is still part of the trade); the side's label says whether the row is given up or received.
  const names = (list: TradeEntry[], label: string) => (
    <>
      <span className="tcs-side muted">{label}</span>
      {list.length === 0 ? <span className="muted">No players</span> : list.map((p) => <span key={p.id} className="tcs-name" data-player={p.id}><Named id={p.id} name={p.name} />{p.goalie ? <span className="muted"> (G)</span> : null}</span>)}
    </>
  );
  const flagged = reference.some((c) => c.outFlag || c.inFlag);
  const node = (
    <>
      <CategoryTable summary={summary} out={names(outs, 'Giving up')} incoming={names(ins, 'Receiving')} reference={reference} />
      {reference.length > 0 && (
        <div className="small muted pp-note" role="note" data-goalie-note>
          <span aria-hidden="true">* </span>{GOALIE_NOTE_TRADE}
        </div>
      )}
      {flagged && (
        <div className="small muted pp-note" role="note" data-goalie-missing-note>
          <span aria-hidden="true">** </span>{GOALIE_MISSING_NOTE}
        </div>
      )}
    </>
  );
  shown.current = { key, node };
  return frame(node);
}
