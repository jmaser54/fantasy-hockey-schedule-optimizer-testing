import { useEffect, useRef, useState } from 'react';

/**
 * The page flow around the guided full-roster Add (in memory only, never saved). The incoming player lives here; the guided screen replaces My Team (`roster`) while it is open and ends when
 * the user leaves My Team. It always opens at the very top of the page. Started from another page, Cancel returns to that page and puts its scroll position back (the page is rebuilt, so the
 * scroll is restored once it is tall enough); started on My Team, nothing is recorded or restored. Finishing an Add stays on My Team.
 */
export function useGuidedAddFlow<T extends string>(tab: T, about: boolean, go: (tab: T) => void, myTeamTab: T) {
  const [guidedId, setGuidedId] = useState<string | null>(null);
  const origin = useRef<{ tab: T; y: number } | null>(null);
  useEffect(() => {
    if (tab !== myTeamTab || about) setGuidedId(null);
  }, [tab, about, myTeamTab]);
  useEffect(() => {
    if (guidedId) window.scrollTo(0, 0);
  }, [guidedId]);
  const start = (id: string) => {
    origin.current = tab !== myTeamTab ? { tab, y: window.scrollY } : null;
    setGuidedId(id);
    go(myTeamTab);
  };
  const end = (cancelled: boolean) => {
    const o = origin.current;
    origin.current = null;
    setGuidedId(null);
    if (!cancelled || !o) return;
    go(o.tab);
    restoreScroll(o.y);
  };
  return { guidedId, start, end };
}

/** Puts a rebuilt page's scroll position back (retrying until the page is tall enough). */
function restoreScroll(y: number) {
  let tries = 0;
  const restore = () => {
    window.scrollTo(0, y);
    if (Math.abs(window.scrollY - y) > 2 && ++tries < 30) setTimeout(restore, 50);
  };
  requestAnimationFrame(restore);
}

/**
 * The page flow around the full-IR swap (owner request 2026-12-16; in memory only, never saved). `outgoingId` is the player whose Move to IR found the IR full. Started on My Team it
 * stays there (My Team scrolls to its IR players); started elsewhere it opens My Team, and finishing or cancelling the swap returns to that page and its scroll position. It ends when the
 * user leaves My Team.
 */
export function useIrSwapFlow<T extends string>(tab: T, about: boolean, go: (tab: T) => void, myTeamTab: T) {
  const [outgoingId, setOutgoingId] = useState<string | null>(null);
  const origin = useRef<{ tab: T; y: number } | null>(null);
  useEffect(() => {
    if (tab !== myTeamTab || about) setOutgoingId(null);
  }, [tab, about, myTeamTab]);
  const start = (id: string) => {
    origin.current = tab !== myTeamTab ? { tab, y: window.scrollY } : null;
    setOutgoingId(id);
    go(myTeamTab);
  };
  const end = () => {
    const o = origin.current;
    origin.current = null;
    setOutgoingId(null);
    if (!o) return;
    go(o.tab);
    restoreScroll(o.y);
  };
  return { outgoingId, start, end };
}
