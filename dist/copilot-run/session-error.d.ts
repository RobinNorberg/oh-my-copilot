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
/** The kind of a session error from its errorType, HTTP status and errorCode. */
export declare function sessionErrorKind(errorType: string, statusCode?: number, errorCode?: string): CopilotRunSessionErrorKind;
/**
 * Whether a `session.error` reports a failed model call, which ends the turn:
 * it carries the failed turn's `turnId`, an HTTP `statusCode`, or a kind
 * other than `other`. A timeline error (a `session.log` at level error: an
 * MCP, policy or notification message with no turnId and no status) does not.
 */
export declare function sessionErrorEndsTurn(data: Record<string, unknown>, e: CopilotRunSessionError): boolean;
/** A `session.error` event's data as a CopilotRunSessionError; `resetDate` from quotaResetDate of an earlier model call failure. */
export declare function sessionErrorOf(data: Record<string, unknown>, resetDate?: string): CopilotRunSessionError;
/**
 * The reset date a failed model call reported for an exhausted quota
 * (`model.call_failure` data `quotaSnapshots`, not in the SDK's typed fields:
 * read defensively): the `premium_interactions` snapshot's `resetDate`, else
 * the first exhausted snapshot's (remainingPercentage 0). Only a parseable
 * date is returned, normalized to ISO 8601.
 */
export declare function quotaResetDate(data: Record<string, unknown>): string | undefined;
/** One line for a lane error or a park: `Copilot quota exhausted (HTTP 402 quota_exceeded): <message>`. */
export declare function describeSessionError(e: CopilotRunSessionError): string;
//# sourceMappingURL=session-error.d.ts.map