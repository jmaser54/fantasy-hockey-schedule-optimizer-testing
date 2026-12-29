import { PlayerName } from './PlayerCard.tsx';
import { isLeagueComplete } from '../domain/league.ts';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { formatRange } from '../domain/dates.ts';
import { projectedGames, projectionWrites, withChanges } from '../domain/matchupScore.ts';
import { optimizeDates } from '../domain/optimizer.ts';
import { describeIssue, describeTradeCapacity, describeTradeIssue, newOrWorseIssues, toLineupPlayers, tradeCapacity, validateRoster } from '../domain/roster.ts';
import { overLimit } from '../domain/rosterResolve.ts';
import type { Player } from '../domain/types.ts';
import { teamOnDate } from '../domain/schedule.ts';
import { isScoringComplete } from '../domain/scoring.ts';
import type { Game, ISODate } from '../domain/types.ts';
import { proposedRoster } from '../state/appState.ts';
import { hasProjectionEdits } from '../state/projectionEdits.ts';
import { sameTradeInputs, type TradeSim } from '../state/simSnapshot.ts';
import { AdjustmentResets } from './AdjustmentControls.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { useApp } from './context.ts';
import { CUSTOM_DAYS_DEFAULT, type RateBasis } from '../domain/productionRate.ts';
import { Delta, PlayerSearch, PosBadges, RosterMismatchNotice } from './common.tsx';
import { MatchupProjections } from './MatchupProjections.tsx';
import { PlayerAdjustments, type AdjustedPlayer } from './PlayerAdjustments.tsx';
import { CategorySummary, ProjectedProduction, SIDE_LABEL, TradeSummary, useTradeEntries, type RateChoice, type TradeEntry } from './TradeImpact.tsx';
import type { LeaveGuard } from './useLeaveGuard.ts';

/**
 * Before/after comparison of games that fit optimal lineups. Both sides use the
 * optimizer's best daily lineups, so manual lineup edits don't skew it.
 * "Current" is always the saved roster. Tested moves change it only through
 * "Update Roster", after the user confirms the listed changes.
 */
