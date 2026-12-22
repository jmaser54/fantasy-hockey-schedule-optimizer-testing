import { InjuryBadge, PlayerName } from './PlayerCard.tsx';
import { useMemo, type CSSProperties } from 'react';
import { formatShort, weekday } from '../domain/dates.ts';
import { playerSchedule, summarizeDays } from '../domain/lineupActions.ts';
import { expandSeats, type LineupPlayer } from '../domain/optimizer.ts';
import { opponent } from '../domain/schedule.ts';
import type { ISODate } from '../domain/types.ts';
import { useApp, type Window } from './context.ts';
import { PreferredToggle } from './common.tsx';
import { StickyHeadTable } from './StickyHead.tsx';

/**
 * Schedule view (2026-11-23): every roster player × every date of the selected period, with the
 * opponent in each game cell, blue when the game is in the current lineup and neutral when it isn't.
 * It reads the same day results as the Lineup view (`days` from the app context), so both always
 * agree; tapping a game opens the shared player sheet for that date. Rows are grouped Skaters,
 * Goalies, IR (roster order within each group).
 *
 * Scrolling (2026-11-24): `StickyHeadTable` — the page scrolls vertically, the grid only sideways, the
 * player column is sticky left, and the date header stays visible under the tab bar, following the grid
 * through a CSS scroll-driven animation (see StickyHead.tsx).
 */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const isGoalie = (p: LineupPlayer) => p.positions.length > 0 && p.positions.every((x) => x === 'G');

/** Team Schedule shows every name on exactly two lines: the first name, then the rest (the last name). One word leaves the second line empty. */
export function TwoLineName({ name }: { name: string }) {
  const cut = name.indexOf(' ');
  const first = cut < 0 ? name : name.slice(0, cut);
  const last = cut < 0 ? '' : name.slice(cut + 1);
  return (
    <>
      <span className="sg-first">{first}</span>
      {' '}
      <span className="sg-last">{last}</span>
    </>
  );
}

