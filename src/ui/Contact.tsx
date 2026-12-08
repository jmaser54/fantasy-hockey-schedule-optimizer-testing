import { useRef, useState, type FormEvent } from 'react';
import { enterNext } from './enterNext.ts';
import { HONEYPOT_FIELD, MESSAGE_MAX, sendContact } from '../contact.ts';

/** Contact form, opened from the footer. Sends in the background to Formspree: stays on the page, reports success only once confirmed, and keeps the text on failure. */
export function ContactForm({ onBack, onSent }: { onBack: () => void; onSent: () => void }) {
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy.current || !message.trim()) return; // a request is already in progress (double tap / Enter)
    busy.current = true;
    setSending(true);
    setError(null);
    const f = new FormData(e.currentTarget);
    const result = await sendContact({ name: String(f.get('name') ?? ''), email: String(f.get('email') ?? ''), message, honeypot: String(f.get(HONEYPOT_FIELD) ?? '') });
    busy.current = false;
    setSending(false);
    if (result.ok) onSent();
    else setError(result.message);
  };

  return (
    <>
      <div className="panel-head">
        <h2>Contact</h2>
        <button className="btn ghost" onClick={onBack}>
          Back
        </button>
      </div>
      <form className="panel-body stack contact-form" onSubmit={submit}>
        <input type="text" name={HONEYPOT_FIELD} tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position: 'absolute', left: '-10000px', width: 1, height: 1, opacity: 0 }} />
        <p className="small muted" style={{ margin: 0 }}>
          Have feedback? Send us a message.
        </p>
        <div className="form-row">
          <div className="field">
            <label htmlFor="contact-name">Name (optional)</label>
            <input id="contact-name" name="name" {...enterNext('contact')} autoComplete="name" maxLength={100} />
          </div>
          <div className="field">
            <label htmlFor="contact-email">Email (optional, for a reply)</label>
            <input id="contact-email" name="email" {...enterNext('contact')} type="email" autoComplete="email" inputMode="email" maxLength={200} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="contact-message">Message</label>
          <textarea id="contact-message" name="message" data-enter-group="contact" required value={message} onChange={(e) => setMessage(e.target.value)} maxLength={MESSAGE_MAX} />
        </div>
        {error && (
          <div className="notice error" role="alert">
            {error}
          </div>
        )}
        <div>
          <button className="btn primary" type="submit" disabled={!message.trim() || sending}>
            {sending ? 'Sending…' : 'Send Message'}
          </button>
        </div>
      </form>
    </>
  );
}
