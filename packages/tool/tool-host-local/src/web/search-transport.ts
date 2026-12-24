import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { SearchHit, WebFailure } from '@omne-harness/tool-definitions'
import { Agent, fetch as undiciFetch } from 'undici'
import { z } from 'zod'
import { parseContentType, readCapped } from './body.ts'
import {
  searchInputSchema,
  sourceUrlSchema,
  type WebSearchCodec,
  type WebSearchInput,
  type WebSearchRequest,
} from './search-codec.ts'

export type WebSearchTransportOptions = Readonly<{
  codec: WebSearchCodec
  configuration: unknown
  destination: URL
  credential?: Readonly<{ header: string; value: string }>
  timeoutMs: number
  allowInsecureHttp?: boolean
  maxResponseBytes?: number
  certificateAuthority?: string
}>
const MAX_REQUEST_BYTES = 128 * 1024
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024
const requestSchema = z.strictObject({
  method: z.enum(['GET', 'POST']),
  headers: z.record(z.string(), z.string().max(256)),
  query: z.record(z.string().max(100), z.string().max(16_384)).optional(),
  body: z.string().optional(),
})
const hitSchema = z.strictObject({
  title: z.string().max(16_384),
  url: sourceUrlSchema,
  publishedAt: z.string().max(128).optional(),
  excerpt: z.string().max(40_001),
})
const safeHeaders = new Set(['content-type', 'accept'])
const forbiddenCredentialHeaders = new Set([
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  'content-type',
  'accept',
  'cookie',
  'proxy-authorization',
])

const misconfigured = (diagnostic: string): Outcome<never, WebFailure> =>
  fail({ kind: 'misconfigured', diagnostic })

function upstreamStatusFailure(status: number): Outcome<never, WebFailure> {
  switch (status) {
    case 401:
      return fail({ kind: 'key-refused' })
    case 402:
      return fail({ kind: 'quota-exhausted' })
    case 429:
      return fail({ kind: 'rate-limited' })
    default:
      return fail({ kind: 'upstream', status })
  }
}

function parsedJson(bytes: Uint8Array): { value: unknown } | undefined {
  try {
    return { value: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) }
  } catch {
    return undefined
  }
}

async function decodeResponseJson(
  decode: (value: unknown) => ReturnType<WebSearchCodec['decode']>,
  bytes: Uint8Array,
  input: WebSearchInput,
): Promise<Outcome<readonly SearchHit[], WebFailure>> {
  const parsed = parsedJson(bytes)
  if (parsed === undefined)
    return fail({ kind: 'unavailable', diagnostic: 'search provider returned invalid JSON' })
  let decoded: Outcome<readonly SearchHit[], WebFailure>
  try {
    decoded = await Promise.resolve(decode(parsed.value))
  } catch {
    return fail({ kind: 'unavailable', diagnostic: 'search decoder failed' })
  }
  return boundedHits(decoded, input)
}

function boundedHits(
  decoded: Outcome<readonly SearchHit[], WebFailure>,
  input: WebSearchInput,
): Outcome<readonly SearchHit[], WebFailure> {
  if (typeof decoded !== 'object' || decoded === null)
    return fail({ kind: 'unavailable', diagnostic: 'search decoder exceeded result bounds' })
  if ('failure' in decoded) return decoded
  const hits = z.array(hitSchema).max(input.limit).safeParse(decoded.ok)
  return hits.success
    ? succeed(
        hits.data.map(({ publishedAt, ...hit }) => ({
          ...hit,
          ...(publishedAt === undefined ? {} : { publishedAt }),
        })),
      )
    : fail({ kind: 'unavailable', diagnostic: 'search decoder exceeded result bounds' })
}

