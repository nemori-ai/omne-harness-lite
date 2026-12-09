import { randomUUID } from 'node:crypto'
import { ANTHROPIC_RECORDS } from '@omne-harness/pi-ai-anthropic'
import { compareInstants } from '@omne-harness/utc-instant'
import type { BaselineEntry, LiveCell, LiveModel } from './cells.ts'
import type { Measured } from './measure.ts'
import type { ProtocolDriver, UsageRecord } from '../support/matrix/protocol-driver.ts'
import type { Account } from './reconcile.ts'
import { filler, sendSurvey, surveyChains, type Survey } from './upstream-survey.ts'

export const CACHE_KINDS = ['history', 'gap', 'fork', 'upstream'] as const
export type CacheKind = (typeof CACHE_KINDS)[number]
export const isCacheKind = (kind: string): kind is CacheKind =>
  (CACHE_KINDS as readonly string[]).includes(kind)

// The four kinds are not spread over the models: each runs on one inexpensive model of the Messages engine.
export const CACHE_REPRESENTATIVE = 'anthropic/claude-haiku-5.5'

export function cacheCells(models: readonly LiveModel[]): readonly LiveCell[] {
  if (!models.some(model => model.route === CACHE_REPRESENTATIVE))
    throw new Error(
      'Missing inexpensive representative of the cache cells: ' + CACHE_REPRESENTATIVE,
    )
  const route = CACHE_REPRESENTATIVE
  return CACHE_KINDS.map(kind => ({
    id: `${kind}:${route}`,
    kind,
    turns: kind === 'fork' || kind === 'upstream' ? [route] : [route, route, route],
  }))
}

export type Lost = Readonly<{
  declared: number
  expired: number
  upstream: number
  unexplained: number
}>
export type Check = Readonly<{ name: string; holds: boolean; detail: string }>
export type CacheMeasured = Readonly<{
  read: number
  lost: Lost
  unmeasured: number
  /** What the first request of a forked session lost for a reason it gave. */
  forkChanged?: number
  checks?: readonly Check[]
}>

const NO_LOSS: Lost = { declared: 0, expired: 0, upstream: 0, unexplained: 0 }
const number = (lexeme: string) => (Number.isFinite(Number(lexeme)) ? Number(lexeme) : 0)

export function cacheOf(records: readonly UsageRecord[]): CacheMeasured {
  let read = 0
  let unmeasured = 0
  const lost = { ...NO_LOSS }
  for (const record of records.filter(each => each.subject.kind === 'model_call')) {
    const cache = record.cache
    if (cache === undefined || cache.kind === 'unmeasured') {
      unmeasured += 1
      continue
    }
    read += number(cache.read)
    for (const cause of Object.keys(NO_LOSS) as (keyof Lost)[])
      lost[cause] += number(cache.lost[cause])
  }
  return { read, lost, unmeasured }
}

/** The measured accounts of the model calls as the reconcile takes them: what the upstream reported, and what was lost. */
export function accountsOf(records: readonly UsageRecord[]): readonly Account[] {
  return records
    .filter(each => each.subject.kind === 'model_call')
    .flatMap((record): Account[] => {
      const cache = record.cache
      if (cache === undefined || cache.kind === 'unmeasured') return []
      const known = (name: string): number => {
        const item = record.usage.find(each => each.name === name)
        return item?.state === 'known' ? number(item.lexeme) : 0
      }
      const lost = {
        changed: number(cache.lost.declared) + number(cache.lost.unexplained),
        short: number(cache.lost.expired) + number(cache.lost.upstream),
      }
      return [{ read: known('cache-read'), write: known('cache-write'), lost }]
    })
}

export function costOf(records: readonly UsageRecord[]): number | null {
  let sum = 0
  for (const record of records) {
    const cost = record.cost
    if (cost === null) continue
    if (cost.state !== 'known') return null
    sum += number(cost.lexeme)
  }
  return sum
}

export const LOST_TOLERANCE = 0.5
export const LOST_SLACK = 2048

/** Why a cell of the cache kinds is red: an unexplained loss, a loss over its expectation, or a broken check. */
export function judgeCache(measured: Measured, expected: BaselineEntry | undefined): string[] {
  const cache = measured.cache
  if (cache === undefined) return ['the cache accounts were not read']
  const reasons: string[] = []
  if (cache.lost.unexplained > 0)
    reasons.push(`${String(cache.lost.unexplained)} input token(s) lost for no reason given`)
  for (const cause of ['declared', 'expired', 'upstream'] as const) {
    const was = expected?.lost?.[cause]
    const allowed = was === undefined ? null : was * (1 + LOST_TOLERANCE) + LOST_SLACK
    if (allowed !== null && cache.lost[cause] > allowed)
      reasons.push(
        `${String(cache.lost[cause])} token(s) lost as ${cause}, over ${String(allowed)}`,
      )
  }
  for (const check of cache.checks ?? [])
    if (!check.holds) reasons.push(`${check.name}: ${check.detail}`)
  return reasons
}

export type Asking = Readonly<{
  driver: ProtocolDriver
  /** Sends a turn on a model and waits until the Run it starts has ended. */
  turn(session: string, route: string, text: string, index: number): Promise<void>
  questions: readonly string[]
  sleep(ms: number): Promise<void>
  until<T>(label: string, read: () => Promise<T>, done: (value: T) => boolean): Promise<T>
}>

