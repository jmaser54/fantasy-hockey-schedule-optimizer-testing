/**
 * Contact form delivery (Formspree, 2026-12-08; replaced FormSubmit): an asynchronous POST to the form's endpoint, so the visitor stays on the page,
 * success is shown only after Formspree confirms it, and a failure keeps what was typed.
 *
 * Spam protection: Formspree's honeypot field (`_gotcha`, hidden from people, filled in by simple bots; Formspree discards those submissions). Formspree's
 * reCAPTCHA is a setting on the form in its dashboard (it is not requested from this page); FormSubmit's `_captcha`, `_template` and `_next` fields have no
 * Formspree equivalent and were dropped. Formspree uses the `email` field as the reply-to address and `_subject` as the email subject.
 */
export const CONTACT_ENDPOINT = 'https://formspree.io/f/meakozrz';
export const CONTACT_SUBJECT = 'Playoff Planner — Contact form message';
export const HONEYPOT_FIELD = '_gotcha';
export const MESSAGE_MAX = 5000;
const TIMEOUT_MS = 15_000;

export interface ContactFields {
  name: string;
  email: string;
  message: string;
  /** The honeypot's value: empty for a person. */
  honeypot?: string;
}

export type ContactResult = { ok: true } | { ok: false; message: string };

const GENERIC_ERROR = 'Your message could not be sent. Please try again in a moment.';

/** Sends the message. Resolves (never throws) with ok only when Formspree answers with a success status. */
export async function sendContact(fields: ContactFields, fetchFn: typeof fetch = fetch): Promise<ContactResult> {
  const body = new FormData();
  body.set('name', fields.name);
  body.set('email', fields.email);
  body.set('message', fields.message);
  body.set('_subject', CONTACT_SUBJECT);
  body.set(HONEYPOT_FIELD, fields.honeypot ?? '');
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchFn(CONTACT_ENDPOINT, { method: 'POST', body, headers: { Accept: 'application/json' }, signal: ctl.signal });
    if (res.ok) return { ok: true };
    let detail = '';
    try {
      const data = (await res.json()) as { error?: unknown; errors?: { message?: unknown }[] };
      const first = Array.isArray(data.errors) ? data.errors.map((e) => e.message).find((m): m is string => typeof m === 'string') : undefined;
      detail = first ?? (typeof data.error === 'string' ? data.error : '');
    } catch {
      /* not JSON: keep the generic text */
    }
    return { ok: false, message: detail ? `${GENERIC_ERROR} (${detail})` : GENERIC_ERROR };
  } catch {
    return { ok: false, message: GENERIC_ERROR };
  } finally {
    clearTimeout(timer);
  }
}
