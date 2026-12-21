import {
  INITIAL_REVISION,
  recordKey,
  type LedgerCommit,
  type LedgerCommitInput,
  type LedgerDomain,
  type LedgerDueRead,
  type LedgerRead,
  type LedgerRecord,
  type LedgerRecordRead,
  type LedgerWrite,
  type ToolLedgerStore,
} from '@omne-harness/tool'
import {
  DUE_KEPT,
  dueAfter,
  dueAnswer,
  dueIndexOf,
  LAST_INSTANT,
  nameOf,
  touchesDue,
  type DueIndex,
} from './due-index.ts'
import { READ_OUTPUT_BYTES } from './worker/schema.ts'
import { DefinitionMemory } from './definition-memory.ts'

const KEPT_DOMAINS = 512

type Complete = Extract<LedgerRead, { kind: 'complete' }>
type Revision = Complete['revision']

export type Snapshot = Readonly<{
  revision: Revision
  records: ReadonlyMap<string, LedgerRecord>
  whole: boolean
  bytes: number
}>

const OMIT = Symbol('omit')

function clonePrimitive(value: unknown): unknown {
  if (value === null) return null
  if (typeof value === 'number')
    return Number.isFinite(value) ? (Object.is(value, -0) ? 0 : value) : null
  if (typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'bigint') throw new TypeError('Do not know how to serialize a BigInt')
  return OMIT
}

function cloneArray(value: readonly unknown[]): unknown[] {
  const items: unknown[] = []
  for (let index = 0; index < value.length; index += 1) {
    const item = cloneJson(value[index])
    items.push(item === OMIT ? null : item)
  }
  return items
}

function cloneRecord(value: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const copy: Record<string, unknown> = {}
  for (const key of Object.keys(value)) {
    const item = cloneJson(value[key])
    if (item !== OMIT) copy[key] = item
  }
  return copy
}

function cloneJson(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return clonePrimitive(value)
  const toJSON = (value as { toJSON?: unknown }).toJSON
  if (typeof toJSON === 'function') return cloneJson((toJSON as () => unknown).call(value))
  return Array.isArray(value) ? cloneArray(value) : cloneRecord(value as Record<string, unknown>)
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value
  for (const member of Object.values(value)) deepFreeze(member)
  return Object.freeze(value)
}

const stored = (record: LedgerRecord): LedgerRecord => {
  const cloned = cloneJson(record)
  if (cloned === OMIT) throw new TypeError('a ledger record is not JSON')
  return deepFreeze(cloned as LedgerRecord)
}

const inKeyOrder = (records: Iterable<readonly [string, LedgerRecord]>) =>
  new Map([...records].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)))

/** One read's worth: a snapshot larger than this is not held, and the next read asks the store. */
const SNAPSHOT_BYTES = READ_OUTPUT_BYTES

const recordBytes = new WeakMap<LedgerRecord, number>()

function bytesOfRecord(record: LedgerRecord): number {
  const known = recordBytes.get(record)
  if (known !== undefined) return known
  const bytes = Buffer.byteLength(JSON.stringify(record), 'utf8')
  if (Object.isFrozen(record)) recordBytes.set(record, bytes)
  return bytes
}

const bytesOf = (records: Iterable<LedgerRecord>): number => {
  let total = 0
  for (const record of records) total += bytesOfRecord(record)
  return total
}

/** The snapshot of a whole read whose records are already the stored ones. */
export function snapshotOf(read: Complete): Snapshot {
  return {
    revision: read.revision,
    records: inKeyOrder(read.records.map(record => [recordKey(record), record])),
    whole: true,
    bytes: bytesOf(read.records),
  }
}

const fits = (held: Snapshot): boolean => held.bytes <= SNAPSHOT_BYTES

export function planRead(held: Snapshot | undefined, settled: boolean): Complete | null {
  if (held === undefined || !held.whole || !settled || !fits(held)) return null
  return { kind: 'complete', revision: held.revision, records: [...held.records.values()] }
}

export function planRecord(
  held: Snapshot | undefined,
  key: string,
  settled: boolean,
): Extract<LedgerRecordRead, { kind: 'complete' }> | null {
  if (held === undefined || !fits(held)) return null
  const record = held.records.get(key) ?? null
  if (record === null && !(held.whole && settled)) return null
  return { kind: 'complete', revision: held.revision, record }
}

export function judged(
  held: Snapshot | undefined,
  answer: Extract<LedgerRecordRead, { kind: 'complete' }>,
  key: string,
): Snapshot {
  const same = held !== undefined && held.revision === answer.revision
  const records = new Map(same ? held.records : [])
  let bytes = same ? held.bytes : 0
  if (answer.record !== null) {
    const before = records.get(key)
    if (before !== undefined) bytes -= bytesOfRecord(before)
    records.set(key, answer.record)
    bytes += bytesOfRecord(answer.record)
  }
  return {
    revision: answer.revision,
    records: inKeyOrder(records),
    whole: (same && held.whole) || answer.revision === INITIAL_REVISION,
    bytes,
  }
}

