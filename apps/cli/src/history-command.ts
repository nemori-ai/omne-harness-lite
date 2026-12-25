import { encodeTenantText, type TenantId, rejectionText } from '@omne-harness/public-contract'
import { sessionProtocol } from '@omne-harness/session-protocol'
import type { CliOutput, CommandEnvironment, ExitCode } from './cli-types.ts'
import {
  loadLogin,
  missingOption,
  resolveOwner,
  serverOption,
  tenantOption,
  unrecognized,
  usageError,
} from './command-support.ts'
import { holdsMedia, readsOfSession } from './history-reads.ts'
import { renderEntries, type RawEntry } from './history-render.ts'
import type { CallResult, Link } from './link.ts'
import { readOptions } from './options.ts'
import { exitCodeOf } from './report.ts'

const name = 'read-history'
const defaultPageBytes = '65536'
const maxPages = 10_000

type Page = {
  readonly entries: readonly RawEntry[]
  readonly next: string | null
  readonly exhausted: boolean
  readonly from: string | undefined
}

function pageOf(body: unknown): Page | undefined {
  if (typeof body !== 'object' || body === null) return undefined
  const { entries, next, exhausted, from } = body as Record<string, unknown>
  if (!Array.isArray(entries) || typeof exhausted !== 'boolean') return undefined
  if (next !== null && typeof next !== 'string') return undefined
  // An entry of the prefix of a forked session carries the session whose log holds it.
  const source = typeof from === 'string' ? from : undefined
  const tagged =
    source === undefined ? entries : entries.map(entry => ({ ...entry, inheritedFrom: source }))
  return { entries: tagged as RawEntry[], next, exhausted, from: source }
}

type Reading =
  | { readonly kind: 'complete'; readonly entries: readonly RawEntry[] }
  | {
      readonly kind: 'stopped'
      readonly entries: readonly RawEntry[]
      readonly result: CallResult
      readonly page: number
    }
  | { readonly kind: 'broken'; readonly entries: readonly RawEntry[]; readonly reason: string }
  | { readonly kind: 'refused' }

interface HistoryRequest {
  readonly tenant: TenantId
  readonly session: string
  readonly pageBytes: string
  readonly inherited: boolean
  readonly newId: () => string
}

const partBytes = '1048576'

/** The payload of an entry a page gave only by its size, read in parts, or the call that failed. */
async function payloadOf(
  link: Link,
  request: HistoryRequest,
  entryId: string,
): Promise<{ readonly payload: unknown } | { readonly failed: CallResult }> {
  const { tenant, session } = request
  let text = ''
  let offset: number | null = 0
  while (offset !== null) {
    const body = { tenant, session, entryId, offset, partBytes }
    const result = await link.call(sessionProtocol, 'read-history-entry', body, request.newId())
    if (result.kind !== 'response' || result.outcome !== 'succeeded') return { failed: result }
    const part = result.body as { readonly text: string; readonly next: number | null }
    text += part.text
    offset = part.next
  }
  return { payload: JSON.parse(text) as unknown }
}

async function readAll(
  link: Link,
  request: HistoryRequest,
  firstMessageId: string,
): Promise<Reading> {
  const { tenant, session, pageBytes } = request
  const plain = { tenant, session, cursor: null, direction: 'forward', pageBytes } as const
  const first = request.inherited ? { ...plain, inherited: true } : plain
  const entries: RawEntry[] = []
  let cursor: string | null = null
  for (let page = 1; ; page += 1) {
    if (page > maxPages) return { kind: 'broken', entries, reason: `more than ${maxPages} pages` }
    const messageId = page === 1 ? firstMessageId : request.newId()
    const result = await link.call(
      sessionProtocol,
      'read-history',
      cursor === null ? first : { tenant, session, cursor },
      messageId,
    )
    if (result.kind === 'rejected') return { kind: 'refused' }
    if (result.kind !== 'response' || result.outcome !== 'succeeded')
      return { kind: 'stopped', entries, result, page }
    const read = pageOf(result.body)
    if (read === undefined)
      return { kind: 'broken', entries, reason: `page ${page} is not a history page` }
    for (const { withheld, ...entry } of read.entries) {
      if (withheld === undefined) {
        entries.push(entry)
        continue
      }
      const whole = await payloadOf(link, request, String(entry['entryId']))
      if ('failed' in whole) {
        if (whole.failed.kind === 'rejected') return { kind: 'refused' }
        return { kind: 'stopped', entries, result: whole.failed, page }
      }
      entries.push({ ...entry, payload: whole.payload })
    }
    if (read.exhausted) return { kind: 'complete', entries }
    if (read.next === null)
      return { kind: 'broken', entries, reason: `page ${page} has no cursor but is not the last` }
    if (read.next === cursor)
      return { kind: 'broken', entries, reason: `page ${page} did not advance the cursor` }
    cursor = read.next
  }
}