/** Executes one already-authorized, claimed sending position. Never retries or follows redirects. */
export async function executeWebSearch(
  options: WebSearchTransportOptions,
  requested: WebSearchInput,
  signal: AbortSignal,
): Promise<Outcome<readonly SearchHit[], WebFailure>> {
  const parsedInput = searchInputSchema.safeParse(requested)
  if (
    !parsedInput.success ||
    !Number.isSafeInteger(options.timeoutMs) ||
    options.timeoutMs < 1 ||
    options.timeoutMs > 300_000
  )
    return fail({ kind: 'unavailable', diagnostic: 'invalid search budget or input' })
  const input = parsedInput.data
  let configuration: unknown
  try {
    configuration = structuredClone(options.configuration)
  } catch {
    return fail({ kind: 'unavailable', diagnostic: 'invalid search configuration data' })
  }
  const encode = options.codec.encode
  const decode = options.codec.decode
  const decodeStatus = options.codec.decodeStatus
  const destination = new URL(options.destination.href)
  if (
    destination.username ||
    destination.password ||
    destination.hash ||
    destination.search ||
    destination.href.length > 8192
  )
    return misconfigured('its address holds a user name, a query or a fragment, or is too long')
  if (
    destination.protocol !== 'https:' &&
    !(destination.protocol === 'http:' && options.allowInsecureHttp === true && !options.credential)
  )
    return misconfigured('its address is not https')
  const credential = options.credential
  if (
    credential &&
    (!/^[a-z][a-z0-9-]{0,63}$/iu.test(credential.header) ||
      forbiddenCredentialHeaders.has(credential.header.toLowerCase()) ||
      !credential.value ||
      /[^\x20-\x7e]/u.test(credential.value) ||
      credential.value.length > 16_384)
  )
    return misconfigured('its key holds a character that cannot be sent, or is empty or too long')
  let encoded: Outcome<WebSearchRequest, WebFailure>
  try {
    encoded = await Promise.resolve(encode(input, configuration))
  } catch {
    return fail({ kind: 'unavailable', diagnostic: 'search encoder failed' })
  }
  if (typeof encoded !== 'object' || encoded === null)
    return fail({ kind: 'unavailable', diagnostic: 'invalid encoded search request' })
  if ('failure' in encoded) return encoded
  const request = requestSchema.safeParse(encoded.ok)
  if (!request.success)
    return fail({ kind: 'unavailable', diagnostic: 'invalid encoded search request' })
  const headers: Record<string, string> = {
    accept: 'application/json',
    'user-agent': 'omne-harness-web/0.0.0',
  }
  for (const [name, value] of Object.entries(request.data.headers)) {
    if (!safeHeaders.has(name.toLowerCase()) || /[^\t\x20-\x7e\x80-\xff]/u.test(value))
      return misconfigured('its engine asks for a header that is not sent')
    headers[name.toLowerCase()] = value
  }
  if (request.data.method === 'GET' && request.data.body !== undefined)
    return fail({ kind: 'unavailable', diagnostic: 'GET search cannot contain a body' })
  for (const [key, value] of Object.entries(request.data.query ?? {}))
    destination.searchParams.set(key, value)
  if (
    destination.href.length > 8192 ||
    Buffer.byteLength(request.data.body ?? '') > MAX_REQUEST_BYTES
  )
    return fail({ kind: 'too-large' })
  if (credential) headers[credential.header.toLowerCase()] = credential.value
  if (signal.aborted)
    return fail({ kind: 'unavailable', diagnostic: 'search cancelled before sending' })
  const maximum = options.maxResponseBytes ?? MAX_RESPONSE_BYTES
  if (!Number.isSafeInteger(maximum) || maximum < 1 || maximum > MAX_RESPONSE_BYTES)
    return fail({ kind: 'unavailable', diagnostic: 'invalid response budget' })
  const total = AbortSignal.timeout(options.timeoutMs)
  const agent = new Agent({
    ...(options.certificateAuthority === undefined
      ? {}
      : { connect: { ca: options.certificateAuthority } }),
    connectTimeout: options.timeoutMs,
    headersTimeout: options.timeoutMs,
    bodyTimeout: options.timeoutMs,
  })
  try {
    const response = await undiciFetch(destination, {
      method: request.data.method,
      headers,
      redirect: 'manual',
      dispatcher: agent,
      signal: AbortSignal.any([signal, total]),
      ...(request.data.body === undefined ? {} : { body: request.data.body }),
    })
    const json =
      parseContentType(response.headers.get('content-type')).mediaType === 'application/json'
    if (response.status < 200 || response.status >= 300) {
      if (decodeStatus === undefined || !json) {
        await response.body?.cancel()
        return upstreamStatusFailure(response.status)
      }
      const body = await readCapped(response.body, maximum)
      const parsed = body.truncated ? undefined : parsedJson(body.bytes)
      let answer: Outcome<readonly SearchHit[], WebFailure> | undefined
      try {
        answer =
          parsed &&
          (await Promise.resolve(decodeStatus(response.status, parsed.value, input, configuration)))
      } catch {
        answer = undefined
      }
      return answer === undefined
        ? upstreamStatusFailure(response.status)
        : boundedHits(answer, input)
    }
    const body = await readCapped(response.body, maximum)
    if (body.truncated) return fail({ kind: 'too-large' })
    if (!json)
      return fail({ kind: 'unavailable', diagnostic: 'search provider did not return JSON' })
    return await decodeResponseJson(value => decode(value, input, configuration), body.bytes, input)
  } catch {
    return fail({
      kind: 'unknown',
      diagnostic: signal.aborted
        ? 'search cancelled after sending began'
        : total.aborted
          ? 'search timed out after sending began'
          : 'search transport ended without a confirmed response',
    })
  } finally {
    await agent.destroy()
  }
}
