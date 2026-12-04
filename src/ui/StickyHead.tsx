import { useEffect, useId, useLayoutEffect, useRef, type CSSProperties, type FocusEvent, type MouseEvent, type ReactNode } from 'react';
import { forwardSwipe } from './swipeForward.ts';

/** The most (px, in total) a frozen table may grow to give every numeric column its 3px minimum padding; a bound so a surprise can never widen the table much. */
const MAX_GROW = 8;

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
  /**
   * Sort stability (2026-12-04, auto-layout tables): while this key is unchanged, sorting never re-flows the columns or changes the table's width. The first sort
   * freezes the widths the user is looking at (the key is the layout configuration: anything that changes the columns or the rows' text changes it, as does the
   * window width). On a phone the frozen widths are first redistributed (see `capacity`). A readability guard gives the freeze up for that configuration
   * (columns re-flow as before, never clipped) if any number would not fit its column.
   */
  freezeKey?: string;
  /**
   * Phones only: the rows holding each column's widest values (the extremes of every sortable column), rendered in a hidden copy of the table. They fix each
   * column's content width for every sort, so the existing total width can be shared out among the columns (padding shrinks equally) without ever widening the table.
   */
  capacity?: ReactNode;
}) {
  const hasPinned = !!props.pinned && props.pinned.length > 0;
  const name = `--sh-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const root = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const table = useRef<HTMLTableElement>(null);
  const strip = useRef<HTMLTableElement>(null);
  const headWrap = useRef<HTMLDivElement>(null);
  const cap = useRef<HTMLTableElement>(null);
  const frozen = useRef<string | null>(null);
  const blocked = useRef<string | null>(null);

  const keyNow = () => `${props.freezeKey}|${window.innerWidth}|${[...(table.current?.tHead?.rows[0]?.cells ?? [])].map((c) => (c.textContent ?? '').replace(/[↓↑\s]/g, '')).join(',')}`;
  const release = () => {
    const t = table.current;
    if (!t?.tHead?.rows[0]) return;
    for (const el of [t, strip.current]) el?.classList.remove('frz', 'frz-pad');
    t.style.tableLayout = '';
    t.style.width = '';
    t.style.removeProperty('--frz-pad');
    strip.current?.style.removeProperty('--frz-pad');
    for (const c of t.tHead.rows[0].cells) c.style.width = '';
    frozen.current = null;
  };
  // The widest text in an element (its text nodes only, so the zero-width sort arrow and padding don't count).
  const textWidth = (el: Element | undefined) => {
    let m = 0;
    if (!el) return m;
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (!(n.textContent ?? '').replace(/[↓↑\s]/g, '')) continue;
      const r = document.createRange();
      r.selectNodeContents(n);
      m = Math.max(m, r.getBoundingClientRect().width);
    }
    return m;
  };
  // Freeze the layout the user is looking at when they start sorting, so sorting never re-flows the columns or changes the total width.
  const freezeNow = () => {
    const t = table.current;
    if (!props.freezeKey || props.fixedLayout || !t?.tHead?.rows[0] || frozen.current || blocked.current === keyNow()) return;
    const cells = [...t.tHead.rows[0].cells];
    const widths = cells.map((c) => c.getBoundingClientRect().width);
    const total = t.getBoundingClientRect().width;
    let pad: number | undefined;
    let growBy = 0;
    const ch = cap.current?.tHead?.rows[0]?.cells;
    if (cap.current && ch && ch.length === cells.length) {
      // Every numeric column gets its widest content (over every sort) plus the same padding, within the existing total width; the pinned # and Player columns keep their widths.
      // Only when the current widths can't hold some column's widest content at its natural padding; otherwise the layout the user sees stays exactly as it is.
      const fixed = (c: HTMLElement) => !c.classList.contains('n') || c.classList.contains('rk');
      const rows = [...cap.current.tBodies].flatMap((b) => [...b.rows]);
      const content = cells.map((c, i) => (fixed(c) ? 0 : Math.max(textWidth(ch[i]), ...rows.map((r) => textWidth(r.cells[i])))));
      const nat = (c: HTMLElement) => parseFloat(getComputedStyle(c).paddingLeft) + parseFloat(getComputedStyle(c).paddingRight);
      const short = cells.some((c, i) => !fixed(c) && widths[i]! < content[i]! + nat(c) - 0.5);
      const nNum = cells.filter((c) => !fixed(c)).length;
      const avail = total - cells.reduce((a, c, i) => a + (fixed(c) ? widths[i]! : 0), 0);
      const p = (avail - content.reduce((a, x) => a + x, 0)) / nNum;
      // Where the width can't give every column the 3px minimum padding (phones, where the table already scrolls sideways), grow the table by just that shortfall (never more than MAX_GROW);
      // beyond that, keep the natural widths and let the readability guard decide.
      const grow = p < 3 ? (3 - p) * nNum : 0;
      if (short && grow <= MAX_GROW) {
        pad = Math.max(p, 3);
        growBy = grow;
        cells.forEach((c, i) => {
          if (!fixed(c)) widths[i] = content[i]! + pad!;
        });
      }
    }
    for (const el of [t, strip.current]) {
      el?.classList.add('frz');
      if (pad !== undefined) {
        el?.classList.add('frz-pad');
        el?.style.setProperty('--frz-pad', `${pad / 2}px`);
      }
    }
    t.style.tableLayout = 'fixed';
    t.style.width = `${total + growBy}px`;
    cells.forEach((c, i) => (c.style.width = `${widths[i]}px`));
    frozen.current = keyNow();
  };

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
      if (props.freezeKey && !props.fixedLayout) {
        if (frozen.current && frozen.current !== keyNow()) {
          release();
          blocked.current = null;
        }
        // Readability guard: if any number no longer fits its frozen column, go back to natural widths for this layout.
        if (frozen.current && [...t.tBodies].some((b) => [...b.rows].some((r) => [...r.cells].some((c) => c.classList.contains('n') && c.scrollWidth > c.clientWidth + 1)))) {
          release();
          blocked.current = keyNow();
        }
      }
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

  // Keyboard focus on a header in the strip brings it into view: the strip is clipped (it can't scroll), so the table scrolls to it, clear of the pinned columns.
  const focusHeader = (e: FocusEvent<HTMLElement>) => {
    const th = (e.target as HTMLElement).closest('th');
    const sc = scroller.current;
    const row = strip.current?.tHead?.rows[0];
    if (!th || !sc || !row || th.classList.contains('rk') || th.classList.contains('sticky') || th.classList.contains('sg-name')) return;
    const pinned = [...row.cells].filter((c) => c.classList.contains('rk') || c.classList.contains('sticky') || c.classList.contains('sg-name')).reduce((a, c) => a + c.getBoundingClientRect().width, 0);
    const r = th.getBoundingClientRect();
    const sr = sc.getBoundingClientRect();
    if (r.left < sr.left + pinned) sc.scrollLeft -= sr.left + pinned - r.left;
    else if (r.right > sr.right) sc.scrollLeft += r.right - sr.right;
  };

  return (
    <div
      className={`sh ${props.passThrough ? 'sh-pass' : ''}`}
      ref={root}
      onClickCapture={props.freezeKey ? (e) => (e.target as Element).closest('th.sortable') && freezeNow() : undefined}
      style={{ timelineScope: name, '--sh-tl': name } as CSSProperties}
    >
      <div className="sh-head" ref={headWrap} onFocus={focusHeader}>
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
      {props.freezeKey && props.capacity && (
        <table ref={cap} className={`${props.tableClass} sh-cap`} aria-hidden="true">
          <thead>{props.head}</thead>
          <tbody>{props.capacity}</tbody>
        </table>
      )}
    </div>
  );
}
