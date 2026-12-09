import { createUpstreamCache } from '@omne-harness/pi-ai-transport/simulated'
import { createGatewayCache } from '../../src/lab/model-gateway/cache.ts'
import type { Check } from './cache-cells.ts'
import { SURVEY_PATH, digestOf, surveyChains, type Survey } from './upstream-survey.ts'

/** One request as it went to the upstream, and what the upstream said it read and wrote of it. */
export type Sent = Readonly<{
  id: string
  /** The moment the request was started: the lifetime of an entry runs from it. */
  at: string
  /** The moment its answer had come: no request started before it reads what this one wrote. Unstated: at once. */
  answeredAt?: string
  path: string
  body: string
  read: number
  write: number
  /** What the account of the product says this request lost; absent when no account answers the request. */
  lost?: Lost
}>
/** What an account lost: to a change of what was sent, and short of what the change let it keep (expired, or the upstream). */
export type Lost = Readonly<{ changed: number; short: number }>
/** One account of the product: what the upstream reported of the request, and what the account says it lost. */
export type Account = Readonly<{ read: number; write: number; lost: Lost }>

type Replayed = Readonly<{
  sent: Sent
  /** Where the simulation reads up to, in blocks, and the tokens the upstream counted up to there, when a request told. */
  readAt: number
  expected: number | undefined
  /** The last block the simulation writes up to, and what the upstream had cached up to there before, when a request told. */
  wroteAt: number | undefined
  before: number | undefined
}>

/**
 * Sends requests through the cache simulation of the lab gateway at the moments they were sent. Tokens are the
 * upstream's own: a prefix takes its count from the first request that reads or writes up to it. A request the
 * simulation takes as no conversation gives null.
 */
function replayed(requests: readonly Sent[], make: typeof createUpstreamCache) {
  const cache = createGatewayCache(make)
  const counted = new Map<string, number>()
  return requests.map((sent): Replayed | null => {
    const answered = sent.answeredAt === undefined ? undefined : Date.parse(sent.answeredAt)
    const taken = cache.take({ path: sent.path, rawBody: sent.body }, Date.parse(sent.at), answered)
    if (taken === null) return null
    const { read, written } = taken.reading
    const prefix = (at: number): string => taken.wire.digestAt(at) ?? ''
    const expected = read === 0 ? 0 : counted.get(prefix(read))
    if (read > 0 && expected === undefined) counted.set(prefix(read), sent.read)
    const last = written.at(-1)
    const before = last === undefined ? undefined : counted.get(prefix(last.at))
    if (last !== undefined) counted.set(prefix(last.at), sent.read + sent.write)
    return { sent, readAt: read, expected, wroteAt: last?.at, before }
  })
}

/** Why what the upstream wrote is not what the simulation writes, when it is not. */
function miswritten({ sent, wroteAt, before }: Replayed): string | null {
  if ((wroteAt === undefined) !== (sent.write === 0))
    return `${sent.id}: the upstream wrote ${String(sent.write)}, the simulation ${wroteAt === undefined ? 'nothing' : `up to block ${String(wroteAt)}`}`
  const cached = sent.read + sent.write
  return before !== undefined && before !== cached
    ? `${sent.id}: the upstream cached ${String(cached)} up to block ${String(wroteAt)}, and ${String(before)} before`
    : null
}

/**
 * Sends the requests of a survey through the simulation, and names each request the simulation reads or writes
 * otherwise than the upstream reported.
 */
export function reconcileSurvey(survey: Survey, make = createUpstreamCache): readonly string[] {
  const bodies = new Map(
    surveyChains(survey.run, survey.route)
      .flat()
      .map(step => [step.id, step.body]),
  )
  const stale = survey.exchanges.filter(sent => {
    const body = bodies.get(sent.id)
    return body === undefined || digestOf(body) !== sent.digest
  })
  const fresh = survey.exchanges.filter(sent => !stale.includes(sent))
  const requests = fresh.map((sent): Sent => ({
    id: sent.id,
    at: sent.at,
    ...(sent.answered === undefined ? {} : { answeredAt: sent.answered }),
    path: SURVEY_PATH,
    body: bodies.get(sent.id) ?? '',
    read: sent.read,
    write: sent.write,
  }))
  const differing = new Map<string, string[]>(
    stale.map(sent => [
      sent.id,
      [`${sent.id}: the survey no longer builds the request that was recorded`],
    ]),
  )
  for (const each of replayed(requests, make)) {
    if (each === null) continue
    const { sent, readAt, expected } = each
    const said: string[] = []
    if (expected === undefined ? sent.read === 0 : expected !== sent.read)
      said.push(
        `${sent.id}: the upstream read ${String(sent.read)}, the simulation ${String(expected ?? 'an entry')} at block ${String(readAt)}`,
      )
    const write = miswritten(each)
    if (write !== null) said.push(write)
    differing.set(sent.id, said)
  }
  return survey.exchanges.flatMap(sent => differing.get(sent.id) ?? [])
}

