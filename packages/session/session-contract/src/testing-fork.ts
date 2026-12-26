import {
  forkPointBefore,
  ownPositionAfter,
  type ForkFacts,
  type ForkPoint,
  type SessionFork,
} from './fork.ts'
import { FORK_SETTLED_WINDOW, forkPointAtEnd, forkRowOf, settledAt } from './fork-settled.ts'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { TenantId } from '@omne-harness/legal-identity'
import type {
  ForkPointRead,
  HistoryEntry,
  HistoryPage,
  ModelViewRow,
  SessionFailure,
} from './faces.ts'
import type { EntryId, SessionId, SessionRevision } from './identity.ts'
import type { EncodedEntry, DecideReads } from './judgments.ts'
import {
  compactionContextForView,
  materializeModelView,
  type MaterializedModelView,
} from './model-view.ts'
import type { SessionCommand } from './ports.ts'
import { encodeCursor, type Cursor } from './testing-history-cursor.ts'
import { TESTING_OWNER } from './testing-values.ts'
import { decodeEntry, SESSION_INTERPRETER } from './entries.ts'
import type { WorkSnapshot } from './values.ts'

// The fork of the memory transaction double: a forked store holds the rows of its prefix as its
// first epoch and the entries of the source chain behind them, which no reduction ever reads.

/** `prefix` names the entries of the rows it started from, in their order; `owners` the session of each. */
export type MemoryFork = Readonly<{
  fork: SessionFork
  inherited: readonly HistoryEntry[]
  prefix: readonly string[]
  owners: ReadonlyMap<string, SessionId>
}>

type Held = Readonly<{
  snapshot: WorkSnapshot
  modelView: MaterializedModelView
  entries: readonly HistoryEntry[]
  fork?: MemoryFork
}>

export function chainOf(store: Pick<Held, 'entries' | 'fork'>): readonly HistoryEntry[] {
  return store.fork === undefined ? store.entries : [...store.fork.inherited, ...store.entries]
}

function tailOf(store: Pick<Held, 'entries' | 'fork'>): bigint {
  return ownPositionAfter(store.entries.at(-1)?.id ?? null, store.fork?.fork.point ?? null) - 1n
}

export function entryIdAt(store: Pick<Held, 'entries' | 'fork'>, index: number): EntryId {
  return String(tailOf(store) + 1n + BigInt(index)) as EntryId
}

function rowsOfEpoch(source: Held, key: string, epoch: string): readonly ModelViewRow[] | null {
  if (!epoch.startsWith(`${key}/`)) return null
  const name = epoch.slice(key.length + 1)
  const view = source.modelView
  return name === view.epoch ? view.rows : (view.past?.get(name) ?? null)
}

/** The epochs of a store in the order they were current; the one it is at is the last. */
const epochsOf = ({
  modelView: { epoch, rows, past },
}: Held): (readonly [string, readonly ModelViewRow[]])[] => [...(past ?? []), [epoch, rows]]

/** The entry an epoch began at; a name no store gives began at none. */
function beganAt(epoch: string): bigint {
  const [, at] = /^epoch:(\d+)$/.exec(epoch) ?? []
  return BigInt(at ?? 0)
}

/** What the source begins with as its prefix reads it: the session the epoch is of, or the whole log before any other. */
function beginningOf(source: Held, key: string, point: ForkPoint): string | undefined {
  const at = beganAt(point.epoch.slice(key.length + 1))
  const opened = source.entries.findLast(
    entry => entry.kind === 'session.opened' && BigInt(entry.id) <= at,
  )
  return (opened ?? chainOf(source)[0])?.id
}

const prefixOf = (source: Held, key: string, point: ForkPoint): readonly ModelViewRow[] =>
  rowsOfEpoch(source, key, point.epoch)?.slice(0, Number(point.upper) || 0) ?? []

function memoryForkFacts(source: Held, key: string, point: ForkPoint): ForkFacts {
  const rows = rowsOfEpoch(source, key, point.epoch)
  const prefix = prefixOf(source, key, point)
  const floor = prefix.reduce((most, row) => {
    const at = BigInt(row.entry)
    return at > most ? at : most
  }, 0n)
  return {
    rows: rows === null ? null : String(rows.length),
    next: rows?.[prefix.length]?.message.role ?? null,
    settled: settledAt(
      prefix.slice(-FORK_SETTLED_WINDOW).map(row => forkRowOf(row.message)),
      String(prefix.length),
    ),
    current: point.epoch === `${key}/${source.modelView.epoch}`,
    running: source.snapshot.run.kind === 'active',
    floor: String(floor),
    tail: String(tailOf(source)),
  }
}

