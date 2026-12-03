import { PlayerName } from './PlayerCard.tsx';
import { isLeagueComplete } from '../domain/league.ts';
import { useMemo } from 'react';
import { optimizeDates } from '../domain/optimizer.ts';
import { describeIssue, toLineupPlayers, validateRoster } from '../domain/roster.ts';
import type { Player } from '../domain/types.ts';
import { proposedRoster } from '../state/appState.ts';
import { useApp } from './context.ts';
import { Delta, InfoTip, PlayerSearch, PosBadges } from './common.tsx';
import { TradeImpact } from './TradeImpact.tsx';

/**
 * Before/after comparison of games that fit optimal lineups. Both sides use the
 * optimizer's best daily lineups, so manual lineup edits don't skew it.
 * "Current" is always the saved roster. Tested moves change it only through
 * "Update Roster", after the user confirms the listed changes.
 */
export function TradesView({ onGoRoster }: { onGoRoster: () => void }) {
  const { state, dispatch, resolve, data, windows, selected, summarizeWindow, toast, openSettings } = useApp();
  const scenario = state.scenario;
  const proposed = useMemo(() => proposedRoster(state), [state]);

  const allDates = useMemo(() => [...new Set(windows.flatMap((w) => w.dates))].sort(), [windows]);
  const mapFor = (entries: typeof proposed) => {
    const m = new Map<string, Player>();
    for (const e of entries) {
      const p = resolve(e.playerId);
      if (p) m.set(e.playerId, p);
    }
    return m;
  };
  const beforePlayers = useMemo(() => toLineupPlayers(state.roster, mapFor(state.roster)), [state.roster, resolve]);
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
  const onRoster = new Set(state.roster.map((e) => e.playerId));
  const exclude = new Set([...onRoster, ...scenario.adds]);
  const set = (next: typeof scenario) => dispatch({ type: 'scenario', scenario: next });
  const toggleDrop = (id: string) =>
    set({ ...scenario, drops: scenario.drops.includes(id) ? scenario.drops.filter((d) => d !== id) : [...scenario.drops, id] });

  // What "Update Roster" would change: the proposed roster vs the saved one.
  const proposedIds = new Set(proposed.map((e) => e.playerId));
  const added = proposed.filter((e) => !onRoster.has(e.playerId)).map((e) => e.playerId);
  const dropped = state.roster.filter((e) => !proposedIds.has(e.playerId)).map((e) => e.playerId);
  const nameOf = (id: string) => resolve(id)?.name ?? id;
  const applyProposal = () => {
    const lines = [
      'Update your saved roster?',
      ...(added.length ? ['', `Add: ${added.map(nameOf).join(', ')}`] : []),
      ...(dropped.length ? ['', `Drop: ${dropped.map(nameOf).join(', ')}`] : []),
    ];
    if (!confirm(lines.join('\n'))) return;
    dispatch({ type: 'scenarioApply' });
    toast('Roster updated.');
  };

  const selRow = rows.find((r) => r.w.id === selected.id) ?? rows[0]!;
  const perPlayer = (id: string, which: 'before' | 'after') => (which === 'before' ? selRow.before : selRow.after).players.find((p) => p.playerId === id);

  return (
    <div className="stack trade-lab">
      <section className="panel trade-impact">
        <div className="panel-head">
          <h2>Trade Impact</h2>
          <button
            className="btn small primary"
            disabled={added.length === 0 && dropped.length === 0}
            title="Apply the tested adds and drops to your saved roster"
            onClick={applyProposal}
          >
            Update Roster
          </button>
        </div>
        <div className="panel-body small muted">Test a trade or pickup before you make it and see how it changes your lineup and your categories.</div>

        <div className="trade-grid trade-picks">
          <div className="panel-body stack" style={{ gap: 8 }}>
            <div className="trade-pick-head">
              <h3>Add</h3>
              <UsableLabel period={selected.name} />
            </div>
            <PlayerSearch exclude={exclude} placeholder="Find a player to add…" onPick={(p) => set({ ...scenario, adds: [...scenario.adds, p.id] })} />
            {scenario.adds.length === 0 && <div className="small muted">No players added.</div>}
            {scenario.adds.map((id) => {
              const p = resolve(id);
              const a = perPlayer(id, 'after');
              return (
                <div key={id} className="check-row">
                  <span className="name">
                    {p ? <PlayerName nhlId={p.nhlId} name={p.name} /> : id} {p && <PosBadges positions={p.positions} />} <span className="small muted">{p?.team}</span>
                  </span>
                  <span className="small num muted">{a ? `${a.usable}/${a.scheduled}` : ''}</span>
                  <button className="icon-btn" aria-label={`Remove ${p?.name ?? id}`} onClick={() => set({ ...scenario, adds: scenario.adds.filter((x) => x !== id) })}>
                    ✕
                  </button>
                </div>
              );
            })}
          </div>
          <div className="panel-body">
            <div className="trade-pick-head">
              <h3>Drop</h3>
              <UsableLabel period={selected.name} />
            </div>
            <div className="trade-drop-list">
              {state.roster.map((e) => {
                const p = resolve(e.playerId);
                const dropped = scenario.drops.includes(e.playerId);
                const b = perPlayer(e.playerId, 'before');
                return (
                  <label key={e.playerId} className={`check-row ${dropped ? 'dropped' : ''}`}>
                    <input type="checkbox" checked={dropped} onChange={() => toggleDrop(e.playerId)} />
                    <span className="name">
                      {p ? <PlayerName nhlId={p.nhlId} name={p.name} /> : e.playerId} {p && <PosBadges positions={p.positions} />} <span className="small muted">{p?.team}</span>
                      {e.onIr && <span className="badge">IR</span>}
                    </span>
                    <span className="small num muted">{b ? `${b.usable}/${b.scheduled}` : ''}</span>
                  </label>
                );
              })}
            </div>
          </div>
        </div>

        {proposedIssues.length > 0 && (
          <div className="notice" style={{ margin: '0 14px 10px' }}>
            <b>The proposed roster doesn’t fit your league settings</b>
            <ul>
              {proposedIssues.map((i, k) => (
                <li key={k}>{describeIssue(i)}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="table-wrap" style={{ borderTop: '1px solid var(--border)' }}>
          <table className="trade-lineup-table">
            <thead>
              <tr>
                <th>Games in Your Lineup</th>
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

        <TradeImpact
          incoming={scenario.adds}
          outgoing={scenario.drops}
          gameDates={(id, side) => (side === 'in' ? selRow.after : selRow.before).days.filter((d) => d.players.some((p) => p.playerId === id && p.game)).map((d) => d.date)}
          periodName={selected.name}
          periodEnd={selected.end}
        />
      </section>
    </div>
  );
}

/** Header for the per-player in-lineup/scheduled counts in the selected period. */
function UsableLabel({ period }: { period: string }) {
  return (
    <span className="usable-label small muted">
      <span className="usable-label-text">
        <span>In Lineup / Scheduled</span>
        <b>{period}</b>
      </span>
      <InfoTip label="What In Lineup / Scheduled means">
        <b>In Lineup / Scheduled</b>
        <span>
          The first number is the number of games in which this player can be included in your optimized daily lineup. The second number is the number of games their NHL
          team has scheduled during the selected period.
        </span>
        <span>A player may have fewer games accommodated in your lineup than their team has scheduled because your roster has limited lineup spots. Players on IR currently have zero games accommodated in the lineup.</span>
      </InfoTip>
    </span>
  );
}