/** The check the upstream cell carries: its survey is sent by no session, so nothing of it is shared, and what was read counts too. */
export function surveyCheck(survey: Survey): Check {
  const differing = reconcileSurvey(survey)
  const none = survey.exchanges.length === 0
  return {
    name: 'the cache simulation reads and writes what the upstream did, request for request',
    holds: !none && differing.length === 0,
    detail: none
      ? 'no request was sent'
      : differing.length === 0
        ? `${String(survey.exchanges.length)} requests`
        : differing.join('; '),
  }
}

/** How what the upstream read of a request stands to what the simulation reads; `unsized`: of a prefix no request told the size of before. */
export type ReadVerdict = 'equal' | 'more' | 'less' | 'unsized' | 'skipped'
/** How what the account lost to a change stands to what it loses once the upstream reads as the simulation; `untold`: the account does not tell, `unanswered`: no account. */
export type ChangedVerdict = 'equal' | 'differs' | 'untold' | 'unanswered' | 'skipped'
export type Row = Readonly<{
  id: string
  read: ReadVerdict
  wrote: boolean
  changed: ChangedVerdict
  note: string
}>
export type Reconciled = Readonly<{
  rows: readonly Row[]
  /** Every difference that counts, in the order of the requests. */
  red: readonly string[]
  miswritten: readonly string[]
  mischanged: readonly string[]
}>

function readOf({
  sent,
  readAt,
  expected,
}: Replayed): Readonly<{ verdict: ReadVerdict; note: string }> {
  const up = String(sent.read)
  if (expected === undefined)
    return sent.read === 0
      ? {
          verdict: 'less',
          note: `the upstream read 0 where the simulation reads up to block ${String(readAt)}`,
        }
      : { verdict: 'unsized', note: `the upstream read ${up} up to block ${String(readAt)}` }
  if (sent.read === expected) return { verdict: 'equal', note: `read ${up}` }
  return sent.read > expected
    ? {
        verdict: 'more',
        note: `the upstream read ${up}, the simulation ${expected === 0 ? 'nothing' : String(expected)}`,
      }
    : {
        verdict: 'less',
        note: `the upstream read ${up} where the simulation reads ${String(expected)} at block ${String(readAt)}`,
      }
}

/**
 * What the account loses to a change once the upstream reads what the simulation reads. An account splits what a
 * request could read into what its change let it keep and the rest: a read under what it kept moves only what it
 * fell short by. Null: the upstream read more and nothing was short, so the account does not tell what it kept.
 */
export function changedAt(sent: Sent, lost: Lost, simulated: number): number | null {
  if (simulated === sent.read) return lost.changed
  if (simulated < sent.read) return lost.short > 0 ? lost.changed : null
  const readable = sent.read + lost.changed + lost.short
  return Math.max(0, readable - Math.max(simulated, sent.read + lost.short))
}

function changedOf({
  sent,
  expected,
}: Replayed): Readonly<{ verdict: ChangedVerdict; said: string }> {
  if (sent.lost === undefined)
    return { verdict: 'unanswered', said: `${sent.id}: no account of the product answers it` }
  if (expected === undefined) return { verdict: 'untold', said: '' }
  const simulated = changedAt(sent, sent.lost, expected)
  if (simulated === null) return { verdict: 'untold', said: '' }
  return simulated === sent.lost.changed
    ? { verdict: 'equal', said: '' }
    : {
        verdict: 'differs',
        said: `${sent.id}: the account lost ${String(sent.lost.changed)} to a change, and ${String(simulated)} once it reads the ${String(expected)} the simulation reads`,
      }
}

/**
 * Sends the requests a cache cell captured through the simulation. What the upstream wrote must be what the
 * simulation writes, and what the accounts lost to a change must be what they lose under the simulation: either
 * is red. What was read is only reported: the traffic of others on the same key moves it.
 */