export type ForkStart = Readonly<{
  facts: ForkFacts
  modelView: MaterializedModelView
  fork: MemoryFork
}>
type KeyOf = (tenant: TenantId, session: SessionId) => Outcome<string, SessionFailure>

export function committedModelView(
  store: Held | undefined,
  start: ForkStart | undefined,
  entries: readonly HistoryEntry[],
) {
  const view = store?.modelView ?? start?.modelView ?? { epoch: 'epoch:0', rows: [] }
  return materializeModelView(view, entries, () => {
    const initial = view.past?.get('epoch:0') ?? view.rows
    const selected = new Set(store?.fork?.prefix ?? start?.fork.prefix ?? [])
    return {
      inherited: initial.filter(row => selected.has(row.entry)),
      entries: store?.entries ?? [],
    }
  })
}

/** What a create with a source starts its session from; nothing when there is no source to read. */
export function startOf(
  stores: ReadonlyMap<string, Held>,
  keyOf: KeyOf,
  command: SessionCommand,
  readable: boolean,
): ForkStart | undefined {
  const fork = command.kind === 'create' ? command.input.creation.fork : undefined
  if (fork === undefined || !readable) return undefined
  const key = keyOf(command.input.tenant, fork.source)
  const source = 'failure' in key ? undefined : stores.get(key.ok)
  if ('failure' in key || source === undefined) return undefined
  const rows = prefixOf(source, key.ok, fork.point)
  const named = new Set(rows.map(row => String(row.entry)))
  const first = beginningOf(source, key.ok, fork.point)
  const inherited = chainOf(source).filter(entry => entry.id === first || named.has(entry.id))
  const owners = new Map(
    inherited.map(entry => [entry.id, source.fork?.owners.get(entry.id) ?? fork.source]),
  )
  return {
    facts: memoryForkFacts(source, key.ok, fork.point),
    modelView: { epoch: 'epoch:0', rows },
    fork: { fork, inherited, prefix: rows.map(row => String(row.entry)), owners },
  }
}

export const reads = (start: ForkStart | undefined): Readonly<{ fork?: ForkFacts }> =>
  start === undefined ? {} : { fork: start.facts }

export const kept = (
  store: Pick<Held, 'fork'> | undefined,
  start?: ForkStart,
): Readonly<{ fork?: MemoryFork }> => {
  const fork = store?.fork ?? start?.fork
  return fork === undefined ? {} : { fork }
}

export function numbered(
  store: Pick<Held, 'entries' | 'fork'> | undefined,
  start: ForkStart | undefined,
  revision: SessionRevision,
  entries: readonly EncodedEntry[],
): HistoryEntry[] {
  const held = store ?? { entries: [], ...kept(undefined, start) }
  return entries.map((entry, index) => ({ ...entry, id: entryIdAt(held, index), revision }))
}

export const compactionOf = (store: Held, through: string) =>
  compactionContextForView(
    chainOf(store),
    store.snapshot,
    store.modelView.rows,
    null,
    through,
    store.fork?.inherited.length,
  )

export const chained = <S extends Held>(store: S) => ({
  ...store,
  entries: chainOf(store),
  inherited: store.fork?.inherited.length ?? 0,
})

export function pointRead(
  store: Outcome<Held, SessionFailure>,
  key: Outcome<string, SessionFailure>,
  asking: string | null,
): Outcome<ForkPointRead, SessionFailure> {
  if ('failure' in store) return fail(store.failure)
  if ('failure' in key) return fail(key.failure)
  const view = store.ok.modelView
  const epoch = `${key.ok}/${view.epoch}`
  const tail = String(tailOf(store.ok))
  const point =
    asking === null ? atEnd(epoch, view.rows, tail) : before(store.ok, epoch, asking, tail)
  return succeed(point === null ? { kind: 'none' } : { kind: 'point', point })
}

