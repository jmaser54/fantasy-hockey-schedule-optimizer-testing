import type { KeyboardEvent } from 'react';

/** The item after `current` in `items`, or undefined when `current` is last (or not in the list). */
export function nextInOrder<T>(items: readonly T[], current: T): T | undefined {
  const i = items.indexOf(current);
  return i >= 0 ? items[i + 1] : undefined;
}

/** A plain Enter: no modifier key. (Not skipped while "composing": see enterNext.) */
export const isPlainEnter = (e: { key: string; shiftKey: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean }) =>
  e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey;

/**
 * Enter moves to the next field of the same group (2026-12-01), so a phone keyboard's "Next" key walks a form
 * such as Daily Lineup Slots. Fields opt in with `enterNext(group, last)`: the group is the set of fields that
 * belong together, in page order. On the last field or with a modifier key nothing is intercepted, so the browser's own Enter behaviour (a form's submit, a no-op) is kept. Search boxes and
 * textareas do not use this. Enter is NOT skipped while the browser reports a composition (2026-12-01 fix): on a phone the
 * text fields (slot names) are often in a predictive-text / autocorrect composition, so the check made Enter do nothing in
 * every text field while the number fields (never composing) kept working. These fields also turn autocorrect and spell
 * check off, which is what starts that composition.
 */
export function enterNext(group: string, last = false) {
  return {
    'data-enter-group': group,
    autoCorrect: 'off' as const,
    spellCheck: false,
    enterKeyHint: last ? ('done' as const) : ('next' as const),
    onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
      if (!isPlainEnter(e)) return;
      const el = e.currentTarget;
      const fields = Array.from(el.ownerDocument.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(`[data-enter-group="${group}"]`)).filter((f) => !f.disabled && !f.readOnly && f.offsetParent !== null);
      const next = nextInOrder<HTMLElement>(fields, el);
      if (!next) return;
      e.preventDefault();
      next.focus();
      if (next instanceof HTMLInputElement && (next.type === 'text' || next.type === 'number')) next.select();
    },
  };
}