export function TradesView({ onGoRoster, leaveGuard }: { onGoRoster: () => void; /** The app's check before leaving a page with unsaved changes. */ leaveGuard?: LeaveGuard }) {
  const { state, dispatch, resolve, data, windows, selected, summarizeWindow, openSettings, period } = useApp();
  const scenario = state.scenario;
  const sim = state.tradeSim;
  // Builder or results; the selected players live in `state.scenario`, and the rate window here, so switching between the two keeps both. Trade Lab opens on the last simulated
  // trade (2026-12-10): the results are a saved snapshot (`state.tradeSim`) that editing the trade does not touch; only "Simulate Trade" replaces it.
  const [view, setView] = useState<'build' | 'results'>(() => (sim ? 'results' : 'build'));
  // The production basis (Season / Last Season / Custom): null until chosen (the default depends on the season) and the Custom day count, kept while the basis changes.
  // A choice made on the results is saved with the simulated trade (PP-003), like the players' own timeframes that inherit it.
  const [askUpdate, setAskUpdate] = useState(false);
  const [visitChoice, setVisitChoice] = useState<RateChoice | undefined>();
  const rateChoice: RateChoice = sim?.rate ?? visitChoice ?? { basis: null, customDays: CUSTOM_DAYS_DEFAULT };
  const setRateChoice = (rate: RateChoice) => {
    setVisitChoice(rate);
    dispatch({ type: 'tradeSetRate', rate });
  };
  const ready = scenario.adds.length > 0 && scenario.drops.length > 0;
  useEffect(() => {
    if (!sim) setView('build');
  }, [sim]);
  // The results show the simulated trade; the builder (and its roster notices) the live one.
  // A roster over the current league limits is not simulated with (2026-12-22). A result whose own roster is over them (the settings changed since) is not shown either: its lineups would be worked out again from that roster.
  const over = overLimit(state.roster, state.league);
  const simFits = !!sim && !overLimit(sim.roster, state.league);
  const results = view === 'results' && !!sim && simFits;
  const trade = results ? sim : { roster: state.roster, adds: scenario.adds, drops: scenario.drops };
  const pending = !!sim && !sameTradeInputs(sim, { roster: state.roster, adds: scenario.adds, drops: scenario.drops });
  const proposed = useMemo(() => proposedRoster({ roster: trade.roster, scenario: { adds: trade.adds, drops: trade.drops } }), [trade.roster, trade.adds, trade.drops]);

  const allDates = useMemo(() => [...new Set(windows.flatMap((w) => w.dates))].sort(), [windows]);
  const mapFor = (entries: typeof proposed) => {
    const m = new Map<string, Player>();
    for (const e of entries) {
      const p = resolve(e.playerId);
      if (p) m.set(e.playerId, p);
    }
    return m;
  };
  const beforePlayers = useMemo(() => toLineupPlayers(trade.roster, mapFor(trade.roster)), [trade.roster, resolve]);
  const afterPlayers = useMemo(() => toLineupPlayers(proposed, mapFor(proposed)), [proposed, resolve]);
  const beforeDays = useMemo(() => optimizeDates(allDates, beforePlayers, state.league, data.schedule), [allDates, beforePlayers, state.league, data.schedule]);
  const afterDays = useMemo(() => optimizeDates(allDates, afterPlayers, state.league, data.schedule), [allDates, afterPlayers, state.league, data.schedule]);

  if (state.roster.length === 0) {
    return (
      <div className="panel empty">
        <strong>Add your roster to test a trade or pickup</strong>
        <div style={{ marginTop: 8 }}>
          <button className="btn primary" onClick={onGoRoster}>
            Add Players
          </button>
        </div>
      </div>
    );
  }
  // Incomplete league (new users, 2026-11-26): comparisons need the league's lineup slots.
  if (!isLeagueComplete(state.league)) {
    return (
      <div className="panel empty">
        <strong>Complete your league settings first</strong>
        <div style={{ marginTop: 8 }}>
          <button className="btn primary" onClick={openSettings}>
            League Settings
          </button>
        </div>
      </div>
    );
  }

  const shown = windows.filter((w) => w.id !== 'custom' || selected.id === 'custom');
  const rows = shown.map((w) => ({
    w,
    before: summarizeWindow(w, beforeDays, beforePlayers),
    after: summarizeWindow(w, afterDays, afterPlayers),
  }));
  const proposedIssues = validateRoster(proposed, mapFor(proposed), state.league);
  // The saved roster's own issues are shown first (2026-12-04); the proposed-roster notice then lists only what the trade adds or changes.
  const savedIssues = validateRoster(trade.roster, mapFor(trade.roster), state.league);
  // The whole trade must fit on the regular roster before it can be simulated or applied; an open IR slot gives no room (the clear message replaces the plain over-roster line).
  const capacity = tradeCapacity(trade.roster, proposed, state.league);
  const noRoom = capacity.over > 0;
  const tradeIssues = (savedIssues.length > 0 ? newOrWorseIssues(savedIssues, proposedIssues) : proposedIssues).filter((i) => !(noRoom && i.kind === 'over-roster'));
  const savedNotice = <RosterMismatchNotice issues={over ? validateRoster(state.roster, mapFor(state.roster), state.league) : savedIssues} onRoster={onGoRoster} onSettings={openSettings} />;
  const onRoster = new Set(trade.roster.map((e) => e.playerId));
  const exclude = new Set([...onRoster, ...scenario.adds]);
  const set = (next: typeof scenario) => dispatch({ type: 'scenario', scenario: next });
  const toggleDrop = (id: string) =>
    set({ ...scenario, drops: scenario.drops.includes(id) ? scenario.drops.filter((d) => d !== id) : [...scenario.drops, id] });

  // What "Update Roster" would change: the proposed roster vs the saved one.
  const proposedIds = new Set(proposed.map((e) => e.playerId));
  const added = proposed.filter((e) => !onRoster.has(e.playerId)).map((e) => e.playerId);
  const dropped = trade.roster.filter((e) => !proposedIds.has(e.playerId)).map((e) => e.playerId);
  const nameOf = (id: string) => resolve(id)?.name ?? id;
  const cannotUpdate = (added.length === 0 && dropped.length === 0) || noRoom;
  const updateSummary = [...(added.length ? [`Add: ${added.map(nameOf).join(', ')}`] : []), ...(dropped.length ? [`Drop: ${dropped.map(nameOf).join(', ')}`] : [])].join('\n\n');

  const selRow = rows.find((r) => r.w.id === selected.id) ?? rows[0]!;
  const scheduleOf = (id: string, side: 'in' | 'out') =>
    (side === 'in' ? selRow.after : selRow.before).days.flatMap((d) => {
      const game = d.players.find((p) => p.playerId === id)?.game;
      return game ? [{ date: d.date, game }] : [];
    });

  // Simulate: the trade as it stands now becomes the saved result, with the period it is shown for.
  const simulate = () => {
    dispatch({ type: 'tradeSimulate', sim: { roster: state.roster, adds: scenario.adds, drops: scenario.drops, period: period ?? null, ...(visitChoice ? { rate: rateChoice } : {}) } });
    setView('results');
  };
  // Update Roster applies the trade in the builder; from the results only while they are that trade (a changed trade is simulated again first).
  const updateButton = (
    <>
      <button className={`btn small${added.length > 0 || dropped.length > 0 ? ' apply' : ''}`} disabled={cannotUpdate} title="Apply the tested adds and drops to your saved roster" onClick={() => setAskUpdate(true)}>
        Update Roster
      </button>
      {askUpdate && !cannotUpdate && (
        <ConfirmDialog
          title="Update your saved roster?"
          message={updateSummary}
          actions={[{ label: 'Cancel', run: () => setAskUpdate(false) }, { label: 'Update Roster', look: 'primary', run: () => { setAskUpdate(false); dispatch({ type: 'scenarioApply' }); } }]}
        />
      )}
    </>
  );
  const roomNotice = noRoom && (
    <div className="notice" role="alert">
      <b>This trade needs room on your roster</b>
      <p style={{ margin: '4px 0 0' }}>{describeTradeCapacity(capacity)}</p>
    </div>
  );
  const issues = (tradeIssues.length > 0 || noRoom) && (
    <>
      {roomNotice}
      {tradeIssues.length > 0 && (
    <div className="notice">
      <b>{savedIssues.length > 0 ? 'This trade changes your roster issues' : 'The proposed roster doesn’t fit your league settings'}</b>
      <ul>
        {tradeIssues.map((i, k) => (
          <li key={k}>{savedIssues.length > 0 ? describeTradeIssue(i) : describeIssue(i)}</li>
        ))}
      </ul>
    </div>
      )}
    </>
  );

  if (results) {
    const head = (
      <>
          <div className="tl-top-head">
            <h2>Trade Results</h2>
            <div className="tl-top-actions">
              <button className="btn small primary" onClick={() => setView('build')}>
                Edit Trade
              </button>
              {!pending && updateButton}
            </div>
          </div>
          {pending && (
            <div className="tl-pending" role="status">
              <span>The trade has changed since this simulation. These are the previous results.</span>
              <button className="btn small primary" disabled={!ready || noRoom || over} onClick={simulate}>
                Simulate Again
              </button>
            </div>
          )}
          {savedNotice}
          {issues}
      </>
    );
    return <TradeResults head={head} sim={sim} scheduleOf={scheduleOf} rateChoice={rateChoice} setRateChoice={setRateChoice} selected={selected} rows={rows} leaveGuard={leaveGuard} />;
  }

  const nSel = scenario.drops.length, nAdd = scenario.adds.length;
  return (
    <div className="stack trade-lab tl-build">
      {savedNotice}
      <section className="tl-top">
        <div className="tl-top-head">
          <h2>Trade Lab</h2>
          {updateButton}
        </div>
        <p className="tl-lead">See how a trade or pickup changes your lineup and projected production by category.</p>
      </section>

      {issues}

      <div className="tl-build-grid">
        <section className="tl-card tl-add">
          <div className="tl-card-head">
            <h3>Add</h3>
            <span className="small muted">{nAdd === 0 ? 'Search for players' : `${nAdd} selected`}</span>
          </div>
          <div className="tl-add-body">
            <PlayerSearch exclude={exclude} placeholder="Find a player to add…" alreadyIn="on your roster or in this trade" onPick={(p) => set({ ...scenario, adds: [...scenario.adds, p.id] })} />
            <div className="tl-roster">
              {scenario.adds.map((id) => {
                const p = resolve(id);
                return (
                  <div key={id} className="check-row added">
                    <span className="name">
                      {p ? <PlayerName nhlId={p.nhlId} name={p.name} readOnly /> : id} {p && <PosBadges positions={p.positions} />} <span className="small muted">{p?.team}</span>
                    </span>
                    <button className="icon-btn" aria-label={`Remove ${p?.name ?? id}`} onClick={() => set({ ...scenario, adds: scenario.adds.filter((x) => x !== id) })}>
                      ✕
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section className="tl-card tl-drop">
          <div className="tl-card-head">
            <h3>Drop</h3>
            <span className="small muted">{nSel === 0 ? 'Tap players on your roster' : `${nSel} selected`}</span>
          </div>
          <div className="tl-roster">
            {state.roster.map((e) => {
              const p = resolve(e.playerId);
              const dropped = scenario.drops.includes(e.playerId);
              return (
                <label key={e.playerId} className={`check-row ${dropped ? 'dropped' : ''}`}>
                  <input type="checkbox" checked={dropped} onChange={() => toggleDrop(e.playerId)} />
                  <span className="name">
                    {p ? <PlayerName nhlId={p.nhlId} name={p.name} readOnly /> : e.playerId} {p && <PosBadges positions={p.positions} />} <span className="small muted">{p?.team}</span>
                    {e.onIr && <span className="badge">IR</span>}
                  </span>
                </label>
              );
            })}
          </div>
        </section>
      </div>

      <div className="tl-cta">
        <div className="tl-cta-text">
          {over ? (
            <span className="muted">Correct My Team’s roster to simulate a trade.</span>
          ) : ready ? (
            <>
              <b>Dropping {nSel}</b> · <b>Adding {nAdd}</b>
            </>
          ) : (
            <span className="muted">Add and drop at least one player to simulate a trade.</span>
          )}
        </div>
        {simFits && (
          <button className="btn small" onClick={() => setView('results')}>
            Last Results
          </button>
        )}
        <button className="btn primary tl-simulate" disabled={!ready || noRoom || over} onClick={simulate}>
          Simulate Trade
        </button>
      </div>
    </div>
  );
}

/**
 * The results: who is traded, the games in the lineup, then projected production. The two pages for player adjustments (PP-003: a timeframe of his own, and corrections of single games) replace
 * them until Back. Both belong to the simulated trade (`state.tradeSim`) and to nothing else.
 */
function TradeResults({ head, sim, scheduleOf, rateChoice, setRateChoice, selected, rows, leaveGuard }: {
  /** The title row and the notices. */
  head: ReactNode;
  sim: TradeSim;
  scheduleOf: (id: string, side: 'in' | 'out') => { date: ISODate; game: Game }[];
  leaveGuard: LeaveGuard | undefined;
  rateChoice: RateChoice;
  setRateChoice: (c: RateChoice) => void;
  selected: { id: string; name: string; start: string; end: string };
  rows: { w: { id: string; name: string }; before: { usable: number }; after: { usable: number } }[];
}) {
  const { state, dispatch, resolve } = useApp();
  const { ins, outs, rater, rate, periodOver, games, score, infoOf } = useTradeEntries(sim.adds, sim.drops, scheduleOf, rateChoice, selected.end, sim);
  const skaters = [...outs, ...ins].filter((e) => e.impact);
  const canAdjust = skaters.length > 0 && isScoringComplete(state.scoring) && !(rater.ready && !rater.file);

  const [page, setPage] = useState<{ scrollY: number; edit?: { id: string; side: 'in' | 'out' } } | null>(null);
  const editing = page?.edit && skaters.some((e) => e.id === page.edit!.id) ? page.edit : undefined;
  const open = !!page && canAdjust && (!page.edit || !!editing);
  // Back puts the page where it was, on the control that was used.
  const from = useRef<typeof page>(null);
  const rates = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (page && !open) setPage(null); // the trade is no longer the one it was opened for
  }, [page, open]);
  useEffect(() => {
    const was = from.current;
    if (page || !was) return;
    from.current = null;
    if (document.scrollingElement) document.scrollingElement.scrollTop = was.scrollY;
    const pencil = was.edit && [...document.querySelectorAll<HTMLElement>('.trade-summary [data-projections]')].find((e) => e.dataset.projections === was.edit!.id);
    (pencil ?? rates.current)?.focus({ preventScroll: true });
  }, [page]);
  const back = () => {
    from.current = page;
    setPage(null);
  };

  if (open && !editing) {
    const side = (kind: 'out' | 'in', list: TradeEntry[]) => ({
      side: kind, label: SIDE_LABEL[kind],
      players: list.flatMap((e): AdjustedPlayer[] => (e.impact ? [{ id: e.id, nhlId: resolve(e.id)?.nhlId, name: e.name, saved: sim.playerRates?.[e.id] }] : [])),
    });
    return (
      <div className="stack tl-adjusting">
        <PlayerAdjustments
          scope="trade"
          teams={[side('out', outs), side('in', ins)]}
          matchup={{ ...rateChoice, basis: rate.basis }}
          bases={rate.bases}
          infoOf={infoOf}
          onSave={(changes) => {
            for (const c of changes) dispatch({ type: 'tradeSetPlayerRate', playerId: c.id, rate: c.rate });
          }}
          onBack={back}
          leaveGuard={leaveGuard}
        />
      </div>
    );
  }
  if (open && editing) {
    const { id, side } = editing;
    const pl = resolve(id);
    const his = games.get(id) ?? [];
    const edits = sim.projections?.[id];
    return (
      <div className="stack tl-adjusting">
        <MatchupProjections
          key={id}
          scope="trade"
          player={pl?.name ?? id}
          context={`${pl ? `${pl.positions.join('/')}, ${pl.team} · ` : ''}${SIDE_LABEL[side]}`}
          scenario={`${selected.name} · ${formatRange(selected.start, selected.end)}`}
          games={rater.ready && rate.ready ? projectedGames(score, id, his) : null}
          preview={(changes) => projectedGames(withChanges(score, id, changes), id, his)}
          opponentOf={(g) => (pl && teamOnDate(pl, g.date) === g.game.away ? `@ ${g.game.home}` : `vs ${g.game.away}`)}
          onSave={(changes) => {
            for (const [gameId, values] of Object.entries(changes)) for (const w of projectionWrites(score, id, gameId, values)) dispatch({ type: 'tradeSetProjection', playerId: id, gameId, ...w });
          }}
          onReset={edits && hasProjectionEdits({ [id]: edits }) ? () => dispatch({ type: 'tradeResetProjections', playerId: id }) : null}
          onBack={back}
          leaveGuard={leaveGuard}
        />
      </div>
    );
  }

  const cur = rows.find((r) => r.w.id === selected.id) ?? rows[0]!;
  const diff = cur.after.usable - cur.before.usable;
  return (
    <div className="stack trade-lab tl-results">
    <section className="tl-top">
      {head}
      <TradeSummary ins={ins} outs={outs} {...(canAdjust ? { onEdit: (id, side) => setPage({ scrollY: window.scrollY, edit: { id, side } }) } : {})} />
      {canAdjust && (
        <AdjustmentResets
          scope="trade"
          onRates={sim.playerRates ? () => dispatch({ type: 'tradeResetPlayerRates' }) : null}
          onStats={hasProjectionEdits(sim.projections) ? () => dispatch({ type: 'tradeResetProjections' }) : null}
        />
      )}

      <CategorySummary action={canAdjust && <button ref={rates} type="button" className="btn mp-adjust mp-soft" onClick={() => setPage({ scrollY: window.scrollY })}>Set Player Production Rates</button>} ins={ins} outs={outs} rater={rater} rate={rate} onBasis={(basis: RateBasis) => setRateChoice({ ...rateChoice, basis })} onCustomDays={(customDays: number) => setRateChoice({ ...rateChoice, customDays })} onRange={(from: string, to: string) => setRateChoice({ ...rateChoice, from, to })} periodOver={periodOver} />

      <section className="tl-card tl-lineup">
        <div className="tl-card-head">
          <h3>Games in Your Lineup</h3>
          <span className="small muted">{selected.name}</span>
        </div>
        <div className="lu-compare">
          <div className="lu-stat">
            <span className="lu-stat-label">Current</span>
            <b data-testid="lineup-current">{cur.before.usable}</b>
          </div>
          <div className="lu-stat">
            <span className="lu-stat-label">Proposed</span>
            <b data-testid="lineup-proposed">{cur.after.usable}</b>
          </div>
          <div className={`lu-stat lu-change ${diff > 0 ? 'up' : diff < 0 ? 'down' : ''}`}>
            <span className="lu-stat-label">Change</span>
            <b data-testid="lineup-change">{diff === 0 ? '0' : diff > 0 ? `+${diff}` : `−${-diff}`}</b>
          </div>
        </div>
        <div className="small muted tl-lineup-note">Games your optimized daily lineup can use, with your lineup slots and the players on the roster.</div>
        {rows.length > 1 && (
        <div className="table-wrap">
          <table className="trade-lineup-table">
            <thead>
              <tr>
                <th>Window</th>
                <th className="n">Current</th>
                <th className="n">Proposed</th>
                <th className="n">Change</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ w, before, after }) => (
                <tr key={w.id} className={w.id === selected.id ? 'col-selected' : ''} style={w.id === 'all' ? { fontWeight: 700 } : undefined}>
                  <td>{w.name}</td>
                  <td className="n">{before.usable}</td>
                  <td className="n">{after.usable}</td>
                  <td className="n">
                    <Delta value={after.usable - before.usable} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}
      </section>

      <ProjectedProduction ins={ins} outs={outs} rater={rater} rate={rate} periodName={selected.name} periodOver={periodOver} />
    </section>
    </div>
  );
}
