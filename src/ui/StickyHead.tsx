import { useEffect, useId, useLayoutEffect, useRef, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { forwardSwipe } from './swipeForward.ts';

/**
 * A table with a persistent header and natural scrolling (2026-11-24), shared by the Schedule grid,
 * Roster Evaluation and Player Rankings.
 *
 * - The PAGE does all vertical scrolling: the table area (`.sh-scroll`) scrolls horizontally only
 *   (overflow-y hidden), so there is never a second vertical scroller to hand gestures to.
 * - Pinned columns are native `position: sticky; left` cells inside that horizontal scroller.
 * - The header is a copy of the table's header row in a zero-height strip (`.sh-head`) that is
 *   page-sticky under the tab bar. It follows the table sideways through a CSS scroll-driven animation
 *   (`scroll-timeline` on the scroller, `animation-timeline` on the strip), which browsers run with the
 *   scroll itself (Safari 26+ on the compositor) — no JavaScript scroll syncing. Its pinned cells get the
 *   opposite animation, so they stay put. Sideways edge bounce is off, so the two can't drift apart.
 * - JavaScript only MEASURES on layout changes (not on scroll): the scroll distance for the animation,
 *   the tab bar height, and, for tables with automatic column widths, the column widths of the copy.
 * - Without scroll-driven animations (older browsers) the strip is hidden and the table's own header
 *   row shows instead: aligned, just not sticky.
 * - Swiping sideways from anywhere on the strip (sort headers, pinned rows, their names and pin buttons) scrolls the table too
 *   (`forwardSwipe`, 2026-12-01): the strip is a separate layer, so the browser would otherwise not scroll the table from it. The
 *   strip only declares `touch-action: pan-y`; JavaScript just forwards a sideways drag (and a sideways wheel) to the scroller's
 *   `scrollLeft`, drops the click that would follow a swipe, and never moves anything itself. Taps work as before.
 * The table's own header row stays in place under the strip (invisible) to keep the column widths and
 * space; the strip is the visible, interactive header.
 * - Pinned rows (`pinned`, 2026-11-30) ride in the same strip, under the header, so they stay on screen while
 *   the page scrolls; they slide sideways with the table and their pinned cells hold, exactly like the header.
 *   The table keeps its own (invisible) copy in place, so the strip overlays it at the top and the rows leave
 *   with the table. Without scroll-driven animations the strip is hidden and the in-table rows simply show.
 */
export function StickyHeadTable(props: {
  tableClass: string;
  /** Header row(s): rendered in the strip and, invisibly, in the table. */
  head: ReactNode;
  colgroup?: ReactNode;
  children: ReactNode;
  /** Pinned rows (`<tr>` elements), kept on screen under the header. Rendered twice: visible in the strip, hidden in place in the table. */
  pinned?: ReactNode[];
  /** Columns have fixed widths from CSS (Schedule): no width measuring needed. */
  fixedLayout?: boolean;
  scrollClass?: string;
  /**
   * The header has no controls (Schedule, 2026-11-28): it lets touches and the mouse wheel through to the
   * table's own scroller underneath, so a sideways swipe on the header scrolls the grid natively, as one
   * gesture with the rows (still no scroll syncing). A tap on the header is dropped, so it can't reach a
   * row hidden under it.
   */
  passThrough?: boolean;
}) {
  const hasPinned = !!props.pinned && props.pinned.length > 0;
  const name = `--sh-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const root = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const table = useRef<HTMLTableElement>(null);
  const strip = useRef<HTMLTableElement>(null);
  const headWrap = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const measure = () => {
      const r = root.current;
      const s = scroller.current;
      const t = table.current;
      const h = strip.current;
      if (!r || !s || !t || !h) return;
      const bar = document.querySelector('.tabbar')?.getBoundingClientRect().height ?? 0;
      r.style.setProperty('--sh-top', `${Math.round(bar)}px`);
      r.style.setProperty('--sh-max', `${Math.max(0, s.scrollWidth - s.clientWidth)}px`);
      // The strip's real height: it then leaves the screen together with the table's last row.
      r.style.setProperty('--sh-h', `${Math.round(h.getBoundingClientRect().height)}px`);
      if (!props.fixedLayout) {
        // Copy the table's real column widths onto the header copy (auto-width tables).
        const src = t.tHead?.rows[0]?.cells;
        const dst = h.tHead?.rows[0]?.cells;
        if (src && dst && src.length === dst.length) {
          h.style.width = `${t.getBoundingClientRect().width}px`;
          for (let i = 0; i < src.length; i++) {
            const w = `${src[i]!.getBoundingClientRect().width}px`;
            dst[i]!.style.width = w;
            dst[i]!.style.minWidth = w;
            dst[i]!.style.maxWidth = w;
          }
        }
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (table.current) ro.observe(table.current);
    if (scroller.current) ro.observe(scroller.current);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  });

  // A sideways swipe or wheel on the header strip scrolls the table (see the component comment).
  useEffect(() => (headWrap.current && scroller.current ? forwardSwipe(headWrap.current, scroller.current) : undefined), []);

  // With passThrough, clicks land on whatever is under the header; drop those inside the visible header.
  const dropHeaderClicks = (e: MouseEvent) => {
    const r = strip.current?.parentElement?.getBoundingClientRect();
    if (r && r.height > 0 && e.clientY >= r.top && e.clientY <= r.bottom && e.clientX >= r.left && e.clientX <= r.right) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  return (
    <div className={`sh ${props.passThrough ? 'sh-pass' : ''}`} ref={root} style={{ timelineScope: name, '--sh-tl': name } as CSSProperties}>
      <div className="sh-head" ref={headWrap}>
        <div className="sh-clip">
          <table ref={strip} className={`${props.tableClass} sh-strip`}>
            {props.colgroup}
            <thead>{props.head}</thead>
            {hasPinned && <tbody className="pinned-rows">{props.pinned}</tbody>}
          </table>
        </div>
      </div>
      <div ref={scroller} className={`sh-scroll ${props.scrollClass ?? ''}`} onClickCapture={props.passThrough ? dropHeaderClicks : undefined} style={{ scrollTimeline: `${name} x` } as CSSProperties}>
        <table ref={table} className={props.tableClass}>
          {props.colgroup}
          <thead className="sh-under">{props.head}</thead>
          {hasPinned && <tbody className="pinned-rows sh-under">{props.pinned}</tbody>}
          {props.children}
        </table>
      </div>
    </div>
  );
}