function applied(
  snapshot: Snapshot,
  writes: readonly LedgerWrite[],
): Readonly<{ records: ReadonlyMap<string, LedgerRecord>; bytes: number }> | null {
  const next = new Map(snapshot.records)
  let bytes = snapshot.bytes
  let added = false
  for (const write of writes) {
    if (write.kind === 'drop') return null
    if (write.kind === 'put') {
      const key = recordKey(write.record)
      const before = next.get(key)
      if (before !== undefined) bytes -= bytesOfRecord(before)
      const kept = stored(write.record)
      added ||= before === undefined
      next.set(key, kept)
      bytes += bytesOfRecord(kept)
    } else if (write.kind === 'delete') {
      const before = next.get(write.key)
      if (before === undefined) continue
      bytes -= bytesOfRecord(before)
      next.delete(write.key)
    }
  }
  return { records: added ? inKeyOrder(next) : next, bytes }
}

export function afterCommit(
  held: Snapshot | undefined,
  input: LedgerCommitInput,
  answer: LedgerCommit,
): Snapshot | null {
  switch (answer.kind) {
    case 'committed': {
      const base: Snapshot | null =
        held ??
        (input.expected === INITIAL_REVISION
          ? { revision: input.expected, records: new Map(), whole: true, bytes: 0 }
          : null)
      if (base === null || base.revision !== input.expected) return null
      const next = applied(base, input.writes)
      if (next === null || next.bytes > SNAPSHOT_BYTES) return null
      return {
        revision: input.revision,
        records: next.records,
        whole: base.whole,
        bytes: next.bytes,
      }
    }
    case 'conflict':
      return held === undefined || held.revision === input.expected ? null : held
    case 'unknown':
      return null
    case 'unavailable':
    case 'rejected':
      return held ?? null
    default: {
      const exhaustive: never = answer
      return exhaustive
    }
  }
}

export function refuted(held: Snapshot | undefined, revision: Revision): boolean {
  return held?.revision === revision
}

class Crossings {
  readonly #busy = new Map<string, number>()
  /** The order number of the last start or end of a commit, by domain. */
  readonly #moved = new Map<string, number>()
  #order = 0
  /** No domain that left `#moved` moved after this order number. */
  #floor = 0

  mark(): number {
    return this.#order
  }

  crossed(domain: string, mark: number): boolean {
    return this.#busy.has(domain) || (this.#moved.get(domain) ?? this.#floor) > mark
  }

  idle(domain: string): boolean {
    return !this.#busy.has(domain)
  }

  async during<T>(domain: string, commit: () => Promise<T>): Promise<T> {
    this.#move(domain)
    this.#busy.set(domain, (this.#busy.get(domain) ?? 0) + 1)
    try {
      return await commit()
    } finally {
      const left = (this.#busy.get(domain) ?? 1) - 1
      if (left === 0) this.#busy.delete(domain)
      else this.#busy.set(domain, left)
      this.#move(domain)
    }
  }

  #move(domain: string): void {
    this.#order += 1
    this.#moved.delete(domain)
    this.#moved.set(domain, this.#order)
    if (this.#moved.size <= KEPT_DOMAINS) return
    const [oldest, order] = this.#moved.entries().next().value as [string, number]
    this.#moved.delete(oldest)
    this.#floor = Math.max(this.#floor, order)
  }
}

export class LedgerKeeper {
  readonly crossings = new Crossings()
  readonly definitions = new DefinitionMemory()
  readonly #kept = new Map<string, Snapshot>()
  readonly #due = new Map<string, DueIndex>()
  /** Domains with a commit answered unknown: that write may still land at any later time. */
  readonly #doubted = new Set<string>()
  #doubtful = false

  get(domain: string): Snapshot | undefined {
    return this.#kept.get(domain)
  }

