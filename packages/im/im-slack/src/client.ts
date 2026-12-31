import { ErrorCode, LogLevel, WebClient, type Logger } from '@slack/web-api'
import type { AccountFault } from '@omne-harness/im-contract'

export const KEYS = { app: 'app-token', bot: 'bot-token' } as const
export type SlackEnvironment = Readonly<{
  /** Where the methods are. Only a stand-in is anywhere else than Slack itself. */
  apiUrl: string
  /** How long one call may take before nobody waits for it any more. */
  timeoutMs: number
}>
export const SLACK: SlackEnvironment = { apiUrl: 'https://slack.com/api/', timeoutMs: 20_000 }

const nothing = (): void => {}
/** The library writes tokens' owners, addresses and whole messages to its log, so it has none. */
export const SILENT: Logger = {
  debug: nothing,
  info: nothing,
  warn: nothing,
  error: nothing,
  setLevel: nothing,
  setName: nothing,
  getLevel: () => LogLevel.ERROR,
}

const common = ({ apiUrl, timeoutMs }: SlackEnvironment) => ({
  slackApiUrl: apiUrl,
  timeout: timeoutMs,
  logger: SILENT,
})
/** What it writes goes once: by itself the library tries again when no answer comes, and the message is there twice. */
export const writerOf = (token: string, environment: SlackEnvironment): WebClient =>
  new WebClient(token, {
    ...common(environment),
    retryConfig: { retries: 0 },
    rejectRateLimitedCalls: true,
  })
export const readerOf = (token: string, environment: SlackEnvironment): WebClient =>
  new WebClient(token, {
    ...common(environment),
    retryConfig: { retries: 2, minTimeout: 500, maxTimeout: 2_000 },
  })

type Thrown = Readonly<{
  code?: unknown
  data?: Readonly<{ error?: unknown; needed?: unknown }>
  retryAfter?: unknown
  original?: Readonly<{ cause?: Readonly<{ code?: unknown }> }>
}>
/** What went wrong with a call, by what can be told about its effect. `not-made`: no connection was ever there. */
export type CallTrouble =
  | Readonly<{ kind: 'said'; error: string; needed: string | null }>
  | Readonly<{ kind: 'too-soon'; afterMs: number }>
  | Readonly<{ kind: 'not-made' | 'no-answer' }>

/** Slack says of these that a part of what was asked may have been done. */
const MAY_BE_DONE: ReadonlySet<string> = new Set([
  'fatal_error',
  'internal_error',
  'service_unavailable',
  'request_timeout',
])
const SOONER = new Set(['ratelimited', 'rate_limited'])
const NEVER_THERE = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH'])
const DEFAULT_WAIT_MS = 5_000

export function troubleOf(thrown: unknown): CallTrouble {
  const { code, data, retryAfter, original } = (thrown ?? {}) as Thrown
  if (code === ErrorCode.RateLimitedError)
    return { kind: 'too-soon', afterMs: Math.max(1, Number(retryAfter) || 1) * 1_000 }
  if (code === ErrorCode.PlatformError) {
    const error = String(data?.error ?? 'unknown_error')
    if (SOONER.has(error)) return { kind: 'too-soon', afterMs: DEFAULT_WAIT_MS }
    if (MAY_BE_DONE.has(error)) return { kind: 'no-answer' }
    return { kind: 'said', error, needed: typeof data?.needed === 'string' ? data.needed : null }
  }
  if (code === ErrorCode.RequestError && NEVER_THERE.has(String(original?.cause?.code)))
    return { kind: 'not-made' }
  return { kind: 'no-answer' }
}

/** Slack no longer takes the key: nothing but a new one helps. */
const KEY_ERRORS = new Set([
  'invalid_auth',
  'not_authed',
  'account_inactive',
  'token_revoked',
  'token_expired',
  'not_allowed_token_type',
  'user_removed_from_team',
  'team_disabled',
])
export function faultOf(thrown: unknown, key: string): AccountFault {
  const trouble = troubleOf(thrown)
  if (trouble.kind !== 'said') return { kind: 'unreachable', what: null }
  if (KEY_ERRORS.has(trouble.error)) return { kind: 'key-refused', what: key }
  if (trouble.error === 'missing_scope')
    return { kind: 'permission-missing', what: trouble.needed ?? key }
  return { kind: 'unreachable', what: null }
}
