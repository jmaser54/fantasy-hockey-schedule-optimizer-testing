/**
 * Player Card (2026-12-02, redesigned 2026-12-03): the same inset card for every player name in the app. Header: name, NHL team and eligible positions, POS RK and
 * ROST; PR7 / PR15 / PR30 / Season PR beneath. The table is one row per team game (newest first): Date and Opponent (both stay put while it scrolls sideways), then one
 * column per League Settings category. Focus returns to the clicked name on close, without any scrolling or zoom (focus is only moved to buttons, never to a text field).
 * The ratings come from `usePlayerRater` (the one Player Rater load every other surface uses); the game rows from the validated game log. Nothing else is fetched.
 */
import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { loadGameLog, type GameLogResult } from '../data/load.ts';
import { cardGameRows, cardSeasonRow, NOT_AVAILABLE, NOT_PLAYED } from '../domain/playerCard.ts';
import { buildPlayerTimeline, type TeamMove } from '../domain/playerTimeline.ts';
import { cardLabels, ownershipOf, resolveCardContext, type CardContext, type CardTeam } from '../domain/cardOwnership.ts';
import { entryForNhlId } from '../domain/teamOwnership.ts';
import { useTradeTarget } from './tradeContext.ts';
import { resolveCardTarget, type CardTarget } from '../domain/cardActions.ts';
import { CardActions } from './CardActions.tsx';
import { injuryLabel, injuryTag, isOutStatus } from '../domain/injury.ts';
import { InjuryEditor } from './InjuryEditor.tsx';
import { formatPosRank, describePosRank } from '../domain/positionRank.ts';
import { Ctx, useApp } from './context.ts';
import { useToday } from './useToday.ts';
import { formatRating, formatRostered, usePlayerRater } from './usePlayerRater.ts';

interface OpenCard extends CardContext {
  /** The one team this card may change (My Team), or null: no roster action is offered. Fixed when the card opens, from where it opened. */
  target: CardTarget;
  /** Opened from the Stats Normalizer: the card names the persistent Opponent Team that has the player, and offers Trade for that player instead of Add. */
  teams: boolean;
  nhlId: number;
  name: string;
  opener: HTMLElement | null;
}
const CardCtx = createContext<((nhlId: number, name: string, opener: HTMLElement | null, context: CardContext & { target: CardTarget }) => void) | null>(null);
const CardStateCtx = createContext<{ card: OpenCard | null; close: () => void }>({ card: null, close: () => {} });

/** The player's effective injury status as a compact badge (nothing when healthy). Global to the player: the same in every roster, lineup and list; edited only on the Player Card. */
export function InjuryBadge({ nhlId, lead = '' }: { nhlId: number | undefined; /** Text shown just before the badge, only when there is a badge (a separator such as " · "). */ lead?: string }) {
  const ctx = useContext(Ctx);
  const p = nhlId === undefined ? undefined : ctx?.resolve(`nhl-${nhlId}`) ?? ctx?.data?.players?.find((x) => x.nhlId === nhlId);
  if (!p?.injuryStatus) return null;
  return (
    <>
      {lead}
      <InjuryTag status={p.injuryStatus} />
    </>
  );
}
/** The badge itself, for a view that already has the player (also one without an NHL id): nothing when healthy. */
export function InjuryTag({ status }: { status: string | undefined }) {
  if (!status) return null;
  return (
    <span className="inj-badge" data-out={isOutStatus(status) ? 'true' : 'false'} title={injuryLabel(status)}>
      {injuryTag(status)}
    </span>
  );
}