function lastOfEachSession(store: Held): ReturnType<typeof epochsOf> {
  const opened = store.entries.filter(entry => entry.kind === 'session.opened')
  const epochs = epochsOf(store).toReversed()
  const ends = [null, ...opened.map(entry => BigInt(entry.id)).toReversed()]
  return ends.flatMap(end => {
    const last = epochs.find(([epoch]) => end === null || beganAt(epoch) < end)
    return last === undefined ? [] : [last]
  })
}

function before(store: Held, epoch: string, asking: string, tail: string): ForkPoint | null {
  const from = BigInt(store.fork?.fork.point.position ?? '0')
  const asked = (rows: readonly ModelViewRow[]) =>
    rows.find(row => BigInt(row.entry) > from && row.message.id === asking)
  // A call of an earlier session asks from the last epoch of that session.
  const held = lastOfEachSession(store).find(([, rows]) => asked(rows) !== undefined)
  const own = held === undefined ? undefined : asked(held[1])
  const found = own === undefined ? undefined : { seq: own.seq, role: own.message.role }
  const of = held === undefined ? epoch : `${epoch.slice(0, epoch.lastIndexOf('/'))}/${held[0]}`
  return forkPointBefore(of, found, tail)
}

const atEnd = (epoch: string, rows: readonly ModelViewRow[], tail: string): ForkPoint | null =>
  forkPointAtEnd(
    epoch,
    {
      upper: String(rows.length),
      rows: rows.slice(-FORK_SETTLED_WINDOW).map(row => forkRowOf(row.message)),
    },
    tail,
  )

type HistoryAsk = Readonly<{ inherited?: true; from: unknown; direction: string }>

export function inheritedRefusal(input: HistoryAsk): SessionFailure | null {
  if (input.inherited !== true || (input.from === null && input.direction === 'forward'))
    return null
  return { kind: 'invalid', field: 'inherited', reason: 'only forward from the start' }
}

/** The next page of the prefix: the entries of one source session. Null: the read goes on in the own log. */
export function prefixPage(store: Held, cursor: Cursor, issued: Set<string>): HistoryPage | null {
  const { fork } = store
  if (fork === undefined) return null
  const kindOf = (entry: HistoryEntry): string => {
    const decoded = decodeEntry(entry)
    return 'ok' in decoded && 'message' in decoded.ok ? `message.${decoded.ok.message.role}` : ''
  }
  const wanted = fork.prefix
    .map(id => fork.inherited.find(entry => entry.id === id))
    .filter(entry => entry !== undefined)
    .filter(entry => cursor.kinds.length === 0 || cursor.kinds.includes(kindOf(entry)))
  const groups: { from: SessionId; entries: HistoryEntry[] }[] = []
  for (const entry of wanted) {
    const from = fork.owners.get(entry.id) ?? fork.fork.source
    const last = groups.at(-1)
    if (last?.from === from) last.entries.push(entry)
    else groups.push({ from, entries: [entry] })
  }
  const given = cursor.inherited ?? 0
  const group = groups[given]
  if (group === undefined) return null
  const token = encodeCursor({ ...cursor, inherited: given + 1 })
  issued.add(token)
  return {
    source: TESTING_OWNER,
    interpreter: SESSION_INTERPRETER,
    upper: store.snapshot.revision,
    entries: group.entries,
    from: group.from,
    scannedThrough: '0',
    next: token,
    exhausted: false,
    annotations: [],
  }
}

/** The same current view underlies compaction and an eligibility-driven withdrawal. */
export function contextReads(
  store: Held | undefined,
  key: string,
  command: SessionCommand,
): Pick<DecideReads, 'compaction' | 'compactionEpoch'> {
  if (store === undefined) return { compaction: null }
  const compactionEpoch = `${key}/${store.modelView.epoch}`
  if (
    command.kind !== 'commitDerived' ||
    (command.input.value.kind !== 'compaction' && command.input.value.kind !== 'model-projection')
  )
    return { compactionEpoch, compaction: null }
  const through =
    command.input.value.kind === 'compaction'
      ? command.input.value.message.covers.to
      : String(store.modelView.rows.at(-1)?.entry ?? '0')
  return { compactionEpoch, compaction: compactionOf(store, through) }
}
