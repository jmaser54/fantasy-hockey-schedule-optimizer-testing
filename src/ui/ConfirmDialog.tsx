/**
 * The app's own confirmation dialog (never the browser's `confirm()`, which can answer "no" without showing anything, §G 37). The first action is the way out: it has the initial focus, and Escape
 * and the backdrop do the same. Tab stays on the buttons. Closed, the focus goes back to where it was unless the page moved it. Line breaks in the message are kept.
 */
import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';

export interface ConfirmAction {
  label: string;
  look?: 'primary' | 'danger';
  run: () => void;
}

export function ConfirmDialog({ title, message, actions }: { title: string; message?: string; actions: [ConfirmAction, ...ConfirmAction[]] }) {
  const id = useId();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const cancel = useRef(actions[0].run);
  cancel.current = actions[0].run;
  useEffect(() => {
    const from = document.activeElement;
    buttons.current[0]?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' && e.key !== 'Tab') return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') return cancel.current();
      const list = buttons.current.filter((b) => b !== null);
      const at = list.findIndex((b) => b === document.activeElement);
      list[(at + (e.shiftKey ? list.length - 1 : 1)) % list.length]?.focus({ preventScroll: true });
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (document.activeElement === document.body && from instanceof HTMLElement) from.focus({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <div className="backdrop confirm-backdrop" onMouseDown={(e) => e.target === e.currentTarget && actions[0].run()}>
      <div className="panel modal confirm-modal" role="alertdialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={message ? `${id}-msg` : undefined}>
        <h2 id={`${id}-title`} className="confirm-title">{title}</h2>
        {message && <p id={`${id}-msg`} className="confirm-msg">{message}</p>}
        <div className="confirm-actions">
          {actions.map((a, i) => (
            <button key={a.label} type="button" className={`btn${a.look ? ` ${a.look}` : ''}`} ref={(el) => { buttons.current[i] = el; }} onClick={a.run}>{a.label}</button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
