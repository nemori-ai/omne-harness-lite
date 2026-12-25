import { succeed, type Outcome } from '@omne-harness/operation-result'
import {
  judgeForkPoint,
  relatedSessionOf,
  type ForkFacts,
  type RelatedSession,
  type SessionCommand,
  type SessionFailure,
} from '@omne-harness/session-contract'
import type { JsonValue } from '@omne-harness/sql-contract'
import type { PrefixRow } from './worker/prefix-rows.ts'
import { decodeValue } from './codec.ts'
import {
  failure,
  readHandler,
  sessionDomainOf,
  unavailable,
  type Context,
  type TenantDomainRef,
} from './context.ts'
import { modelViewPrefix } from './model-view-identity.ts'
import { sessionStands } from './work-cache.ts'

type Row = Readonly<Record<string, JsonValue>>

/** What a create carries of the other end of its relation when that end keeps a domain of its own. */
export type Handed = Readonly<{
  there: TenantDomainRef
  carried: Readonly<{ related: RelatedSession | null; fork?: ForkFacts; start?: JsonValue }>
}>

export type Submit = (domain: TenantDomainRef, rows: readonly PrefixRow[]) => Promise<boolean>

export const PREFIX_PAGE_BYTES = 512 * 1024
const KEPT_EXPORTS = 4
const KEPT_EXPORT_BYTES = 32 * 1024 * 1024
const exportsOf = new WeakMap<object, Map<string, Promise<Outcome<Row[][], SessionFailure>>>>()

const sizeOf = (row: Row): number =>
  Object.values(row).reduce<number>(
    (sum, value) => sum + (typeof value === 'string' ? value.length : 4),
    16,
  )

async function exported<P>(
  context: Context<P>,
  there: TenantDomainRef,
  source: Readonly<{ session: string; epoch: string; upper: string }>,
): Promise<Outcome<Row[][], SessionFailure>> {
  const pages: Row[][] = []
  for (let after = '0'; ;) {
    const read = await readHandler(
      context,
      there.domain,
      'session.fork-export',
      { tenant: there.text, ...source, after, bytes: PREFIX_PAGE_BYTES },
      { opensAtRest: true },
    )
    if ('failure' in read) return read
    if (read.ok['kind'] !== 'page')
      return failure(unavailable('the prefix of the source of the fork is not readable'))
    pages.push(read.ok['rows'] as Row[])
    if (read.ok['done'] === true) return succeed(pages)
    if (read.ok['last'] === after)
      return failure(unavailable('the export of the prefix of the fork does not advance'))
    after = String(read.ok['last'])
  }
}

/** The prefix of a source at a point, read once for the forks that start there one after another. */
function exportOnce<P>(
  context: Context<P>,
  there: TenantDomainRef,
  source: Readonly<{ session: string; epoch: string; upper: string }>,
): Promise<Outcome<Row[][], SessionFailure>> {
  const { database } = context.options.storage
  let kept = exportsOf.get(database)
  if (kept === undefined) {
    kept = new Map()
    exportsOf.set(database, kept)
  }
  const held = kept
  const key = JSON.stringify([there.domain.transactionDomain, source.epoch, source.upper])
  const cached = held.get(key)
  if (cached !== undefined) return cached
  const task = exported(context, there, source)
  held.set(key, task)
  for (const oldest of held.keys()) {
    if (held.size <= KEPT_EXPORTS) break
    held.delete(oldest)
  }
  void task.then(result => {
    const bytes =
      'failure' in result ? Infinity : result.ok.flat().reduce((sum, row) => sum + sizeOf(row), 0)
    if (bytes > KEPT_EXPORT_BYTES && held.get(key) === task) held.delete(key)
  })
  return task
}

async function imported(
  submit: Submit,
  own: TenantDomainRef,
  pages: readonly Row[][],
): Promise<boolean> {
  let batch: Row[] = []
  let bytes = 0
  const flush = async (): Promise<boolean> => {
    if (batch.length === 0) return true
    const rows = batch
    batch = []
    bytes = 0
    return submit(own, rows as unknown as PrefixRow[])
  }
  for (const row of pages.flat()) {
    const size = sizeOf(row)
    if (bytes + size > PREFIX_PAGE_BYTES && !(await flush())) return false
    batch.push(row)
    bytes += size
  }
  return flush()
}

