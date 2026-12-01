/**
 * The runtime error a Copilot session ended on: the last `session.error`
 * event of a copilot_run job (SDK v2 `ErrorData`: `errorType`, `message`,
 * optional `statusCode` and `errorCode`), kept when no call of the main agent
 * succeeded in a later turn. The job then ends `failed` with it, and a factory lane carries it
 * in its result, so a session that never got a model turn does not look like
 * a clean finish that left no changes.
 *
 * `kind` is grounded in the SDK's documented fields only: `errorType`
 * ("quota", "rate_limit", "authentication", "authorization", ...), the HTTP
 * `statusCode` and the `errorCode` (`quota_exceeded`, `rate_limited`,
 * `ai_credit_soft_cap_exhausted`, ...). `credit-cap` is the runtime-local
 * `ai_credit_soft_cap_exhausted` (errorType `session_limits`): the session's
 * own AI-credit limit (`--max-ai-credits`, which copilot_run sets from
 * maxCredits) is spent, not the account's quota.
 *
 * Not every `session.error` ends the session's work: the runtime also emits
 * it for timeline errors (a `session.log` at level error, with any errorType
 * and no `turnId`). sessionErrorEndsTurn tells a model-call failure apart.
 * Dependency-free.
 */

export type CopilotRunSessionErrorKind = 'quota' | 'rate-limit' | 'auth' | 'credit-cap' | 'other';

export interface CopilotRunSessionError {
  kind: CopilotRunSessionErrorKind;
  /** The SDK's errorType (an open string). */
  errorType: string;
  /** The runtime's message, without its trailing request id. */
  message: string;
  statusCode?: number;
  errorCode?: string;
  /** Quota only: when the exhausted quota resets (ISO 8601), when a failed model call reported it. */
  resetDate?: string;
}

const MESSAGE_MAX = 300;
/** errorType and errorCode are open strings: only a short token passes into reports and park reasons. */
const ERROR_TYPE = /^[a-z_]{1,40}$/;
const ERROR_CODE = /^[A-Za-z0-9_.-]{1,80}$/;

/** The kind of a session error from its errorType, HTTP status and errorCode. */
export function sessionErrorKind(errorType: string, statusCode?: number, errorCode?: string): CopilotRunSessionErrorKind {
  const code = errorCode?.toLowerCase() ?? '';
  if (errorType === 'quota' || statusCode === 402 || code === 'quota_exceeded') return 'quota';
  if (errorType === 'rate_limit' || statusCode === 429 || code === 'rate_limited') return 'rate-limit';
  if (errorType === 'authentication' || errorType === 'authorization' || statusCode === 401 || statusCode === 403) return 'auth';
  if (code === 'ai_credit_soft_cap_exhausted') return 'credit-cap';
  return 'other';
}

/**
 * Whether a `session.error` reports a failed model call, which ends the turn:
 * it carries the failed turn's `turnId`, an HTTP `statusCode`, or a kind
 * other than `other`. A timeline error (a `session.log` at level error: an
 * MCP, policy or notification message with no turnId and no status) does not.
 */
export function sessionErrorEndsTurn(data: Record<string, unknown>, e: CopilotRunSessionError): boolean {
  return e.kind !== 'other' || (typeof data.turnId === 'string' && data.turnId !== '') || e.statusCode !== undefined;
}

/** A `session.error` event's data as a CopilotRunSessionError; `resetDate` from quotaResetDate of an earlier model call failure. */
export function sessionErrorOf(data: Record<string, unknown>, resetDate?: string): CopilotRunSessionError {
  const errorType = typeof data.errorType === 'string' && ERROR_TYPE.test(data.errorType) ? data.errorType : 'unknown';
  const statusCode = typeof data.statusCode === 'number' && Number.isInteger(data.statusCode) ? data.statusCode : undefined;
  const errorCode = typeof data.errorCode === 'string' && ERROR_CODE.test(data.errorCode) ? data.errorCode : undefined;
  // Control characters (escape sequences, NUL) never reach a terminal or a park reason.
  const text = typeof data.message === 'string' ? data.message.replace(/\p{Cc}+/gu, ' ') : '';
  const raw = text.trim() ? text : `session.error ${errorType}`;
  const message = raw.replace(/\s*\(Request ID: [^)]*\)\s*$/i, '').replace(/\s+/g, ' ').trim().slice(0, MESSAGE_MAX);
  const kind = sessionErrorKind(errorType, statusCode, errorCode);
  return {
    kind,
    errorType,
    message,
    ...(statusCode !== undefined ? { statusCode } : {}),
    ...(errorCode !== undefined ? { errorCode } : {}),
    ...(kind === 'quota' && resetDate ? { resetDate } : {}),
  };
}

/**
 * The reset date a failed model call reported for an exhausted quota
 * (`model.call_failure` data `quotaSnapshots`, not in the SDK's typed fields:
 * read defensively): the `premium_interactions` snapshot's `resetDate`, else
 * the first exhausted snapshot's (remainingPercentage 0). Only a parseable
 * date is returned, normalized to ISO 8601.
 */
export function quotaResetDate(data: Record<string, unknown>): string | undefined {
  const snapshots = data.quotaSnapshots;
  if (!snapshots || typeof snapshots !== 'object' || Array.isArray(snapshots)) return undefined;
  const all = snapshots as Record<string, unknown>;
  const dateOf = (s: unknown): string | undefined => {
    if (!s || typeof s !== 'object') return undefined;
    const d = (s as Record<string, unknown>).resetDate;
    if (typeof d !== 'string' || d.length > 64) return undefined;
    const ms = Date.parse(d);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
  };
  const premium = dateOf(all.premium_interactions);
  if (premium) return premium;
  for (const s of Object.values(all)) {
    if (s && typeof s === 'object' && (s as Record<string, unknown>).remainingPercentage === 0) {
      const d = dateOf(s);
      if (d) return d;
    }
  }
  return undefined;
}

/** One line for a lane error or a park: `Copilot quota exhausted (HTTP 402 quota_exceeded): <message>`. */
export function describeSessionError(e: CopilotRunSessionError): string {
  const label = e.kind === 'quota' ? 'Copilot quota exhausted'
    : e.kind === 'rate-limit' ? 'Copilot rate limit'
      : e.kind === 'auth' ? 'Copilot authentication failed'
        : e.kind === 'credit-cap' ? 'Copilot session AI-credit limit reached (the session\'s --max-ai-credits cap, not the account quota)'
          : `Copilot session error (${e.errorType})`;
  const codes = [e.statusCode !== undefined ? `HTTP ${e.statusCode}` : '', e.errorCode ?? ''].filter(Boolean).join(' ');
  return `${label}${codes ? ` (${codes})` : ''}: ${e.message}`;
}
