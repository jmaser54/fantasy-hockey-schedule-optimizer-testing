/**
 * HTTP failures of the NHL / ESPN fetches (2026-12-18 incident). The NHL Stats REST API answers a request it will not serve with HTTP 400 and a reason in the body,
 * such as {"message":"Unsupported request (CANONICAL_ORDER)"}. Before this the refresh threw only "HTTP 400 <url>", retried the 400 four times, and cut the message
 * at 300 characters, so the reason never reached a log. An HttpError keeps the status and the start of the body ahead of the URL, and says whether a retry can help.
 */
export class HttpError extends Error {
  readonly status: number;
  readonly body: string;
  readonly url: string;
  constructor(status: number, body: string, url: string) {
    super(`HTTP ${status}${body ? ` ${body}` : ''} (${url})`);
    this.name = 'HttpError';
    this.status = status;
    this.body = body;
    this.url = url;
  }
}

/** Timeouts, rate limits and server errors can pass; any other 4xx is a deterministic refusal of the request itself. */
export const isRetryableStatus = (status: number): boolean => status === 408 || status === 429 || status >= 500;

/** Build the error for a response that is not ok, with the first 300 characters of its body (whitespace collapsed). */
export async function httpError(res: { status: number; text: () => Promise<string> }, url: string): Promise<HttpError> {
  let body = '';
  try {
    body = (await res.text()).replace(/\s+/g, ' ').trim().slice(0, 300);
  } catch {
    // the body is a diagnostic only
  }
  return new HttpError(res.status, body, url);
}

/**
 * The request itself was refused (a 4xx that is not a timeout or rate limit): retrying, or waiting for the NHL's feeds to catch up, will not help; the request
 * must change. Recognises an HttpError and any error carrying a numeric `status`.
 */
export function isRequestRejected(err: unknown): boolean {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 && !isRetryableStatus(status);
}