type Point = Parameters<typeof judgeForkPoint>[0]
type Create = Extract<SessionCommand, { kind: 'create' }>
type Carried = Readonly<{ carried: Handed['carried']; takesPrefix: boolean }>

function relatedCreate(
  command: SessionCommand,
): Readonly<{ create: Create; other: string; point: Point | null }> | null {
  if (command.kind !== 'create') return null
  const other = relatedSessionOf(command.input.creation)
  if (other === null) return null
  const { fork } = command.input.creation
  return { create: command, other, point: fork?.source === other ? fork.point : null }
}

async function carriedFrom<P>(
  context: Context<P>,
  ends: Readonly<{ own: TenantDomainRef; there: TenantDomainRef; other: string }>,
  point: Point | null,
): Promise<Outcome<Carried, SessionFailure>> {
  const read = await readHandler(
    context,
    ends.there.domain,
    'session.related',
    { tenant: ends.own.text, session: ends.other, fork: point as unknown as JsonValue },
    { opensAtRest: true },
  )
  if ('failure' in read) return read
  if (read.ok['kind'] === 'absent')
    return succeed({ carried: { related: null }, takesPrefix: false })
  if (read.ok['kind'] !== 'related')
    return failure(unavailable('the other end of the relation is not readable'))
  const related = decodeValue(read.ok['related'] as JsonValue) as RelatedSession
  const facts = read.ok['fork'] ?? null
  if (point === null || facts === null) return succeed({ carried: { related }, takesPrefix: false })
  const forkFacts = decodeValue(facts) as ForkFacts
  const start = read.ok['start'] ?? null
  const carried = { related, fork: forkFacts, ...(start === null ? {} : { start }) }
  const takesPrefix = start !== null && judgeForkPoint(point, forkFacts) === 'boundary'
  return succeed({ carried, takesPrefix })
}

async function broughtPrefix<P>(
  context: Context<P>,
  ends: Readonly<{ own: TenantDomainRef; there: TenantDomainRef; other: string }>,
  taken: Readonly<{ session: Create['input']['session']; point: Point; submit: Submit }>,
): Promise<Outcome<never, SessionFailure> | null> {
  const { own, there, other } = ends
  // A create asked again finds its session there with the prefix it took the first time.
  const made = await sessionStands({
    storage: context.options.storage,
    domain: own.domain,
    tenant: own.text,
    session: taken.session,
  })
  if (made) return null
  const { point } = taken
  const epoch = point.epoch.slice(modelViewPrefix(own.text, other).length)
  const pages = await exportOnce(context, there, { session: other, epoch, upper: point.upper })
  if ('failure' in pages) return pages
  if (await imported(taken.submit, own, pages.ok)) return null
  return failure(unavailable('the prefix of the fork was not written to its session'))
}

/** Reads the other end of the relation of a create where it is kept, and brings the prefix of a fork
 *  into the domain of the new session. Null: one domain keeps both, and the commit reads it itself. */
export async function handOver<P>(
  context: Context<P>,
  command: SessionCommand,
  own: TenantDomainRef,
  submit: Submit,
): Promise<Outcome<Handed | null, SessionFailure>> {
  const asked = relatedCreate(command)
  if (asked === null) return succeed(null)
  const { input } = asked.create
  const there = await sessionDomainOf(context, input.tenant, asked.other)
  if ('failure' in there) return there
  if (there.ok.domain.transactionDomain === own.domain.transactionDomain) return succeed(null)
  const { point } = asked
  if (point !== null && (await context.options.onDisk?.(own.text)) === false)
    return failure(unavailable('the source of the fork is not on disk yet'))
  const ends = { own, there: there.ok, other: asked.other }
  const read = await carriedFrom(context, ends, point)
  if ('failure' in read) return read
  const handed: Handed = { there: there.ok, carried: read.ok.carried }
  if (point === null || !read.ok.takesPrefix) return succeed(handed)
  const lost = await broughtPrefix(context, ends, { session: input.session, point, submit })
  return lost ?? succeed(handed)
}
