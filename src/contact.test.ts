import { describe, expect, it, vi } from 'vitest';
import { CONTACT_ENDPOINT, CONTACT_SUBJECT, HONEYPOT_FIELD, sendContact } from './contact.ts';

const fields = { name: 'Pat', email: 'pat@example.com', message: 'Hello' };
const respond = (status: number, json?: unknown) => vi.fn(async () => new Response(json === undefined ? 'oops' : JSON.stringify(json), { status }));

describe('contact form (Formspree)', () => {
  it('posts the fields, the subject and an empty honeypot to the supplied endpoint, asking for JSON', async () => {
    const f = respond(200, { ok: true });
    expect(await sendContact(fields, f as unknown as typeof fetch)).toEqual({ ok: true });
    expect(CONTACT_ENDPOINT).toBe('https://formspree.io/f/meakozrz');
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://formspree.io/f/meakozrz');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Accept).toBe('application/json');
    const body = init.body as FormData;
    expect([body.get('name'), body.get('email'), body.get('message'), body.get('_subject'), body.get(HONEYPOT_FIELD)]).toEqual(['Pat', 'pat@example.com', 'Hello', CONTACT_SUBJECT, '']);
  });
  it('is a success only for an ok status; a rejection reports Formspree’s message, other failures a generic one', async () => {
    const bad = await sendContact(fields, respond(422, { errors: [{ message: 'email must be an email' }] }) as unknown as typeof fetch);
    expect(bad).toMatchObject({ ok: false });
    expect(bad.ok === false && bad.message).toContain('email must be an email');
    const down = await sendContact(fields, respond(521) as unknown as typeof fetch);
    expect(down.ok === false && down.message).toMatch(/could not be sent/);
    const offline = await sendContact(fields, (async () => { throw new TypeError('network'); }) as unknown as typeof fetch);
    expect(offline.ok).toBe(false);
  });
});