export function reconcileCaptured(
  requests: readonly Sent[],
  make = createUpstreamCache,
): Reconciled {
  const rows: Row[] = []
  const red: string[] = []
  const wrong: string[] = []
  const mischanged: string[] = []
  for (const [index, each] of replayed(requests, make).entries()) {
    if (each === null) {
      rows.push({
        id: requests[index]?.id ?? '',
        read: 'skipped',
        wrote: true,
        changed: 'skipped',
        note: 'not a conversation',
      })
      continue
    }
    const read = readOf(each)
    const write = miswritten(each)
    const changed = changedOf(each)
    if (write !== null) {
      wrong.push(write)
      red.push(write)
    }
    if (changed.said !== '') {
      mischanged.push(changed.said)
      red.push(changed.said)
    }
    rows.push({
      id: each.sent.id,
      read: read.verdict,
      wrote: write === null,
      changed: changed.verdict,
      note: read.note,
    })
  }
  return { rows, red, miswritten: wrong, mischanged }
}

/** Gives each request the account that reports the same read and write, each account to one request, in order. */
export function answered(requests: readonly Sent[], accounts: readonly Account[]): readonly Sent[] {
  const left = [...accounts]
  return requests.map(sent => {
    const at = left.findIndex(each => each.read === sent.read && each.write === sent.write)
    if (at < 0) return sent
    const [account] = left.splice(at, 1)
    return account === undefined ? sent : { ...sent, lost: account.lost }
  })
}

/** The two checks a cell of the cache kinds carries of its own requests; what was read is in the detail only. */
export function reconcileChecks(reconciled: Reconciled): readonly Check[] {
  const rows = reconciled.rows.filter(row => row.read !== 'skipped')
  const many = (verdict: ReadVerdict): string =>
    String(rows.filter(row => row.read === verdict).length)
  const none = rows.length === 0
  const requests = `${String(rows.length)} requests`
  const untold = String(rows.filter(row => row.changed === 'untold').length)
  return [
    {
      name: 'the cache simulation writes what the upstream wrote, request for request',
      holds: !none && reconciled.miswritten.length === 0,
      detail: none
        ? 'no conversation was captured'
        : reconciled.miswritten.length === 0
          ? requests
          : reconciled.miswritten.join('; '),
    },
    {
      name: 'the accounts lose to a change under the cache simulation what they lost under the upstream, request for request',
      holds: !none && reconciled.mischanged.length === 0,
      detail: none
        ? 'no conversation was captured'
        : reconciled.mischanged.length === 0
          ? `${requests}, ${untold} the account does not tell of; read: ${many('equal')} equal, ${many('more')} more, ${many('less')} less, ${many('unsized')} of a prefix no request sized before`
          : reconciled.mischanged.join('; '),
    },
  ]
}

type Line = Readonly<{
  exchange?: unknown
  at?: unknown
  url?: unknown
  part?: unknown
  status?: unknown
  body?: unknown
}>
type Usage = Readonly<Record<string, unknown>>

const numberOf = (value: unknown): number => (typeof value === 'number' ? value : 0)

/** What the last frames of an answer say the upstream read and wrote; null when no frame carries usage. */
function usageOf(answer: string): Readonly<{ read: number; write: number }> | null {
  let found = false
  let read = 0
  let write = 0
  for (const match of answer.matchAll(/^data: (\{.*\})$/gmu)) {
    let event: { usage?: Usage; message?: { usage?: Usage }; response?: { usage?: Usage } }
    try {
      event = JSON.parse(match[1] ?? '') as typeof event
    } catch {
      continue
    }
    const usage = event.usage ?? event.message?.usage ?? event.response?.usage
    if (usage === undefined) continue
    found = true
    const details = (usage['prompt_tokens_details'] ?? usage['input_tokens_details']) as
      | Usage
      | undefined
    read = Math.max(read, numberOf(usage['cache_read_input_tokens'] ?? details?.['cached_tokens']))
    write = Math.max(
      write,
      numberOf(usage['cache_creation_input_tokens'] ?? details?.['cache_write_tokens']),
    )
  }
  return found ? { read, write } : null
}

/** The requests a run captured, in the order they were started: those that were answered with usage. */
export function capturedOf(text: string): readonly Sent[] {
  const lines = text
    .split('\n')
    .filter(line => line.trim() !== '')
    .map(line => JSON.parse(line) as Line)
  const answers = new Map(
    lines.filter(line => line.part === 'response').map(line => [line.exchange, line]),
  )
  return lines.flatMap((line): Sent[] => {
    if (line.part !== 'request' || typeof line.body !== 'string') return []
    const answer = answers.get(line.exchange)
    if (answer?.status !== 200 || typeof answer.body !== 'string') return []
    const usage = usageOf(answer.body)
    if (usage === null) return []
    return [
      {
        id: String(line.exchange),
        at: String(line.at),
        answeredAt: String(answer.at),
        path: new URL(String(line.url)).pathname,
        body: line.body,
        ...usage,
      },
    ]
  })
}