export function ScheduleGrid({
  window: w,
  active,
  onCell,
}: {
  window: Window;
  active?: { playerId: string; date: ISODate };
  onCell: (playerId: string, date: ISODate, el: HTMLElement) => void;
}) {
  const { days, lineupPlayers, rosterOn, state } = useApp();
  const list = useMemo(() => w.dates.map((d) => days.get(d)!).filter(Boolean), [w.dates, days]);
  // Each day's existing indicator (the same classification as Set Lineup's calendar, from the same day results):
  // red = an avoidable benching (a game fits an open eligible slot), yellow = games with no room in the lineup.
  const seats = useMemo(() => expandSeats(state.league.slots), [state.league.slots]);
  const attention = useMemo(() => new Map(summarizeDays(list, rosterOn ?? lineupPlayers, seats).map((s) => [s.date, s.attention])), [list, lineupPlayers, rosterOn, seats]);
  const groups = [
    { label: 'Skaters', rows: lineupPlayers.filter((p) => !p.onIr && !isGoalie(p)) },
    { label: 'Goalies', rows: lineupPlayers.filter((p) => !p.onIr && isGoalie(p)) },
    { label: 'IR', rows: lineupPlayers.filter((p) => p.onIr) },
  ].filter((g) => g.rows.length > 0);
  const style = { '--sg-cols': w.dates.length } as CSSProperties;

  // The grid's height limit leaves room for the sticky tab bar (its height differs by screen width).
  // Vertical swipes go to the page until the grid reaches the top of the screen (or while its rows are
  // already scrolled), so the page never gets "stuck" behind a half-visible grid; then the grid scrolls
  // its rows under its sticky header, and at its ends the page continues.
  return (
    <div className={`sg ${w.dates.length > 14 ? 'sg-many' : ''}`} style={style}>
      <StickyHeadTable
        tableClass="sg-table"
        scrollClass="sg-scroll"
        fixedLayout
        passThrough
        colgroup={
          <colgroup>
            <col className="sg-col-name" />
            {list.map((d) => (
              <col key={d.date} className="sg-col-date" />
            ))}
          </colgroup>
        }
        head={
          <tr>
              {/* The key sits in the otherwise empty corner (2026-11-28 redesign), so it stays in view with the
                  sticky date header instead of taking a line above the grid. */}
              <th className="sg-name sg-corner">
                <span className="sr-only">Player</span>
                <span className="sg-legend" aria-hidden="true">
                  <span className="sg-legend-item">
                    <span className="sg-swatch on" /> In lineup
                  </span>
                  <span className="sg-legend-item">
                    <span className="sg-swatch off" /> Not in lineup
                  </span>
                  <span className="sg-legend-item sg-legend-away">@ away game</span>
                </span>
              </th>
              {list.map((d, i) => {
                const showMonth = i === 0 || d.date.slice(8) === '01';
                return (
                  <th
                    key={d.date}
                    className="sg-date"
                    title={`${weekday(d.date)} ${formatShort(d.date)}: ${d.usable} of ${d.scheduled} games fit your lineup`}
                  >
                    {/* A plain grid header (2026-11-28: tapping no longer opens Set Lineup, and no day is highlighted). Three lines: the month on the first column and each 1st (the
                        weekday otherwise), the day, and the fit count. Screen readers get the full date and count. */}
                    <span className="sr-only">{`${weekday(d.date)} ${formatShort(d.date)}, ${d.usable} of ${d.scheduled} games fit`}</span>
                    <span aria-hidden="true">
                      {showMonth ? <span className="sg-month">{MONTHS[Number(d.date.slice(5, 7)) - 1]}</span> : <span className="sg-wd">{weekday(d.date).slice(0, 2)}</span>}
                      <span className="sg-dn">{Number(d.date.slice(8))}</span>
                      <span className={`sg-fit ${d.manual ? 'man' : ''} ${attention.get(d.date) ? `att-${attention.get(d.date)}` : ''}`}>{d.scheduled ? `${d.usable}/${d.scheduled}` : '–'}</span>
                    </span>
                  </th>
                );
              })}
            </tr>
        }
      >

          {groups.map((g) => (
            <tbody key={g.label} className="sg-group">
              <tr className="sg-group-row">
                <th scope="colgroup" className="sg-name sg-group-label">
                  {g.label} <span className="sg-group-count">{g.rows.length}</span>
                </th>
                <td className="sg-group-fill" colSpan={list.length} />
              </tr>
              {g.rows.map((p) => {
                const cells = playerSchedule(list, p.id);
                return (
                  <tr key={p.id} className={`sg-row ${p.onIr ? 'sg-ir' : ''}`}>
                    <th scope="row" className="sg-name">
                      <span className="sg-name-in">
                        <PreferredToggle id={p.id} name={p.name} preferred={!!p.preferred} />
                        <span className="sg-player">
                          <span className="sg-pname"><PlayerName nhlId={p.nhlId} name={p.name} label={<TwoLineName name={p.name} />} /></span>
                          {/* Second line: all positions as plain comma-separated text, then the NHL health badge (nothing when healthy). A fantasy IR slot has no marker (the IR group says it). */}
                          <span className="sg-meta">
                            <span className="sg-pos">{p.positions.join(', ')}</span>
                            {' '}
                            <InjuryBadge nhlId={p.nhlId} />
                          </span>
                        </span>
                      </span>
                    </th>
                    {cells.map((c) => {
                      if (!c.game) return <td key={c.date} className="sg-td" />;
                      const st = days.get(c.date)!.players.find((x) => x.playerId === p.id)!;
                      const o = opponent(c.game, st.team);
                      const here = active?.playerId === p.id && active.date === c.date;
                      const text = `${o.home ? '' : '@'}${o.team}`;
                      return (
                        <td key={c.date} className="sg-td">
                          <button
                            type="button"
                            className={`sg-cell ${c.assigned ? 'on' : 'off'} ${here ? 'here' : ''}`}
                            aria-label={`${p.name}, ${weekday(c.date)} ${formatShort(c.date)}, ${o.home ? 'vs' : 'at'} ${o.team}: ${c.assigned ? 'in your lineup' : 'not in your lineup'}`}
                            onClick={(e) => onCell(p.id, c.date, e.currentTarget)}
                          >
                            {text}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          ))}

      </StickyHeadTable>
    </div>
  );
}