const WITHIN_LIFETIME_MS = 60_000
const LIFETIMES_MS: Readonly<Record<string, number>> = { '5m': 300_000, '1h': 3_600_000 }

export function pastLifetimeMs(route: string): number {
  const record = ANTHROPIC_RECORDS.find(item => item.name === route)
  const cache = record?.wire.cache
  const lifetime = cache?.kind === 'explicit' ? LIFETIMES_MS[cache.ttl] : undefined
  if (lifetime === undefined) throw new Error(`no lifetime of the cache entries of ${route}`)
  return lifetime + 60_000
}
const instant = (at: number) => new Date(at).toISOString().replace(/\.\d{3}Z$/, 'Z')

/** Runs a cell of the history, gap or fork kind and reads the accounts of every request it made. */
export async function runCacheCell(
  asking: Asking,
  cell: LiveCell,
): Promise<Readonly<{ session: string; records: readonly UsageRecord[]; forkChanged?: number }>> {
  const { driver } = asking
  const from = instant(Date.now() - 1_000)
  const session = await driver.createSession()
  const route = cell.turns[0] ?? CACHE_REPRESENTATIVE
  const before = new Set((await driver.listSessions()).sessions)
  for (const [index, text] of asking.questions.slice(0, cell.turns.length).entries()) {
    const said =
      cell.kind === 'history' && index === 0
        ? `Ledger of ${cell.id} run ${randomUUID()}:\n${filler(randomUUID(), 2400)}\n\n${text}`
        : cell.kind === 'fork'
          ? FORK_ASK
          : text
    await asking.turn(session, route, said, index)
    if (cell.kind === 'gap' && index < 2)
      await asking.sleep(index === 0 ? WITHIN_LIFETIME_MS : pastLifetimeMs(route))
  }
  const range = () => ({ from, to: instant(Date.now() + 1_000) })
  const own = async (id: string) => {
    const read = await driver.usageRecords(id, range())
    if (read.outcome !== 'succeeded') throw new Error(`list-usage-records answered ${read.outcome}`)
    return read.entries
  }
  if (cell.kind !== 'fork') return { session, records: await own(session) }
  const child = await asking.until(
    'the spawned session to end a Run',
    async () => {
      const listed = (await driver.listSessions()).sessions.filter(id => !before.has(id))
      const ended = await Promise.all(
        listed.map(async id => [id, await driver.readHistory(id)] as const),
      )
      return ended.find(([, read]) =>
        read.entries.some(entry => entry.kind === 'run.terminal'),
      )?.[0]
    },
    found => found !== undefined,
  )
  if (child === undefined) throw new Error('no spawned session')
  const childRecords = [...(await own(child))].sort((a, b) =>
    a.at === null || b.at === null ? 0 : compareInstants(a.at, b.at),
  )
  const first = childRecords.find(record => record.subject.kind === 'model_call')
  const changed = first?.cache?.kind === 'measured' ? number(first.cache.lost.declared) : 0
  return { session, records: [...(await own(session)), ...childRecords], forkChanged: changed }
}

const FORK_ASK =
  'Use the Agents tool now to dispatch one piece of work: mode spawn, agent coding, instruction ' +
  '"Reply with the single word done." Do nothing else. When its report comes back, reply with it.'

/** The upstream semantics the Messages engine relies on, measured with requests it does not shape. */
export async function upstreamChecks(
  key: string,
  route: string,
  sleep: (ms: number) => Promise<void>,
): Promise<Readonly<{ checks: readonly Check[]; costUsd: number | null; survey: Survey }>> {
  const run = randomUUID()
  const exchanges = await sendSurvey(key, surveyChains(run, route), sleep)
  const read = (id: string): number => exchanges.find(each => each.id === id)?.read ?? 0
  const wrote = (id: string): number => exchanges.find(each => each.id === id)?.write ?? 0
  const costs = exchanges.map(each => each.cost)
  const known = costs.every((cost): cost is number => cost !== null)
  const costUsd = known ? costs.reduce((sum, cost) => sum + cost, 0) : null
  const checks = [
    {
      name: 'a mark inside the part a request read makes an entry there',
      holds: read('a3') > 0 && read('b3') === 0,
      detail: `read ${String(read('a3'))} after the inner mark, ${String(read('b3'))} without it`,
    },
    {
      name: 'a read renews the entries it passes',
      holds: read('c3') > 0 && read('d3') === 0,
      detail: `read ${String(read('c3'))} at 390 s after a read at 210 s, ${String(read('d3'))} untouched`,
    },
    {
      name: 'a request reads nothing of what another still in flight writes',
      holds: read('f1') === 0 && wrote('f1') >= wrote('e1') / 2 && read('e3') > 0,
      detail: `started 150 ms into a cold request with the same system: read ${String(read('f1'))}, wrote ${String(wrote('f1'))} beside ${String(wrote('e1'))}; the request after both read ${String(read('e3'))}`,
    },
    {
      name: 'every request was answered',
      holds: exchanges.length === 14 && exchanges.every(each => each.status === 200),
      detail: `statuses ${exchanges.map(each => each.status).join(', ')}`,
    },
  ]
  return { checks, costUsd, survey: { run, route, exchanges } }
}
