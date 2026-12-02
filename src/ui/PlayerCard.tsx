/**
 * Player Card (2026-12-02): the same modal for every player name in the app. The table is the card: one column per team game (date and opponent, newest first),
 * one row per League Settings category. A name and a close control are the only chrome. Full screen on a phone; the category column stays put while the games scroll.
 * Focus returns to the clicked name on close, without any scrolling or zoom (focus is only moved to buttons, never to a text field).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { loadGameLog, type GameLogResult } from '../data/load.ts';
import { cardCategories, cardTable, NOT_AVAILABLE, NOT_PLAYED } from '../domain/playerCard.ts';
import type { ScoringSettings } from '../domain/scoring.ts';

interface OpenCard {
  nhlId: number;
  name: string;
  opener: HTMLElement | null;
}
const CardCtx = createContext<((nhlId: number, name: string, opener: HTMLElement | null) => void) | null>(null);

/** A player's name: opens the Player Card. Without an NHL id (an ESPN-only or custom player) it is plain text. */
export function PlayerName({ nhlId, name, inButton = false, className }: { nhlId: number | undefined; name: string; /** The name sits inside another button (a Lineup row): a span, so no button nests in a button. */ inButton?: boolean; className?: string }) {
  const open = useContext(CardCtx);
  if (nhlId === undefined || !open) return <span className={className}>{name}</span>;
  if (inButton) {
    return (
      <span
        className={`name-link${className ? ` ${className}` : ''}`}
        role="link"
        onClick={(e) => {
          e.stopPropagation();
          open(nhlId, name, e.currentTarget);
        }}
      >
        {name}
      </span>
    );
  }
  // The button sits in a plain span, the element the name was in before, so every existing style and selector for the name still applies.
  return (
    <span className={className}>
      <button type="button" className="name-link" onClick={(e) => open(nhlId, name, e.currentTarget)}>
        {name}
      </button>
    </span>
  );
}

export function PlayerCardProvider({ scoring, children }: { scoring: ScoringSettings; children: ReactNode }) {
  const [card, setCard] = useState<OpenCard | null>(null);
  const open = useCallback((nhlId: number, name: string, opener: HTMLElement | null) => setCard({ nhlId, name, opener }), []);
  const close = useCallback(() => {
    setCard((c) => {
      // Back to the name that was clicked: a plain focus with no scrolling (no zoom, no viewport change).
      const opener = c?.opener;
      if (opener && opener.isConnected) setTimeout(() => opener.focus({ preventScroll: true }), 0);
      return null;
    });
  }, []);
  return (
    <CardCtx.Provider value={open}>
      {children}
      {card && <PlayerCardModal key={card.nhlId} card={card} scoring={scoring} onClose={close} />}
    </CardCtx.Provider>
  );
}

const compactDate = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

function PlayerCardModal({ card, scoring, onClose }: { card: OpenCard; scoring: ScoringSettings; onClose: () => void }) {
  const [result, setResult] = useState<GameLogResult | 'loading'>('loading');
  const [attempt, setAttempt] = useState(0);
  const dialog = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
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
  const table = useMemo(() => {
    if (result === 'loading' || result.status !== 'ok') return null;
    const selected = result.file.kind === 'S' ? scoring.skater : scoring.goalie;
    return { selected: cardCategories(result.file.kind, selected), ...cardTable(result.file, selected) };
  }, [result, scoring]);
  return (
    <div className="backdrop card-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="panel modal player-card" role="dialog" aria-modal="true" aria-label={`${card.name}`} ref={dialog}>
        <div className="card-head">
          <h2>{card.name}</h2>
          <button type="button" className="icon-btn card-close" aria-label="Close" onClick={onClose} ref={closeBtn}>
            ✕
          </button>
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
        {table && table.selected.length === 0 && <div className="card-note">No categories are selected in League Settings.</div>}
        {table && table.selected.length > 0 && (
          <div className="card-scroll" tabIndex={0} aria-label="Game by game statistics">
            <table className="card-table">
              <thead>
                <tr>
                  <th className="card-cat" scope="col" aria-label="Category" />
                  {table.columns.map((c, i) => (
                    <th key={i} scope="col" className={`card-game${c.status === 'p' ? '' : ' card-off'}`} title={`${c.date} ${c.home ? 'vs' : '@'} ${c.opponent}`}>
                      <span className="card-date">{compactDate(c.date)}</span>
                      <span className="card-opp">
                        {c.home ? '' : '@'}
                        {c.opponent}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((r) => (
                  <tr key={r.id}>
                    <th scope="row" className="card-cat" title={r.title}>
                      {r.label}
                    </th>
                    {r.cells.map((x, i) => (
                      <td key={i} className={x === NOT_PLAYED || x === NOT_AVAILABLE ? 'card-none' : undefined} title={x === NOT_PLAYED ? 'Did not play' : x === NOT_AVAILABLE ? 'Not available' : undefined}>
                        {x}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