/** A player's name: opens the Player Card. Without an NHL id (an ESPN-only or custom player) it is plain text. */
export function PlayerName({ nhlId, name, label, inButton = false, className, team, readOnly = false }: { nhlId: number | undefined; name: string; /** What to show in place of the plain name (the name's own link behaviour is unchanged); Team Schedule shows first and last name on two lines. */ label?: ReactNode; /** The name sits inside another button (a Lineup row): a span, so no button nests in a button. */ inButton?: boolean; className?: string; /** The team this name belongs to, when the call site names one (Matchup Results). Default: the surrounding Matchup Planner view's team, else the user's. */ team?: CardTeam; /** The card opened from here never offers roster changes (Matchup Results, Trade Lab). */ readOnly?: boolean }) {
  const open = useContext(CardCtx);
  // The opponent is chosen only by an explicit source (the prop, or a Matchup Planner view scoped to the opponent): never by anything else in the app's state.
  const scoped = useContext(Ctx)?.team?.side;
  if (nhlId === undefined || !open) return <span className={className}>{label ?? name}</span>;
  const context = { ...resolveCardContext(team, scoped, readOnly), target: resolveCardTarget(team, scoped, readOnly) };
  if (inButton) {
    return (
      <span
        className={`name-link${className ? ` ${className}` : ''}`}
        role="link"
        onClick={(e) => {
          e.stopPropagation();
          open(nhlId, name, e.currentTarget, context);
        }}
      >
        {label ?? name}
      </span>
    );
  }
  // The button sits in a plain span, the element the name was in before, so every existing style and selector for the name still applies.
  return (
    <span className={className}>
      <button type="button" className="name-link" onClick={(e) => open(nhlId, name, e.currentTarget, context)}>
        {label ?? name}
      </button>
    </span>
  );
}

/**
 * `contextKey` names the page the app is on, and `actionsAllowed` says whether that page is one where a card may change My Team (the normal application pages; never Matchup Planner or
 * Trade Lab). A card opens with a target only when both the opening name and this page allow it, and it closes by itself when the page changes, so a review opened on one page can never
 * be confirmed on another.
 */
export function PlayerCardProvider({ children, contextKey, actionsAllowed = true, teamsShown = false }: { children: ReactNode; contextKey?: string; actionsAllowed?: boolean; /** The page is the Stats Normalizer: its cards show the fantasy team that has the player. */ teamsShown?: boolean }) {
  const [card, setCard] = useState<OpenCard | null>(null);
  const allowed = useRef(actionsAllowed);
  allowed.current = actionsAllowed;
  const teamsOn = useRef(teamsShown);
  teamsOn.current = teamsShown;
  const open = useCallback(
    (nhlId: number, name: string, opener: HTMLElement | null, context: CardContext & { target: CardTarget }) =>
      setCard({ nhlId, name, opener, ...context, target: allowed.current ? context.target : null, teams: teamsOn.current }),
    [],
  );
  useEffect(() => {
    setCard(null);
  }, [contextKey]);
  const close = useCallback(() => {
    setCard((c) => {
      // Back to the name that was clicked: a plain focus with no scrolling (no zoom, no viewport change).
      const opener = c?.opener;
      if (opener && opener.isConnected) setTimeout(() => opener.focus({ preventScroll: true }), 0);
      return null;
    });
  }, []);
  const state = useMemo(() => ({ card, close }), [card, close]);
  return (
    <CardCtx.Provider value={open}>
      <CardStateCtx.Provider value={state}>{children}</CardStateCtx.Provider>
    </CardCtx.Provider>
  );
}

/** Renders the open card. Mounted once inside the app's data context (the card reads the player directory, roster and League Settings from it). */
export function PlayerCardHost() {
  const { card, close } = useContext(CardStateCtx);
  return card ? <PlayerCardModal key={card.nhlId} card={card} onClose={close} /> : null;
}

const compactDate = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

/** A team-change marker row: a thin accent rule with `OLD → NEW` held in the sticky Date / Opp columns. Team abbreviations only, never a date (owner requirement, 2026-12-18); the move's date only places the row. */
function MoveRow({ move, span }: { move: TeamMove; span: number }) {
  return (
    <tr className="card-move" title={`${move.before} to ${move.after}`}>
      <th scope="row" colSpan={2} className="card-c-move">
        <span>
          {move.before} → {move.after}
        </span>
      </th>
      <td colSpan={span} aria-hidden="true" />
    </tr>
  );
}

