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
    let tries = 0;
    const restore = () => {
      window.scrollTo(0, o.y);
      if (Math.abs(window.scrollY - o.y) > 2 && ++tries < 30) setTimeout(restore, 50);
    };
    requestAnimationFrame(restore);
  };
  return { guidedId, start, end };
}
