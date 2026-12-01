import { useState } from 'react';
import { enterNext } from './enterNext.ts';
import { CONTACT_ACTION, CONTACT_FIELDS, MESSAGE_MAX, contactReturnUrl } from '../contact.ts';

/** Contact form, opened from the footer. Submits as a normal form post to FormSubmit. */
export function ContactForm({ onBack }: { onBack: () => void }) {
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);

  return (
    <>
      <div className="panel-head">
        <h2>Contact</h2>
        <button className="btn ghost" onClick={onBack}>
          Back
        </button>
      </div>
      <form className="panel-body stack contact-form" action={CONTACT_ACTION} method="POST" onSubmit={() => setSending(true)}>
        {Object.entries(CONTACT_FIELDS).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        <input type="hidden" name="_next" value={contactReturnUrl()} />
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
        <div>
          <button className="btn primary" type="submit" disabled={!message.trim() || sending}>
            {sending ? 'Sending…' : 'Send Message'}
          </button>
        </div>
      </form>
    </>
  );
}