function PlayerCardModal({ card, onClose }: { card: OpenCard; onClose: () => void }) {
  const { data, state } = useApp();
  const rater = usePlayerRater();
  const [result, setResult] = useState<GameLogResult | 'loading'>('loading');
  const [attempt, setAttempt] = useState(0);
  const dialog = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const scoring = state.scoring;
  useEffect(() => {
    let live = true;
    setResult('loading');
    void loadGameLog(card.nhlId).then((r) => live && setResult(r));
    return () => {
      live = false;
    };
  }, [card.nhlId, attempt]);
  // Escape closes; Tab stays inside the card; the page behind does not scroll while it is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (dialog.current?.querySelector('[data-injury-open="true"]')) return; // the injury menu closes first
        e.preventDefault();
        e.stopPropagation(); // only the card closes: a Lineup sheet underneath stays open
        onClose();
      } else if (e.key === 'Tab' && dialog.current) {
        const f = [...dialog.current.querySelectorAll<HTMLElement>('button, [tabindex="0"]')].filter((x) => x.offsetParent !== null);
        if (f.length === 0) return;
        const first = f[0]!;
        const last = f[f.length - 1]!;
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus({ preventScroll: true }); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus({ preventScroll: true }); }
      }
    };
    window.addEventListener('keydown', onKey, true);
    document.documentElement.classList.add('card-open');
    closeBtn.current?.focus({ preventScroll: true });
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.documentElement.classList.remove('card-open');
    };
  }, [onClose]);
  // Header facts: the directory entry for this NHL id (team, eligibility, team history, current NHL roster status), with the roster's own eligibility override when he is on the roster.
  const player = useMemo(() => data.players.find((p) => p.nhlId === card.nhlId), [data.players, card.nhlId]);
  // Season games played: the Player Rater file's season row (the canonical season statistics), first column for skaters and goalies alike.
  const seasonGp = rater.file ? (rater.file.skaters[`nhl-${card.nhlId}`]?.s ?? rater.file.goalies[`nhl-${card.nhlId}`]?.s)?.[0] : undefined;
  // The game rows (2026-12-16, `buildPlayerTimeline`): his NHL team's games during his roster tenure, skaters and goalies alike, with a marker at each team change.
  const timeline = useMemo(() => {
    if (result === 'loading' || result.status !== 'ok') return null;
    const teamGames = (team: string, start: string, end: string) => data.schedule.teamGames(team, start, end).map((g) => ({ date: g.date, opponent: g.home === team ? g.away : g.home, home: g.home === team }));
    return buildPlayerTimeline({ log: result.file, player, teamGames, seasonGp });
  }, [result, player, seasonGp, data.schedule]);
  const table = useMemo(
    () => (timeline && result !== 'loading' && result.status === 'ok' ? cardGameRows({ ...result.file, games: timeline.games }, result.file.kind === 'S' ? scoring.skater : scoring.goalie) : null),
    [timeline, result, scoring],
  );
  const moves = timeline?.moves ?? new Map<number, TeamMove[]>();
  // The SEASON / TOTAL row: the player's complete season values from the Player Rater file's season row (a copy of the canonical season statistics), not the games listed.
  const seasonCells = useMemo(
    () => (table && result !== 'loading' && result.status === 'ok' ? cardSeasonRow(rater.file, card.nhlId, result.file.kind, table.categories.map((c) => c.id)) : undefined),
    [table, result, rater.file, card.nhlId],
  );

  // Ownership is read from the team the card was opened for: the user's roster book and events, or the opponent's pool and events. The app's `state.roster` (the user's roster today) is never
  // consulted for the opponent, and the opponent is only ever the team the opening place named (src/domain/cardOwnership.ts).
  const today = useToday();
  const { resolve, rosterBook } = useApp();
  const opp = state.matchup.opponent;
  const owner = useMemo(
    () => (card.team === 'opponent' ? ownershipOf(opp.roster, opp.events ?? [], card.nhlId, resolve, today) : ownershipOf(rosterBook ?? state.roster, state.rosterEvents, card.nhlId, resolve, today)),
    [card.team, card.nhlId, opp.roster, opp.events, rosterBook, state.roster, state.rosterEvents, resolve, today],
  );
  const myName = state.teamName || 'Your Team'; // read from the saved state on every render: a renamed team shows at once
  const labels = cardLabels(card.team, owner, myName);
  // Stats Normalizer cards (Batch C): the persistent Opponent Team that has the player, by its own name. Read only from the user's saved teams: a Matchup Planner opponent never counts, and a player on no known
  // team shows no label at all (the app cannot know who else has them, so never "Available").
  const oppTeam = useMemo(
    () => (card.teams && card.team === 'me' && owner.status === 'out' ? state.opponents.find((t) => entryForNhlId(t.roster, card.nhlId, resolve)) : undefined),
    [card.teams, card.team, card.nhlId, owner.status, state.opponents, resolve],
  );
  const trade = useTradeTarget();
  const positions = useMemo(() => {
    if (!player) return [];
    const mine = owner.entry;
    return mine?.positionsOverride && mine.positionsOverride.length > 0 ? mine.positionsOverride : player.positions;
  }, [player, owner.entry]);
  const ratings = rater.of(card.nhlId);
  const rank = rater.posRank(card.nhlId);
  const rost = rater.rostered(card.nhlId);
  const metric = (v: number | null | undefined) => (!rater.ready ? '…' : formatRating(v));
  const metrics: { key: string; label: string; value: string; title: string }[] = [
    { key: 'pr7', label: 'PR7', value: metric(ratings?.pr7), title: 'Player Rater, last 7 days (your League Settings categories)' },
    { key: 'pr15', label: 'PR15', value: metric(ratings?.pr15), title: 'Player Rater, last 15 days (your League Settings categories)' },
    { key: 'pr30', label: 'PR30', value: metric(ratings?.pr30), title: 'Player Rater, last 30 days (your League Settings categories)' },
    { key: 'pr', label: 'Season PR', value: metric(ratings?.pr), title: 'Player Rater, whole season (your League Settings categories)' },
  ];
  return (
    <div className="backdrop card-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="panel modal player-card" role="dialog" aria-modal="true" aria-label={`${card.name}`} ref={dialog} data-team={card.team} data-read-only={card.readOnly ? 'true' : 'false'} data-target={card.target ?? 'none'}>
        <div className="card-top">
          <div className="card-head">
            <div className="card-id">
              <h2>{card.name}</h2>
              {player && (
                <div className="card-sub">
                  <span className="card-team">{player.team}</span>
                  {positions.length > 0 && <span className="card-pos">{positions.join(', ')}</span>}
                  <InjuryEditor player={player} />
                </div>
              )}
              <div className="card-rost" title="Percent of ESPN leagues that roster this player">
                <b>ROST</b> {!rater.ready ? '…' : formatRostered(rost)}
                {rater.ready && rost !== null ? '%' : ''}
                <span className="card-gp" title="Games played this season">
                  <b>GP</b> {!rater.ready ? '…' : seasonGp === undefined || seasonGp === null ? '—' : seasonGp}
                </span>
              </div>
            </div>
            <div className="card-rank">
              <button type="button" className="card-close" aria-label="Close" onClick={onClose} ref={closeBtn}>
                <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
                  <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </svg>
              </button>
              <div className="card-rk" title={rank ? describePosRank(rank) : 'No position rank yet'}>
                <span className="card-rk-l">POS RK</span>
                {/* Every eligible position's rank (C, LW, RW, D, G order). One and two positions are one line in the standard bubble; only three positions may wrap (smaller text, taller bubble). */}
                <span className="card-rk-v" data-n={rank ? rank.all.length : 1}>
                  {!rater.ready ? '…' : rank ? rank.all.map((e, i) => (
                    <span key={e.pos} className="card-rk-i">
                      {formatPosRank(e)}
                      {i < rank.all.length - 1 ? ',' : ''}
                    </span>
                  )) : '—'}
                </span>
              </div>
            </div>
          </div>
          {(card.team === 'opponent' || labels.current || labels.scheduled || oppTeam) && (
            <div className="card-status" aria-label="Team ownership">
              {card.team === 'opponent' && <span className="card-chip card-chip-opp" title="This card is for the opponent’s team in the Matchup Planner">Opponent’s team</span>}
              {labels.current && <span className={`card-chip card-chip-${card.team === 'opponent' ? owner.status : 'mine'}`}>{labels.current}</span>}
              {oppTeam && <span className="card-chip card-chip-team" title="One of your Opponent Teams">{oppTeam.name}</span>}
              {labels.scheduled && <span className="card-chip card-chip-sched">{labels.scheduled}</span>}
            </div>
          )}
          {card.target === 'my-team' && player && card.team === 'me' && oppTeam && trade && (
            <div className="card-actions" role="group" aria-label={`${oppTeam.name} player`}>
              <button type="button" className="btn small act-trade" onClick={() => { trade.start(player.id); onClose(); }}>
                <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
                  <path d="M2 5.5h11M10 2.5l3 3-3 3M14 10.5H3M6 7.5l-3 3 3 3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                Trade
              </button>
            </div>
          )}
          {card.target === 'my-team' && player && card.team === 'me' && !oppTeam && (
            <CardActions name={card.name} playerId={owner.entry?.playerId ?? player.id} status={owner.status} teamName={myName} onDone={onClose} />
          )}
        </div>
        <div className="card-metrics">
          {metrics.map((m) => (
            <div key={m.key} className="card-metric" title={m.title}>
              <span className="card-metric-l">{m.label}</span>
              <span className="card-metric-v">{m.value}</span>
            </div>
          ))}
        </div>
        {result === 'loading' && <div className="card-note">Loading…</div>}
        {result !== 'loading' && result.status === 'none' && <div className="card-note">No game data for this player yet.</div>}
        {result !== 'loading' && result.status === 'error' && (
          <div className="card-note">
            Game data couldn’t be loaded.{' '}
            <button type="button" className="link-btn" onClick={() => setAttempt((a) => a + 1)}>
              Try again
            </button>
          </div>
        )}
        {table && table.categories.length === 0 && <div className="card-note">No categories are selected in League Settings.</div>}
        {table && table.categories.length > 0 && (
          <>
            <div className="card-scroll" tabIndex={0} aria-label="Game by game statistics">
              <table className="card-table">
                <thead>
                  <tr>
                    <th scope="col" className="card-c-date">Date</th>
                    <th scope="col" className="card-c-opp">Opp</th>
                    {table.categories.map((c) => (
                      <th key={c.id} scope="col" className="card-cat" title={c.title}>
                        {c.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {seasonCells && (
                    <tr className="card-season-row">
                      <th scope="row" colSpan={2} className="card-c-label">
                        <span>FULL SEASON</span>
                      </th>
                      {seasonCells.map((x, j) => (
                        <td key={j} className={x === NOT_AVAILABLE ? 'card-none' : undefined} title={x === NOT_AVAILABLE ? 'Not available' : undefined}>
                          <span>{x}</span>
                        </td>
                      ))}
                    </tr>
                  )}
                  {table.games.map((g, i) => (
                    <Fragment key={i}>
                      {moves.get(i)?.map((m, k) => <MoveRow key={`m${k}`} move={m} span={table.categories.length} />)}
                      <tr className={g.status === 'p' ? undefined : 'card-off'}>
                        <th scope="row" className="card-c-date" title={g.date}>
                          {compactDate(g.date)}
                        </th>
                        <th scope="row" className="card-c-opp" title={`${g.date} ${g.home ? 'vs' : '@'} ${g.opponent}`}>
                          {g.home ? '' : '@'}
                          {g.opponent}
                        </th>
                        {g.cells.map((x, j) => (
                          <td key={j} className={x === NOT_PLAYED || x === NOT_AVAILABLE ? 'card-none' : undefined} title={x === NOT_PLAYED ? 'Did not play' : x === NOT_AVAILABLE ? 'Not available' : undefined}>
                            {x}
                          </td>
                        ))}
                      </tr>
                    </Fragment>
                  ))}
                  {moves.get(table.games.length)?.map((m, k) => <MoveRow key={`m${k}`} move={m} span={table.categories.length} />)}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
