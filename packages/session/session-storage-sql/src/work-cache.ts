import { randomUUID } from 'node:crypto'
import {
  batchCallKeys,
  reduce,
  type HistoryEntry,
  type SessionCall,
  type SessionHistoryIndex,
  type SessionHistoryReads,
  type SettledCallLookup,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import {
  type DomainRef,
  type HeldEpoch,
  type JsonValue,
  type SqlStorage,
} from '@omne-harness/sql-contract'
import { decodeValue, encodeValue } from './codec.ts'
import { readEntryTexts, StoredEntryMalformed } from './entry-codec.ts'
import type { HistoryBasis } from './worker/history-index.ts'
import { EXECUTIONS_NEEDED } from './worker/settled-executions.ts'
import { indexDigest, indexInput, settledOf, unindexed } from './work-input.ts'
import { SharedDecoding } from './shared-decode.ts'
import { PROTOCOL } from './worker/schema.ts'

export const WORK_CACHE_SESSIONS = 256
export const WORK_CACHE_BYTES = 64 * 1024 * 1024
export const WORK_LANDING_WAIT_MS = 100

export const WORK_HANDLER = 'session.work'
export const WORK_VERSION_HANDLER = 'session.work-version'
const WORK_INDEX_HANDLER = 'session.work-index'
const WORK_READS_HANDLER = 'session.work-reads'
const WORK_INDEX_READS = 64
const INDEX_UNFINISHED = 'the index of the session rows is still being read'
const HISTORY_HANDLER = 'session.history'
const CALLS_LEFT_HANDLER = 'session.calls-left'

export type WorkCacheBounds = Readonly<{
  sessions?: number
  bytes?: number
  landingWaitMs?: number
}>

export type WorkVersion = Readonly<{ tail: string; published: string }>

const UNTRUSTED = 0

type Entry = Readonly<{
  version: WorkVersion
  bytes: number
  snapshot: WorkSnapshot
  stamp: number
}>

type Writer = {
  onTheWay: number
  doubted: boolean
  epoch: number
  readonly landings: Map<string, Set<Promise<void>>>
}

export type WorkCache = Readonly<{
  get(key: string): Entry | undefined
  set(key: string, entry: Entry): boolean
  delete(key: string): void
  readonly flights: Map<string, Promise<WorkRead>>
  readonly folds: Map<string, Promise<void>>
  readonly writers: Map<string, Writer>
  readonly landingWaitMs: number
  readonly counts: WorkFoldCounts
  readonly decoding: SharedDecoding
  readonly size: number
  readonly bytes: number
}>

export function workKey(domain: string, tenant: string, session: string): string {
  return JSON.stringify([domain, tenant, session])
}

function flightKey(key: string, version: Readonly<{ tail: string; published: string }>): string {
  return `${key}|${version.tail}|${version.published}`
}

const count = (text: string): bigint => BigInt(text)

function compare(left: WorkVersion, right: WorkVersion): number {
  const tail = count(left.tail) - count(right.tail)
  if (tail !== 0n) return tail < 0n ? -1 : 1
  const published = count(left.published) - count(right.published)
  return published === 0n ? 0 : published < 0n ? -1 : 1
}

function sameVersion(left: WorkVersion, right: WorkVersion): boolean {
  return left.tail === right.tail && left.published === right.published
}

function movedBack(now: WorkVersion, before: WorkVersion): boolean {
  return count(now.tail) < count(before.tail) || count(now.published) < count(before.published)
}

function bound(value: number | undefined, fallback: number, name: string): number {
  const given = value ?? fallback
  if (!Number.isSafeInteger(given) || given < 0)
    throw new RangeError(`workCache.${name} must be a whole number >= 0, got ${String(given)}`)
  return given
}

export function createWorkCache(bounds: WorkCacheBounds = {}): WorkCache {
  const sessions = bound(bounds.sessions, WORK_CACHE_SESSIONS, 'sessions')
  const budget = bound(bounds.bytes, WORK_CACHE_BYTES, 'bytes')
  const landingWaitMs = bound(bounds.landingWaitMs, WORK_LANDING_WAIT_MS, 'landingWaitMs')
  const entries = new Map<string, Entry>()
  let used = 0
  const drop = (key: string): void => {
    const entry = entries.get(key)
    if (entry === undefined) return
    entries.delete(key)
    used -= entry.bytes
  }
  return {
    get(key) {
      const entry = entries.get(key)
      if (entry === undefined) return undefined
      entries.delete(key)
      entries.set(key, entry)
      return entry
    },
    set(key, entry) {
      const held = entries.get(key)
      if (held !== undefined && compare(entry.version, held.version) < 0) return false
      drop(key)
      if (sessions === 0 || entry.bytes > budget) return false
      entries.set(key, entry)
      used += entry.bytes
      for (const oldest of entries.keys()) {
        if (entries.size <= sessions && used <= budget) break
        drop(oldest)
      }
      return true
    },
    delete: drop,
    flights: new Map(),
    folds: new Map(),
    writers: new Map(),
    landingWaitMs,
    decoding: new SharedDecoding(),
    counts: { folded: 0, indexed: 0, skipped: 0, quarantined: 0, stale: 0, republished: 0 },
    get size() {
      return entries.size
    },
    get bytes() {
      return used
    },
  }
}

function writerOf(cache: WorkCache, reach: Pick<WorkReach, 'domain' | 'tenant'>): Writer {
  const key = JSON.stringify([reach.domain.transactionDomain, reach.tenant])
  let writer = cache.writers.get(key)
  if (writer === undefined) {
    writer = { onTheWay: 0, doubted: false, epoch: 1, landings: new Map() }
    cache.writers.set(key, writer)
  }
  return writer
}

const settledWriter = (writer: Writer): boolean => writer.onTheWay === 0 && !writer.doubted

type Stamp = () => number

const stampSince =
  (writer: Writer, begun: number): Stamp =>
  () =>
    settledWriter(writer) && writer.epoch === begun ? begun : UNTRUSTED

function trust(cache: WorkCache, key: string, held: Entry, stamp: number): void {
  if (stamp !== UNTRUSTED && cache.get(key) === held) cache.set(key, { ...held, stamp })
}

export type WorkHeard = 'applied' | 'not-applied' | 'unknown'

export type WorkFlight = Readonly<{ told(heard: WorkHeard): number; landed(): void }>

export function sendWork(reach: WorkReach): WorkFlight {
  const cache = workCacheOf(reach.storage, reach.bounds)
  const writer = writerOf(cache, reach)
  const key = workKey(reach.domain.transactionDomain, reach.tenant, reach.session)
  const landing = Promise.withResolvers<void>()
  const landings = writer.landings.get(key) ?? new Set()
  writer.landings.set(key, landings.add(landing.promise))
  writer.onTheWay += 1
  return {
    told(heard) {
      writer.onTheWay -= 1
      if (heard === 'unknown') writer.doubted = true
      if (heard !== 'applied') return UNTRUSTED
      const trusted = !writer.doubted && cache.get(key)?.stamp === writer.epoch
      writer.epoch += 1
      return trusted ? writer.epoch : UNTRUSTED
    },
    landed() {
      landings.delete(landing.promise)
      if (landings.size === 0) writer.landings.delete(key)
      landing.resolve()
    },
  }
}

const trusted = (cache: WorkCache, key: string, writer: Writer): Entry | undefined => {
  const held = cache.get(key)
  return held !== undefined && held.stamp === writer.epoch && !writer.doubted ? held : undefined
}

const answerable = (cache: WorkCache, key: string, writer: Writer): Entry | undefined =>
  writer.onTheWay === 0 ? trusted(cache, key, writer) : undefined

const within = (landings: ReadonlySet<Promise<void>>, ms: number): Promise<void> =>
  new Promise(resolve => {
    const timer = setTimeout(resolve, ms)
    void Promise.all(landings).then(() => {
      clearTimeout(timer)
      resolve()
    })
  })

async function viewed(cache: WorkCache, key: string, writer: Writer): Promise<Entry | undefined> {
  const held = answerable(cache, key, writer)
  if (held !== undefined || writer.doubted) return held
  const landings = writer.landings.get(key)
  if (landings === undefined || cache.landingWaitMs === 0) return undefined
  await within(landings, cache.landingWaitMs)
  return answerable(cache, key, writer)
}

const caches = new WeakMap<object, WorkCache>()

export function workCacheOf(storage: SqlStorage, bounds?: WorkCacheBounds): WorkCache {
  const store = storage.database
  let cache = caches.get(store)
  if (cache === undefined) {
    cache = createWorkCache(bounds)
    caches.set(store, cache)
  }
  return cache
}

export type WorkRead =
  | Readonly<{ kind: 'state'; snapshot: WorkSnapshot }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'behind' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export type WorkReach = Readonly<{
  storage: SqlStorage
  domain: DomainRef
  tenant: string
  session: string
  opensAtRest?: boolean
  bounds?: WorkCacheBounds
}>

type Record = Readonly<{ [key: string]: JsonValue }>

async function readOne(
  reach: WorkReach,
  handler: string,
  input: Readonly<{ [key: string]: JsonValue }> = {},
): Promise<Readonly<{ output: Record }> | Readonly<{ unavailable: string }>> {
  try {
    const result = await reach.storage.read(
      {
        domain: reach.domain,
        handler,
        protocol: PROTOCOL,
        requestKey: randomUUID(),
        input: { ...input, tenant: reach.tenant, session: reach.session },
      },
      { opensAtRest: reach.opensAtRest === true },
    )
    if (result.kind !== 'read')
      return {
        unavailable: `read ${handler}: ${result.kind === 'cancelled' ? 'cancelled' : result.reason}`,
      }
    const output = result.output
    if (typeof output !== 'object' || output === null || Array.isArray(output))
      return { unavailable: `read ${handler}: not a record` }
    const record = output as Record
    return record['kind'] === 'malformed'
      ? { unavailable: `read ${handler}: ${String(record['diagnostic'])}` }
      : { output: record }
  } catch (error) {
    return {
      unavailable: `read ${handler} threw: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
}

export async function sessionStands(reach: WorkReach): Promise<boolean> {
  const read = await readOne(reach, WORK_VERSION_HANDLER)
  return 'output' in read && read.output['kind'] === 'version'
}

const textOf = (value: JsonValue | undefined): string | null =>
  typeof value === 'string' ? value : null

function frozen<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value
  Object.freeze(value)
  for (const member of Object.values(value)) frozen(member)
  return value
}

/** Only the process that keeps the session's unit may trust its cache without the version: there its own
 *  commits move the stamp, while a session kept elsewhere changes with no stamp here moving. */
function keptHere(reach: WorkReach): boolean {
  const holding = (reach.storage as { holding?: HeldEpoch }).holding
  return holding === undefined || holding(reach.domain) !== undefined
}

export async function readCachedWork(reach: WorkReach): Promise<WorkRead> {
  const cache = workCacheOf(reach.storage, reach.bounds)
  const key = workKey(reach.domain.transactionDomain, reach.tenant, reach.session)
  const writer = writerOf(cache, reach)
  const answered = keptHere(reach) ? await viewed(cache, key, writer) : undefined
  return answered === undefined
    ? askedOfStore(reach, cache, key, writer)
    : { kind: 'state', snapshot: answered.snapshot }
}

async function askedOfStore(
  reach: WorkReach,
  cache: WorkCache,
  key: string,
  writer: Writer,
): Promise<WorkRead> {
  // Taken before the version read, so its version is no newer than the one read: a lower version then means the store went back, never a commit in between.
  const held = cache.get(key)
  const stamp = stampSince(writer, writer.epoch)
  const version = await readVersionOf(reach)
  if (version === 'absent') {
    cache.delete(key)
    return { kind: 'absent' }
  }
  if (version !== null && held !== undefined) {
    if (sameVersion(version, held.version)) {
      trust(cache, key, held, stamp())
      return { kind: 'state', snapshot: held.snapshot }
    }
    if (movedBack(version, held.version)) {
      cache.delete(key)
      return {
        kind: 'unavailable',
        diagnostic: `the session log moved backwards from tail ${held.version.tail} published ${held.version.published} to tail ${version.tail} published ${version.published}`,
      }
    }
  }
  if (version === null) return readWhole(reach, cache, key, stamp)
  const flight = flightKey(key, version)
  const folded = await afterFold(cache, key, flight, version)
  if (folded !== undefined) return { kind: 'state', snapshot: folded }
  const running = cache.flights.get(flight)
  if (running !== undefined) return running
  const started = readWhole(reach, cache, key, stamp).finally(() => cache.flights.delete(flight))
  cache.flights.set(flight, started)
  return started
}

async function readVersionOf(reach: WorkReach): Promise<WorkVersion | 'absent' | null> {
  const read = await readOne(reach, WORK_VERSION_HANDLER)
  if (!('output' in read)) return null
  const current = read.output
  if (current['kind'] === 'absent') return 'absent'
  const tail = textOf(current['tail'])
  const published = textOf(current['published'])
  return current['kind'] === 'version' && tail !== null && published !== null
    ? { tail, published }
    : null
}

async function afterFold(
  cache: WorkCache,
  key: string,
  flight: string,
  version: WorkVersion,
): Promise<WorkSnapshot | undefined> {
  const folding = cache.folds.get(flight)
  if (folding === undefined) return undefined
  await folding.catch(() => undefined)
  const done = cache.get(key)
  return done !== undefined && sameVersion(done.version, version) ? done.snapshot : undefined
}

async function readWhole(
  reach: WorkReach,
  cache: WorkCache,
  key: string,
  stamp: Stamp,
): Promise<WorkRead> {
  const wholeRead = await readOne(reach, WORK_HANDLER)
  if (!('output' in wholeRead)) {
    cache.delete(key)
    return { kind: 'unavailable', diagnostic: wholeRead.unavailable }
  }
  const whole = wholeRead.output
  if (whole['kind'] !== 'state') {
    cache.delete(key)
    if (whole['kind'] === 'absent') return { kind: 'absent' }
    if (whole['kind'] === 'behind') return { kind: 'behind' }
    return { kind: 'unavailable', diagnostic: `read ${WORK_HANDLER}: an unknown answer` }
  }
  let snapshot: WorkSnapshot
  try {
    snapshot = cache.decoding.decode(whole['snapshot'] as JsonValue) as WorkSnapshot
  } catch (error) {
    cache.delete(key)
    return {
      kind: 'unavailable',
      diagnostic: `read ${WORK_HANDLER}: the snapshot does not decode: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
  return keptWhole(reach, cache, key, { whole, snapshot, stamp })
}

async function keptWhole(
  reach: WorkReach,
  cache: WorkCache,
  key: string,
  read: Readonly<{ whole: Record; snapshot: WorkSnapshot; stamp: Stamp }>,
): Promise<WorkRead> {
  const { whole, snapshot, stamp } = read
  const tail = textOf(whole['tail'])
  const published = textOf(whole['published'])
  const bytes = whole['bytes']
  if (tail === null || published === null || typeof bytes !== 'number') {
    cache.delete(key)
    return { kind: 'state', snapshot }
  }
  const version = { tail, published }
  const indexed =
    snapshot.historyIndex === undefined
      ? await withIndex(reach, version, snapshot)
      : { version, snapshot }
  if (indexed === null) {
    cache.delete(key)
    return { kind: 'unavailable', diagnostic: `read ${WORK_HANDLER}: ${INDEX_UNFINISHED}` }
  }
  const complete = frozen(indexed.snapshot)
  cache.set(key, { version: indexed.version, bytes, snapshot: complete, stamp: stamp() })
  return { kind: 'state', snapshot: complete }
}

export function readCachedSessionWork(
  storage: SqlStorage,
  domain: DomainRef,
  tenantText: string,
  session: string,
  options: Readonly<{ workCache?: WorkCacheBounds }> = {},
): Promise<WorkRead> {
  return readCachedWork({
    storage,
    domain,
    tenant: tenantText,
    session,
    ...(options.workCache === undefined ? {} : { bounds: options.workCache }),
  })
}

export type CarriedIndex = Readonly<{ value: JsonValue; attempts: string }>

// The index as the transaction that carried it left it: `input` names the snapshot it answers for.
export type CarriedAfter = Readonly<{
  tail: string
  published: string
  input: string
  index: JsonValue
  attempts: string
}>

export type WorkCarried = Readonly<{
  entries: readonly string[]
  calls: JsonValue
  basis?: CarriedIndex
  after?: CarriedAfter
}>

export type PublicationCarried = Readonly<{ events?: JsonValue; after?: CarriedAfter }>

export type WorkFold = Readonly<{
  tail: string
  published: string
  bytes: number
  first: string
  last: string
  indexed: boolean
  basis?: JsonValue
  carried?: WorkCarried
}>

export type WorkFoldCounts = {
  folded: number
  indexed: number
  skipped: number
  quarantined: number
  stale: number
  republished: number
}

export function workFoldCounts(storage: SqlStorage): WorkFoldCounts {
  const cache = caches.get(storage.database)
  return cache === undefined
    ? { folded: 0, indexed: 0, skipped: 0, quarantined: 0, stale: 0, republished: 0 }
    : { ...cache.counts }
}

const FOLD_PAGE_BYTES = 4 * 1024 * 1024

async function readSettled(
  reach: WorkReach,
  handler: string,
  input: Readonly<{ [key: string]: JsonValue }>,
  snapshot: WorkSnapshot,
): ReturnType<typeof readOne> {
  const { digest, list } = settledOf(snapshot)
  const whole = { digest, list: encodeValue(list) }
  const first = await readOne(reach, handler, {
    ...input,
    executions: list.length === 0 ? whole : { digest },
  })
  if (!('output' in first) || first.output['kind'] !== EXECUTIONS_NEEDED) return first
  return readOne(reach, handler, { ...input, executions: whole })
}

type Indexed = Readonly<{ version: WorkVersion; snapshot: WorkSnapshot }>

type Attempts = SessionHistoryIndex['attempts']

const attemptDigests = new WeakMap<Attempts, string>()

const digestHeld = (held: Attempts | undefined): string =>
  (held === undefined ? undefined : attemptDigests.get(held)) ?? ''

function attemptsOf(out: Record, read: Attempts, held: Attempts | undefined): Attempts | null {
  const digest = textOf(out['attempts'])
  if (digest === null) return null
  if (out['held'] === true)
    return held !== undefined && attemptDigests.get(held) === digest ? held : null
  if (digest !== '') attemptDigests.set(read, digest)
  return read
}

function carriedIndexed(
  after: CarriedAfter | undefined,
  version: WorkVersion,
  snapshot: WorkSnapshot,
  held: Attempts | undefined,
  named: WorkSnapshot = snapshot,
): Indexed | undefined {
  if (after === undefined || !sameVersion(after, version) || after.input !== indexDigest(named))
    return undefined
  const index = decodeValue(after.index) as SessionHistoryIndex
  const kept = after.attempts !== '' && digestHeld(held) === after.attempts
  const attempts = kept && held !== undefined ? held : index.attempts
  if (after.attempts !== '') attemptDigests.set(attempts, after.attempts)
  return { version, snapshot: { ...snapshot, historyIndex: { ...index, attempts } } }
}

async function withIndex(
  reach: WorkReach,
  version: WorkVersion,
  snapshot: WorkSnapshot,
  held?: Attempts,
): Promise<Indexed | null> {
  const input = {
    tail: version.tail,
    published: version.published,
    snapshot: indexInput(snapshot),
    held: digestHeld(held),
  }
  for (let reads = 0; reads < WORK_INDEX_READS; reads += 1) {
    const read = await readSettled(reach, WORK_INDEX_HANDLER, input, snapshot)
    if (!('output' in read)) return null
    const out = read.output
    const published = textOf(out['published'])
    if (published === null) return null
    if (out['kind'] === 'too-many') continue
    if (out['kind'] !== 'index') return null
    const index = decodeValue(out['index'] as JsonValue) as SessionHistoryIndex
    const attempts = attemptsOf(out, index.attempts, held)
    if (attempts === null) return null
    return {
      version: { tail: version.tail, published },
      snapshot: { ...snapshot, historyIndex: { ...index, attempts } },
    }
  }
  return null
}

async function batchEntries(reach: WorkReach, fold: WorkFold): Promise<HistoryEntry[] | null> {
  const first = BigInt(fold.first)
  const last = BigInt(fold.last)
  const entries: HistoryEntry[] = []
  let input: Readonly<{ [key: string]: JsonValue }> = {
    mode: 'begin',
    kinds: [],
    direction: 'forward',
    from: first > 1n ? String(first - 1n) : null,
    edge: null,
    upper: null,
    pageBytes: FOLD_PAGE_BYTES,
  }
  for (;;) {
    const read = await readOne(reach, HISTORY_HANDLER, input)
    if (!('output' in read) || read.output['kind'] !== 'page') return null
    let page: HistoryEntry[]
    try {
      page = readEntryTexts(read.output['entries'])
    } catch (error) {
      if (!(error instanceof StoredEntryMalformed)) throw error
      return null
    }
    for (const entry of page) {
      if (BigInt(entry.id) > last) break
      entries.push(entry)
    }
    const next = read.output['next'] as Readonly<{ edge: string; upper: string }> | null
    if (entries.length > Number(last - first) || next === null) break
    input = { ...input, mode: 'next', edge: next.edge, upper: next.upper }
  }
  return wholeBatch(entries, fold) ? entries : null
}

function wholeBatch(entries: readonly HistoryEntry[], fold: WorkFold): boolean {
  const first = BigInt(fold.first)
  return (
    entries.length === Number(BigInt(fold.last) - first) + 1 &&
    entries.every(
      (entry, at) => entry.id === String(first + BigInt(at)) && entry.revision === fold.tail,
    )
  )
}

function carriedBasis(
  carried: CarriedIndex,
): Readonly<{ index: SessionHistoryIndex; reads: SessionHistoryReads }> {
  const basis = decodeValue(carried.value) as Readonly<{
    index: SessionHistoryIndex
    reads: SessionHistoryReads
  }>
  const attempts = basis.index.attempts
  if (carried.attempts !== '') attemptDigests.set(attempts, carried.attempts)
  return { index: basis.index, reads: { ...basis.reads, attempts } }
}

async function decisionBasis(
  reach: WorkReach,
  held: WorkSnapshot,
  fold: WorkFold,
): Promise<Readonly<{ index: SessionHistoryIndex; reads: SessionHistoryReads }> | null> {
  const decided = fold.basis as { readonly [member in keyof HistoryBasis]: JsonValue }
  const mine = held.historyIndex?.attempts
  const input = {
    revision: held.revision,
    published: fold.published,
    upto: String(BigInt(fold.first) - 1n),
    inputs: decided.scope,
    focus: decided.focus,
    snapshot: indexInput(held),
    held: digestHeld(mine),
  }
  const read = await readSettled(reach, WORK_READS_HANDLER, input, held)
  if (!('output' in read) || read.output['kind'] !== 'basis') return null
  const basis = decodeValue(read.output['basis'] as JsonValue) as Readonly<{
    index: SessionHistoryIndex
    reads: SessionHistoryReads
  }>
  const attempts = attemptsOf(read.output, basis.index.attempts, mine)
  return attempts === null
    ? null
    : { index: { ...basis.index, attempts }, reads: { ...basis.reads, attempts } }
}

// The calls the batch names that the held snapshot does not hold, as the store had them before the batch.
async function callsLeftFor(
  reach: WorkReach,
  held: WorkSnapshot,
  fold: WorkFold,
  entries: readonly HistoryEntry[],
): Promise<SettledCallLookup | null> {
  const keys = batchCallKeys(held, { revision: fold.tail, entries } as never)
  // A batch that does not decode names nothing here: the reduction says what is wrong with it.
  if (keys === null || keys.consumptions.length + keys.producers.length === 0) return () => []
  const read = await readOne(reach, CALLS_LEFT_HANDLER, {
    keys: encodeValue(keys),
    through: String(BigInt(fold.tail) - 1n),
  })
  if (!('output' in read) || read.output['kind'] !== 'calls') return null
  const calls = decodeValue(read.output['calls'] as JsonValue) as readonly SessionCall[]
  return () => calls
}

async function folded(
  reach: WorkReach,
  counts: WorkFoldCounts,
  held: WorkSnapshot,
  fold: WorkFold,
): Promise<Indexed | null> {
  const { carried } = fold
  const entries =
    carried === undefined ? await batchEntries(reach, fold) : readEntryTexts(carried.entries)
  if (entries === null) {
    counts.stale += 1
    return null
  }
  let previous = unindexed(held)
  let reads: SessionHistoryReads | undefined
  let attempts = held.historyIndex?.attempts
  if (fold.indexed) {
    const basis =
      carried?.basis === undefined
        ? await decisionBasis(reach, held, fold)
        : carriedBasis(carried.basis)
    if (basis === null) {
      counts.stale += 1
      return null
    }
    previous = { ...previous, historyIndex: basis.index }
    reads = basis.reads
    attempts = basis.index.attempts
  }
  const left =
    carried === undefined
      ? await callsLeftFor(reach, held, fold, entries)
      : (): readonly SessionCall[] => decodeValue(carried.calls) as readonly SessionCall[]
  if (left === null) {
    counts.stale += 1
    return null
  }
  const reduced = reduce(previous, { revision: fold.tail, entries } as never, reads, left)
  if (reduced.kind === 'quarantined') {
    counts.quarantined += 1
    return null
  }
  const version = { tail: fold.tail, published: fold.published }
  const after = unindexed(reduced.snapshot)
  const indexed =
    carriedIndexed(carried?.after, version, after, attempts) ??
    (await withIndex(reach, version, after, attempts))
  if (indexed === null) counts.stale += 1
  return indexed
}

export type FoldPublished = 'same' | 'next'

function settled(counts: WorkFoldCounts): void {
  counts.stale += 1
}

type Registration = Readonly<{ indexed: Indexed; bytes: number; asked: string; stamp: number }>

async function runFlight(
  cache: WorkCache,
  key: string,
  flight: string,
  counter: 'folded' | 'indexed',
  produce: () => Promise<Registration | null>,
): Promise<void> {
  const { counts } = cache
  const running = produce()
    .then(made => {
      if (made === null) return
      const kept = cache.set(key, {
        version: made.indexed.version,
        bytes: made.bytes,
        snapshot: frozen(made.indexed.snapshot),
        stamp: made.stamp,
      })
      if (!kept) return
      counts[counter] += 1
      if (made.indexed.version.published !== made.asked) counts.republished += 1
    })
    .catch(() => settled(counts))
  cache.folds.set(flight, running)
  try {
    await running
  } finally {
    cache.folds.delete(flight)
  }
}

const follows = (before: WorkVersion, fold: WorkFold, published: FoldPublished): boolean =>
  count(before.tail) + 1n === count(fold.tail) &&
  count(before.published) + (published === 'next' ? 1n : 0n) === count(fold.published)

export async function foldCommitted(
  reach: WorkReach,
  fold: WorkFold,
  published: FoldPublished = 'same',
  stamp: number = UNTRUSTED,
): Promise<void> {
  let cache: WorkCache | undefined
  try {
    cache = workCacheOf(reach.storage, reach.bounds)
    const { counts } = cache
    const key = workKey(reach.domain.transactionDomain, reach.tenant, reach.session)
    const held = cache.get(key)
    const flight = flightKey(key, fold)
    if (
      held === undefined ||
      !follows(held.version, fold, published) ||
      (fold.indexed && fold.basis === undefined) ||
      cache.flights.has(flight) ||
      cache.folds.has(flight)
    ) {
      counts.skipped += 1
      return
    }
    await runFlight(cache, key, flight, 'folded', async () => {
      const indexed = await folded(reach, counts, held.snapshot, fold)
      return indexed === null ? null : { indexed, bytes: fold.bytes, asked: fold.published, stamp }
    })
  } catch {
    if (cache !== undefined) cache.counts.stale += 1
  }
}

export async function refreshWorkIndex(
  reach: WorkReach,
  published: string,
  stamp: number = UNTRUSTED,
  carried?: CarriedAfter,
): Promise<void> {
  let cache: WorkCache | undefined
  try {
    cache = workCacheOf(reach.storage, reach.bounds)
    const { counts } = cache
    const key = workKey(reach.domain.transactionDomain, reach.tenant, reach.session)
    const held = cache.get(key)
    if (held === undefined) {
      counts.skipped += 1
      return
    }
    if (count(published) <= count(held.version.published)) {
      trust(cache, key, held, stamp)
      counts.skipped += 1
      return
    }
    const version = { tail: held.version.tail, published }
    const flight = flightKey(key, version)
    if (cache.flights.has(flight) || cache.folds.has(flight)) {
      counts.skipped += 1
      return
    }
    await runFlight(cache, key, flight, 'indexed', async () => {
      const mine = held.snapshot.historyIndex?.attempts
      const bare = unindexed(held.snapshot)
      const indexed =
        carriedIndexed(carried, version, bare, mine, held.snapshot) ??
        (await withIndex(reach, version, bare, mine))
      if (indexed !== null) return { indexed, bytes: held.bytes, asked: published, stamp }
      counts.stale += 1
      return null
    })
  } catch {
    if (cache !== undefined) cache.counts.stale += 1
  }
}
