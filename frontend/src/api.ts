import type {
  Language,
  Mode,
  ProblemDetail,
  ProblemSummary,
  Submission,
  SubmissionEvent,
  Telemetry,
} from './types';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfterSec?: number,
  ) {
    super(message);
  }
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      message = body.message ?? body.error ?? message;
    } catch {
      /* non-JSON body */
    }
    const retry = res.headers.get('Retry-After');
    throw new ApiError(message, res.status, retry ? Number(retry) : undefined);
  }
  return res.json() as Promise<T>;
}

export const fetchProblems = () => fetch('/api/problems').then(json<ProblemSummary[]>);
export const fetchProblem = (slug: string) => fetch(`/api/problems/${slug}`).then(json<ProblemDetail>);
export const fetchSubmission = (id: string) => fetch(`/api/submissions/${id}`).then(json<Submission>);
export const fetchSubmissions = (slug: string) =>
  fetch(`/api/submissions?problemSlug=${encodeURIComponent(slug)}`).then(json<Submission[]>);
export const fetchTelemetry = () => fetch('/api/telemetry').then(json<Telemetry>);

export interface CreatedSubmission {
  submissionId: string;
  status: string;
  correlationId: string;
  replayed: boolean;
}

/** A fresh Idempotency-Key per click makes double-clicks and network retries safe. */
export function createSubmission(body: {
  problemSlug: string;
  language: Language;
  sourceCode: string;
  mode: Mode;
}): Promise<CreatedSubmission> {
  return fetch('/api/submissions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(body),
  }).then(json<CreatedSubmission>);
}

/** Opens the live verdict stream; resolves ws:// or wss:// from the page origin. */
export function openSubmissionSocket(
  id: string,
  onEvent: (e: SubmissionEvent) => void,
  onClose: (clean: boolean) => void,
): WebSocket {
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${window.location.host}/ws/submissions/${id}`);
  ws.onmessage = (m) => {
    try {
      onEvent(JSON.parse(m.data as string) as SubmissionEvent);
    } catch {
      /* ignore malformed frames */
    }
  };
  ws.onclose = (ev) => onClose(ev.code === 1000);
  ws.onerror = () => ws.close();
  return ws;
}
