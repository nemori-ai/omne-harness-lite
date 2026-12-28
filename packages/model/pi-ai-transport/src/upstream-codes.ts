import type { ModelFault } from '@omne-harness/model-contract'
import type { StatusCause } from './termination.ts'
import { said } from './termination.ts'

/** The names upstreams give an error, over every interface: https://openrouter.ai/docs/api/reference/errors-and-debugging,
 *  https://platform.claude.com/docs/en/api/errors, https://platform.openai.com/docs/guides/error-codes. */
const CAUSES: Readonly<Record<StatusCause, readonly string[]>> = {
  'upstream-unavailable': [
    'rate_limit_exceeded',
    'rate_limit_error',
    'provider_overloaded',
    'overloaded_error',
    'server_is_overloaded',
    'slow_down',
    'provider_unavailable',
    'server',
    'server_error',
    'internal_server_error',
    'api_error',
    'timeout',
    'timeout_error',
    'unmapped',
  ],
  credential: ['authentication', 'authentication_error', 'permission_error'],
  'input-rejected': [
    'billing_error',
    'payment_required',
    'insufficient_quota',
    'context_length_exceeded',
    'max_tokens_exceeded',
    'token_limit_exceeded',
    'string_too_long',
    'permission_denied',
    'invalid_request',
    'invalid_request_error',
    'invalid_prompt',
    'not_found',
    'not_found_error',
    'precondition_failed',
    'payload_too_large',
    'request_too_large',
    'unprocessable',
    'content_policy_violation',
    'image_content_policy_violation',
    'refusal',
    'invalid_image',
    'image_too_large',
    'image_too_small',
    'unsupported_image_format',
    'image_not_found',
    'image_download_failed',
  ],
  'upstream-protocol': [],
}

const BY_CODE: ReadonlyMap<string, StatusCause> = new Map(
  (Object.keys(CAUSES) as StatusCause[]).flatMap(cause =>
    CAUSES[cause].map(code => [code, cause] as const),
  ),
)
const THROTTLED: ReadonlySet<string> = new Set(['rate_limit_exceeded', 'rate_limit_error'])
const UNPAID: ReadonlySet<string> = new Set([
  'billing_error',
  'payment_required',
  'insufficient_quota',
])

const marksOf = (code: string) => ({
  ...(THROTTLED.has(code) ? { throttled: true as const } : {}),
  ...(UNPAID.has(code) ? { exhausted: true as const } : {}),
})

/** The fault of an error an upstream named inside its answer; the first name known here decides. */
export function codeFault(codes: readonly (string | null)[], words: string | null): ModelFault {
  const code = codes.find(each => each !== null && BY_CODE.has(each)) ?? null
  const cause = (code === null ? undefined : BY_CODE.get(code)) ?? 'unclassified'
  const fault = said({ cause, diagnostic: 'in-band-error', upstreamStatus: null }, words)
  return code === null ? fault : { ...fault, ...marksOf(code) }
}

const UNAUTHENTICATED = 401

/** The fault of an answer whose status alone says too little: a 403 is a key without the right or a refused content,
 *  a 429 a passing limit or an empty account. Null when its body gives no name known here, and for a 401, whose status
 *  says all there is: OpenAI names a wrong key an `invalid_request_error`. */
export function namedFault(status: number, body: string): ModelFault | null {
  if (status === UNAUTHENTICATED) return null
  const code = namesIn(body).find(each => BY_CODE.has(each))
  const cause = code === undefined ? undefined : BY_CODE.get(code)
  if (code === undefined || cause === undefined) return null
  return {
    cause,
    diagnostic: `http-${status}`,
    upstreamStatus: String(status),
    ...marksOf(code),
  }
}

const TOO_LARGE_STATUS = 413
const TOO_LARGE: ReadonlySet<string> = new Set(['payload_too_large', 'request_too_large'])

/** The fault of a request refused for its size, with the size it had; null for any other answer. */
export function sizeFault(
  status: number,
  body: string | null,
  sent: number | undefined,
): ModelFault | null {
  const named = body !== null && namesIn(body).some(name => TOO_LARGE.has(name))
  if (status !== TOO_LARGE_STATUS && !named) return null
  return {
    cause: 'input-over-limit',
    diagnostic: `http-${status}`,
    upstreamStatus: String(status),
    reported: {
      metric: 'request-bytes',
      limit: null,
      actual: sent === undefined ? null : String(sent),
    },
  }
}

function namesIn(body: string): readonly string[] {
  let value: unknown
  try {
    value = JSON.parse(body)
  } catch {
    return []
  }
  const error = memberOf(value, 'error')
  return [
    memberOf(memberOf(error, 'metadata'), 'error_type'),
    memberOf(error, 'error_type'),
    memberOf(value, 'error_type'),
    memberOf(error, 'code'),
    memberOf(error, 'type'),
  ].filter(name => typeof name === 'string')
}

function memberOf(value: unknown, name: string): unknown {
  return typeof value === 'object' && value !== null && Object.hasOwn(value, name)
    ? (value as Readonly<Record<string, unknown>>)[name]
    : undefined
}
