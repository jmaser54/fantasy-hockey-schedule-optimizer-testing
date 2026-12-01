import type { KeyboardEvent } from 'react';

/** The item after `current` in `items`, or undefined when `current` is last (or not in the list). */
export function nextInOrder<T>(items: readonly T[], current: T): T | undefined {
  const i = items.indexOf(current);
  return i >= 0 ? items[i + 1] : undefined;
}

/** A plain Enter (the key name, or the legacy code 13 some mobile keyboards send instead), no modifier key. */
export const isPlainEnter = (e: { key: string; keyCode?: number; charCode?: number; shiftKey: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean }) =>
  (e.key === 'Enter' || e.keyCode === 13 || e.charCode === 13) && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey;

/**
 * Enter moves to the next field of the same group (2026-12-01), so a phone keyboard's "Next" key walks a form
 * such as Daily Lineup Slots. Fields opt in with `enterNext(group, last)`: the group is the set of fields that
 * belong together, in page order. On the last field or with a modifier key nothing is intercepted, so the browser's
 * own Enter behaviour is kept. Search boxes and textareas do not use this.
 *
 * Enter is not skipped while the browser reports a composition, and the next field is only focused, never selected:
 * a programmatic select() leaves the text fields (slot names, unlike the number fields, which have no text selection)
 * with a selected range, a state iOS handles differently from a plain caret (2026-12-01; the cause of the stalled name
 * fields is inferred, not reproduced on a device). The same handler also listens to `keypress`, which a keyboard
 * that sends no usable `keydown` still fires; when keydown handled the key it prevented the keypress, so a press never
 * advances twice. The fields turn autocorrect and spell check off.
 */
export function enterNext(group: string, last = false) {
  const advance = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!isPlainEnter(e)) return;
    const el = e.currentTarget;
    const fields = Array.from(el.ownerDocument.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(`[data-enter-group="${group}"]`)).filter((f) => !f.disabled && !f.readOnly && f.offsetParent !== null);
    const next = nextInOrder<HTMLElement>(fields, el);
    if (!next) return;
    e.preventDefault();
    next.focus();
  };
  return {
    'data-enter-group': group,
    autoCorrect: 'off' as const,
    spellCheck: false,
    enterKeyHint: last ? ('done' as const) : ('next' as const),
    onKeyDown: advance,
    onKeyPress: advance,
  };
}