  doubt(domain: string): void {
    if (this.#doubtful) return
    if (this.#doubted.size < KEPT_DOMAINS) this.#doubted.add(domain)
    else {
      this.#doubtful = true
      this.#doubted.clear()
    }
  }

  /** No commit of the domain is in flight and none was answered unknown. */
  settled(domain: string): boolean {
    return this.crossings.idle(domain) && !this.#doubtful && !this.#doubted.has(domain)
  }

  set(domain: string, snapshot: Snapshot | null): void {
    bounded(this.#kept, domain, snapshot)
  }

  dueOf(tenant: string): DueIndex | undefined {
    return this.#due.get(tenant)
  }

  setDue(tenant: string, index: DueIndex | null): void {
    bounded(this.#due, tenant, index)
  }
}

function bounded<T>(kept: Map<string, T>, key: string, value: T | null): void {
  kept.delete(key)
  if (value === null) return
  kept.set(key, value)
  if (kept.size <= KEPT_DOMAINS) return
  const oldest = kept.keys().next().value
  if (oldest !== undefined) kept.delete(oldest)
}

type Raw = Pick<ToolLedgerStore, 'read' | 'readRecord' | 'commit' | 'due'>
type Tenant = LedgerDomain['tenant']

const tenantKey = (tenant: Tenant): readonly string[] => [
  tenant.organization.text,
  tenant.account.text,
]
const keyOf = (domain: LedgerDomain): string =>
  JSON.stringify([...tenantKey(domain.tenant), domain.kind, nameOf(domain)])
const dueKeyOf = (tenant: Tenant): string => JSON.stringify(['due', ...tenantKey(tenant)])

export function keeping(keeper: LedgerKeeper, raw: Raw): Raw {
  const whole = async (domain: LedgerDomain, key: string): Promise<LedgerRead> => {
    const mark = keeper.crossings.mark()
    const answer = await raw.read(domain)
    if (answer.kind !== 'complete') return answer
    const handed = { ...answer, records: answer.records.map(stored) }
    if (!keeper.crossings.crossed(key, mark)) keeper.set(key, snapshotOf(handed))
    return handed
  }

  const ask = async (
    domain: LedgerDomain,
    key: string,
    record: string,
  ): Promise<LedgerRecordRead> => {
    const mark = keeper.crossings.mark()
    const answer = await raw.readRecord(domain, record)
    if (answer.kind !== 'complete') return answer
    const handed = { ...answer, record: answer.record === null ? null : stored(answer.record) }
    if (!keeper.crossings.crossed(key, mark))
      keeper.set(key, judged(keeper.get(key), handed, record))
    return handed
  }

  const read = async (domain: LedgerDomain): Promise<LedgerRead> => {
    const key = keyOf(domain)
    return planRead(keeper.get(key), keeper.settled(key)) ?? whole(domain, key)
  }

  const readRecord = async (domain: LedgerDomain, record: string): Promise<LedgerRecordRead> => {
    const key = keyOf(domain)
    return planRecord(keeper.get(key), record, keeper.settled(key)) ?? ask(domain, key, record)
  }

  const due = async (
    tenant: Tenant,
    now: Parameters<Raw['due']>[1],
    limit: number,
  ): Promise<LedgerDueRead> => {
    const key = dueKeyOf(tenant)
    if (!Number.isSafeInteger(limit) || limit < 0 || !keeper.settled(key))
      return raw.due(tenant, now, limit)
    const held = keeper.dueOf(key)
    if (held !== undefined) return dueAnswer(held, now, limit)
    const mark = keeper.crossings.mark()
    const all = await raw.due(tenant, LAST_INSTANT, DUE_KEPT)
    if (all.kind !== 'complete') return all
    const index = dueIndexOf(all)
    if (index === null) return raw.due(tenant, now, limit)
    if (!keeper.crossings.crossed(key, mark)) keeper.setDue(key, index)
    return dueAnswer(index, now, limit)
  }

  const commit = async (input: LedgerCommitInput): Promise<LedgerCommit> => {
    const key = keyOf(input.domain)
    const dueKey = touchesDue(input) ? dueKeyOf(input.domain.tenant) : null
    const lost = (): void => {
      keeper.doubt(key)
      keeper.set(key, null)
      if (dueKey === null) return
      keeper.doubt(dueKey)
      keeper.setDue(dueKey, null)
    }
    const sent = async (): Promise<LedgerCommit> => {
      let answer: LedgerCommit
      try {
        answer = await raw.commit(input)
      } catch (error) {
        lost()
        throw error
      }
      if (answer.kind === 'unknown') lost()
      keeper.set(key, afterCommit(keeper.get(key), input, answer))
      const index = dueKey === null ? undefined : keeper.dueOf(dueKey)
      if (answer.kind === 'committed' && dueKey !== null && index !== undefined)
        keeper.setDue(dueKey, dueAfter(index, input))
      return answer
    }
    const answer = await keeper.crossings.during(key, () =>
      dueKey === null ? sent() : keeper.crossings.during(dueKey, sent),
    )
    if (answer.kind === 'conflict')
      for (const assertion of input.asserts ?? []) {
        const asserted = keyOf(assertion.domain)
        if (refuted(keeper.get(asserted), assertion.revision)) keeper.set(asserted, null)
      }
    return answer
  }

  return { read, readRecord, commit, due }
}