function incompleteReason(reading: Exclude<Reading, { kind: 'complete' | 'refused' }>): string {
  if (reading.kind === 'broken') return reading.reason
  const { result, page } = reading
  if (result.kind === 'uncertain') return `page ${page} had no trusted answer`
  if (result.kind === 'unavailable') return `page ${page} was not sent: the service is unavailable`
  if (result.kind === 'rejected')
    return `page ${page} was not sent: ${rejectionText(result.rejection)}`
  return `page ${page} was answered ${result.outcome}`
}

function resultObject(
  reading: Exclude<Reading, { kind: 'refused' }>,
  request: Readonly<Record<string, string>>,
): Record<string, unknown> {
  const body = { entries: reading.entries, complete: reading.kind === 'complete' }
  if (reading.kind === 'stopped' && reading.result.kind !== 'response')
    return { result: reading.result.kind, body, request }
  const outcome =
    reading.kind === 'stopped' && reading.result.kind === 'response'
      ? reading.result.outcome
      : 'succeeded'
  return { result: 'response', outcome, body, request }
}

async function historyText(
  link: Link,
  reading: Exclude<Reading, { kind: 'refused' }>,
  at: Readonly<{ tenant: TenantId; session: string; messageId: string; newId: () => string }>,
  json: boolean,
): Promise<string> {
  if (json) {
    const request = { messageId: at.messageId, tenant: encodeTenantText(at.tenant) }
    return `${JSON.stringify(resultObject(reading, request))}\n`
  }
  const reads = holdsMedia(reading.entries)
    ? await readsOfSession(link, { tenant: at.tenant, session: at.session, newId: at.newId })
    : undefined
  return renderEntries(reading.entries, reads)
}

export async function runReadHistory(
  args: readonly string[],
  output: CliOutput,
  environment: CommandEnvironment,
): Promise<ExitCode> {
  const read = readOptions(args, {
    accepted: ['--session', '--tenant', '--page-bytes', serverOption],
    required: ['--session'],
    switches: ['--json', '--inherited'],
  })
  if (read.kind === 'unrecognized') return usageError(output, unrecognized(name))
  if (read.kind === 'missing') return usageError(output, missingOption(name, read.option))
  const given = tenantOption(read.values)
  const pageBytes = read.values.get('--page-bytes') ?? defaultPageBytes
  if (given === null || !/^[1-9][0-9]*$/.test(pageBytes))
    return usageError(output, unrecognized(name))
  const session = read.values.get('--session') ?? ''

  const loaded = loadLogin(read.values, output, environment)
  if (loaded.kind === 'exit') return loaded.code
  const { newId } = environment.services
  const resolved = await resolveOwner(name, session, given, { login: loaded, newId }, output)
  if (resolved.kind === 'exit') return resolved.code
  const { owner } = resolved

  const messageId = newId()
  const reading = await readAll(
    loaded.link,
    { tenant: owner, session, pageBytes, inherited: read.values.has('--inherited'), newId },
    messageId,
  )
  if (reading.kind === 'refused') return usageError(output, unrecognized(name))

  const { entries } = reading
  const text = await historyText(
    loaded.link,
    reading,
    { tenant: owner, session, messageId, newId },
    read.values.has('--json'),
  )
  try {
    output.stdout(text)
  } catch {
    output.stderr(`omne ${name}: cannot write standard output\n`)
    return 1
  }
  if (reading.kind === 'complete') return 0
  output.stderr(
    `omne ${name}: history incomplete after ${entries.length} entries: ${incompleteReason(reading)}\n`,
  )
  if (reading.kind === 'broken') return 1
  const code = exitCodeOf(reading.result)
  if (code === 5) output.stderr(`omne ${name}: result uncertain\n`)
  return code
}
