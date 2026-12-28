import type { TenantId } from '@omne-harness/legal-identity'
import { fail, succeed } from '@omne-harness/operation-result'
import type {
  EntryId,
  HistoryEntry,
  SessionId,
  SessionRevision,
} from '@omne-harness/session-contract'
import {
  SEARCHABLE_KINDS,
  SEARCH_PARTS,
  documentOf,
  documentRow,
  isSearchableKind,
  type IndexDocument,
} from './extract.ts'
import { weightOf } from './closeness.ts'
import { followSession } from './follow.ts'
import type {
  CandidateRequest,
  Candidates,
  Closest,
  ClosestRequest,
  Cover,
  CoverStamp,
  HistoryIndex,
  IndexFailure,
  IndexState,
} from './index-port.ts'
import type { HistoryLogReader, LogPage, LogRange, LoggedSession } from './log-port.ts'
import { planAdmits } from './plan.ts'
import {
  createJudge,
  judgeWith,
  type CompiledQuery,
  type Judge,
  type SearchQuery,
  type Verdict,
} from './query.ts'
import { headsOf, sameStamp } from './search-memo.ts'
import { inWindow } from './search-run.ts'

// Testing only: doubles for the two ports of the history search, and the scan it is checked against.

export type TestBlock = Readonly<{
  text?: string
  toModel?: boolean
  kind?: string
  name?: string
  arguments?: unknown
}>
export type TestMessage = Readonly<{ kind: string; blocks: readonly TestBlock[] }>

export function tree(plain: unknown): HistoryEntry['payload'] {
  if (plain === null || plain === undefined) return { kind: 'null' }
  if (typeof plain === 'string') return { kind: 'string', value: plain }
  if (typeof plain === 'boolean') return { kind: 'boolean', value: plain }
  if (typeof plain === 'number') return { kind: 'number', lexeme: String(plain) }
  if (Array.isArray(plain)) return { kind: 'array', items: plain.map(tree) }
  const entries = Object.entries(plain as Record<string, unknown>)
  return { kind: 'object', entries: entries.map(([key, value]) => ({ key, value: tree(value) })) }
}

export function testEntry(message: TestMessage, id: string, revision: string): HistoryEntry {
  const body = {
    id: `msg_${id.padStart(22, '0')}`,
    role: message.kind.replace(/^message\./u, ''),
    blocks: message.blocks.map((block, at) => ({
      kind: block.kind ?? 'text',
      id: `b${String(at)}`,
      visibility: { toHuman: true, toModel: block.toModel ?? true },
      ...(block.text === undefined ? {} : { text: block.text }),
      ...(block.name === undefined ? {} : { name: block.name, arguments: tree(block.arguments) }),
    })),
  }
  return {
    id,
    revision,
    kind: message.kind,
    schema: { name: 'test', revision: '1' },
    payload: tree({ message: body }),
    origin: { owner: 'test', via: null, source: { owner: 'test', record: 'r', revision: '1' } },
  } as unknown as HistoryEntry
}

type Commit = Readonly<{ revision: bigint; at: number | null; entries: readonly HistoryEntry[] }>
type Logged = {
  commits: Commit[]
  archived: boolean
  title: string | null
  workspaces: readonly string[] | null
  entries: number
}

export type MemoryLog = Readonly<{
  reader: HistoryLogReader
  commit(session: SessionId, messages: readonly TestMessage[], at: number | null): SessionRevision
  archive(session: SessionId, archived: boolean): void
  title(session: SessionId, title: string | null): void
  attach(session: SessionId, workspaces: readonly string[] | null): void
  sessions(): readonly SessionId[]
  tail(session: SessionId): SessionRevision
  scan(query: CompiledQuery): readonly string[]
  faults: { sessions: boolean; entries: boolean; stamps: boolean }
  reads: { entries: number; sessions: number; stamps: number }
}>

const FRESH = { archived: false, title: null, workspaces: [], entries: 0 }
const sizeOf = (entry: HistoryEntry): number => JSON.stringify(entry.payload).length
const revisionOf = (value: bigint): SessionRevision => String(value) as SessionRevision

function scans(query: CompiledQuery, session: SessionId, log: Logged): boolean {
  const { scope, archived, workspace } = query
  if (scope.kind === 'sessions' && !scope.sessions.includes(session)) return false
  if (archived !== 'all' && log.archived !== (archived === 'archived')) return false
  return workspace === null || log.workspaces?.includes(workspace) === true
}

export function createMemoryLog(): MemoryLog {
  const logs = new Map<SessionId, Logged>()
  const faults = { sessions: false, entries: false, stamps: false }
  const reads = { entries: 0, sessions: 0, stamps: 0 }
  const listed = (): LoggedSession[] =>
    [...logs].map(([session, log]) => ({
      session,
      tail: revisionOf(BigInt(log.commits.length)),
      archived: log.archived,
      title: log.title,
      workspaces: log.workspaces,
    }))
  const unavailable = () => fail('unavailable' as const)
  const segmentAt = (session: SessionId, position: string): number =>
    (logs.get(session)?.commits ?? [])
      .flatMap(commit => commit.entries)
      .filter(({ id, kind }) => kind === 'session.opened' && BigInt(id) <= BigInt(position))
      .length + 1

  const documentIn = (session: SessionId, entry: HistoryEntry): IndexDocument | null =>
    documentOf(entry, () => segmentAt(session, entry.id))
  const judged = (judge: Judge, session: SessionId, entry: HistoryEntry): Verdict | null => {
    const document = documentIn(session, entry)
    return document && judge(document)
  }

  type Read = Readonly<{ entry: HistoryEntry; at: number | null }>
  const pageOf = (input: LogRange): LogPage<Read> | null => {
    reads.entries += 1
    const log = logs.get(input.session)
    if (faults.entries || log === undefined) return null
    const tail = revisionOf(BigInt(log.commits.length))
    const entries: Read[] = []
    let bytes = 0
    let taken = 0
    for (const commit of log.commits) {
      if (commit.revision <= BigInt(input.after)) continue
      const searchable = commit.entries.filter(entry => isSearchableKind(entry.kind))
      const size = searchable.reduce((sum, entry) => sum + sizeOf(entry), 0)
      // Whole commits only; the first one is given however large it is.
      if (taken > 0 && bytes + size > input.maxBytes)
        return { entries, through: revisionOf(commit.revision - 1n), exhausted: false, bytes }
      for (const entry of searchable) entries.push({ entry, at: commit.at })
      bytes += size
      taken += 1
    }
    return { entries, through: tail, exhausted: true, bytes }
  }

  const reader: HistoryLogReader = {
    async stamp() {
      reads.stamps += 1
      return faults.stamps ? unavailable() : succeed(headsOf(listed()))
    },
    async sessions() {
      reads.sessions += 1
      return faults.sessions ? unavailable() : succeed(listed())
    },
    async judge(input) {
      const judge = createJudge(input.spec)
      if (judge === null) return unavailable()
      const page = pageOf(input)
      if (page === null) return unavailable()
      const entries = page.entries.map(({ entry, at }) => ({
        position: entry.id,
        revision: entry.revision,
        at,
        match: judged(judge, input.session, entry),
      }))
      return succeed({ ...page, entries })
    },
    async extract(input) {
      const page = pageOf(input)
      if (page === null) return unavailable()
      const entries = page.entries.map(({ entry, at }) => ({
        position: entry.id,
        revision: entry.revision,
        at,
        document: documentIn(input.session, entry),
      }))
      return succeed({ ...page, entries })
    },
  }

  return {
    reader,
    faults,
    reads,
    commit(session, messages, at) {
      const log = logs.get(session) ?? { commits: [], ...FRESH }
      logs.set(session, log)
      const revision = BigInt(log.commits.length + 1)
      const entries = messages.map(message => {
        log.entries += 1
        return testEntry(message, String(log.entries), String(revision))
      })
      log.commits.push({ revision, at, entries })
      return revisionOf(revision)
    },
    archive(session, archived) {
      const log = logs.get(session)
      if (log !== undefined) log.archived = archived
    },
    title(session, title) {
      const log = logs.get(session)
      if (log !== undefined) log.title = title
    },
    attach(session, workspaces) {
      const log = logs.get(session)
      if (log === undefined) return
      log.workspaces = workspaces
      log.commits.push({ revision: BigInt(log.commits.length + 1), at: null, entries: [] })
    },
    sessions: () => [...logs.keys()],
    tail: session => revisionOf(BigInt(logs.get(session)?.commits.length ?? 0)),
    scan(query) {
      const judge = judgeWith(query)
      const keys: string[] = []
      for (const [session, log] of logs) {
        if (!scans(query, session, log)) continue
        let when = 0
        for (const commit of log.commits)
          for (const entry of commit.entries) {
            if (!isSearchableKind(entry.kind)) continue
            if (commit.at !== null) when = commit.at
            if (inWindow(query.window, when) && judged(judge, session, entry) !== null)
              keys.push(`${session}#${entry.id}`)
          }
      }
      return keys
    },
  }
}

type Row = Readonly<{
  doc: bigint
  session: SessionId
  position: EntryId
  revision: SessionRevision
  document: IndexDocument
  text: string
}>
type Generation = { covered: Map<SessionId, Cover>; rows: Row[]; serial: bigint }

export type MemoryIndex = HistoryIndex &
  Readonly<{
    faults: {
      /** Runs while a candidate read is under way, after its snapshot was taken. */
      duringCandidates: (() => Promise<void>) | null
      /** A broken index: it reads the rows first and the covers afterwards. */
      coverAfterRows: boolean
      failing: IndexFailure | null
      broken: boolean
    }
    reads: { candidates: number; covers: number; listed: number; asked: CandidateRequest[] }
    ready(): number
    coverOf(generation: number, session: SessionId): Cover
  }>

const SERIALS = 1n << 20n
const NO_COVER: Cover = { through: '0' as SessionRevision, at: 0 }

export function createMemoryIndex(): MemoryIndex {
  const generations = new Map<number, Generation>()
  let current: number | null = null
  let building: Readonly<{ generation: number; total: number }> | null = null
  let issued = 0
  const faults: MemoryIndex['faults'] = {
    duringCandidates: null,
    coverAfterRows: false,
    failing: null,
    broken: false,
  }
  const reads: MemoryIndex['reads'] = { candidates: 0, covers: 0, listed: 0, asked: [] }
  const stampOf = (covered: ReadonlyMap<SessionId, Cover>): CoverStamp => {
    let total = 0n
    for (const cover of covered.values()) total += BigInt(cover.through)
    return { sessions: covered.size, total: total.toString() }
  }
  const coversFor = (generation: Generation, input: Pick<CandidateRequest, 'known'>) => {
    const stamp = stampOf(generation.covered)
    if (input.known !== null && sameStamp(input.known, stamp)) return { stamp, covered: null }
    reads.covers += 1
    return { stamp, covered: new Map(generation.covered) }
  }
  const fresh = (): number => {
    issued += 1
    generations.set(issued, { covered: new Map(), rows: [], serial: 0n })
    return issued
  }
  const rowsOf = (generation: Generation, input: CandidateRequest): Row[] => {
    const { from, to } = input.window
    const before = input.before === null ? null : BigInt(input.before)
    return generation.rows
      .filter(row => {
        const at = Number(row.doc / SERIALS)
        if (before !== null && row.doc >= before) return false
        if ((from !== null && at < from) || (to !== null && at > to)) return false
        if (input.sessions !== null && !input.sessions.includes(row.session)) return false
        return planAdmits(input.plan, row.text)
      })
      .sort((left, right) => (left.doc < right.doc ? 1 : -1))
      .slice(0, input.limit)
  }

  return {
    faults,
    reads,
    ready() {
      current = fresh()
      return current
    },
    coverOf: (generation, session) => generations.get(generation)?.covered.get(session) ?? NO_COVER,
    async state(): Promise<IndexState> {
      if (faults.broken) return { kind: 'broken', diagnostic: 'testing' }
      if (building !== null) {
        const indexed = generations.get(building.generation)?.covered.size ?? 0
        const progress = { indexed, total: building.total }
        return { kind: 'rebuilding', generation: current, building: building.generation, progress }
      }
      return current === null ? { kind: 'absent' } : { kind: 'ready', generation: current }
    },
    async candidates(input) {
      reads.candidates += 1
      reads.asked.push(input)
      const generation = generations.get(input.generation)
      if (faults.failing !== null) return fail(faults.failing)
      if (generation === undefined) return fail('generation-gone')
      const looked = () => lookedAt(rowsOf(generation, input), input)
      let found: Candidates
      if (faults.coverAfterRows) {
        const rows = looked()
        await faults.duringCandidates?.()
        found = { ...coversFor(generation, input), ...rows }
      } else {
        found = { ...coversFor(generation, input), ...looked() }
        await faults.duringCandidates?.()
      }
      return succeed(found)
    },
    async closest(input) {
      reads.candidates += 1
      const generation = generations.get(input.generation)
      if (faults.failing !== null) return fail(faults.failing)
      if (generation === undefined) return fail('generation-gone')
      const found = { ...coversFor(generation, input), ...closestRows(generation.rows, input) }
      await faults.duringCandidates?.()
      return succeed(found)
    },
    async covers(_tenant, number) {
      reads.listed += 1
      const generation = generations.get(number)
      if (faults.failing !== null) return fail(faults.failing)
      return generation === undefined
        ? fail('generation-gone')
        : succeed(new Map(generation.covered))
    },
    async append(input) {
      const generation = generations.get(input.generation)
      if (faults.failing !== null) return fail(faults.failing)
      if (generation === undefined) return fail('generation-gone')
      const cover = generation.covered.get(input.session) ?? NO_COVER
      for (const item of input.documents) {
        if (BigInt(item.revision) <= BigInt(cover.through)) continue
        generation.serial += 1n
        generation.rows.push({
          doc: BigInt(item.at) * SERIALS + generation.serial,
          session: input.session,
          position: item.position,
          revision: item.revision,
          document: item.document,
          text: documentRow(item.document),
        })
      }
      if (BigInt(input.through) > BigInt(cover.through))
        generation.covered.set(input.session, { through: input.through, at: input.at })
      return succeed(null)
    },
    async beginRebuild(_tenant, total) {
      if (faults.failing !== null) return fail('unavailable')
      building ??= { generation: fresh(), total }
      return succeed({ generation: building.generation })
    },
    async adopt(_tenant, generation) {
      if (building?.generation !== generation) return fail('generation-gone')
      if (current !== null) generations.delete(current)
      current = generation
      building = null
      faults.broken = false
      return succeed(null)
    },
    async compact() {},
  }
}

function lookedAt(
  rows: readonly Row[],
  { spec, limit }: CandidateRequest,
): Pick<Candidates, 'rows' | 'examined' | 'end'> {
  const judge = createJudge(spec)!
  return {
    rows: rows.flatMap(({ doc, session, position, revision, document }) => {
      const match = judge(document)
      return match === null ? [] : [{ doc: String(doc), session, position, revision, match }]
    }),
    examined: rows.length,
    end: rows.length < limit ? null : String(rows.at(-1)!.doc),
  }
}

function closestRows(
  all: readonly Row[],
  { sessions, narrowing, pieces, window, spec, limit }: ClosestRequest,
): Pick<Closest, 'pieces' | 'holding' | 'rows'> {
  const scoped = all.filter(
    row =>
      (sessions === null || sessions.includes(row.session)) &&
      planAdmits(narrowing, row.text),
  )
  const holding = pieces.map(({ plan }) => scoped.filter(row => planAdmits(plan, row.text)).length)
  const weighed = pieces.map(({ piece }, at) => ({
    piece,
    weight: weightOf(scoped.length, holding[at]!),
  }))
  const judge = createJudge({ ...spec, content: { kind: 'closest', pieces: weighed } })!
  const rows = scoped.flatMap(({ doc, session, position, revision, document }) => {
    const match = inWindow(window, Number(doc / SERIALS)) ? judge(document) : null
    return match === null ? [] : [{ doc: String(doc), session, position, revision, match }]
  })
  const near = rows.sort((a, b) => b.match.closeness!.score - a.match.closeness!.score)
  return { pieces: weighed, holding, rows: near.slice(0, limit) }
}

export async function indexThrough(
  deps: Readonly<{ index: HistoryIndex; log: HistoryLogReader }>,
  at: Readonly<{ tenant: TenantId; generation: number; session: SessionId }>,
  upTo: SessionRevision | null = null,
): Promise<void> {
  for (;;) {
    const covers = await deps.index.covers(at.tenant, at.generation)
    if ('failure' in covers) throw new Error(covers.failure)
    const cover = covers.ok.get(at.session) ?? NO_COVER
    if (upTo !== null && BigInt(cover.through) >= BigInt(upTo)) return
    // One byte asks for one commit at a time, so the index can be left at any revision.
    const step = await followSession(deps, { ...at, cover, maxBytes: upTo === null ? 1 << 20 : 1 })
    if ('failure' in step) throw new Error(step.failure)
    if (step.ok.exhausted) return
  }
}

/** A small deterministic generator: a failure prints its seed and reruns the same. */
export function random(seed: number) {
  let state = seed >>> 0
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const below = (n: number): number => Math.floor(next() * n)
  const pick = <T>(items: readonly T[]): T => items[below(items.length)]!
  return { next, below, pick }
}

export const ALPHABET = [
  ...'abAB',
  ...'sSſkKK',
  ...'受理预算中文',
  ...'σςΣ',
  ' ',
  '\n',
  '😀',
  '\u0001',
  '\u0002',
  '\u0003',
  ...'ＡｂＢ１',
  '\u3000',
  'u',
  'm',
  '1',
] as const

export function randomText(rng: ReturnType<typeof random>, max: number): string {
  let text = ''
  for (let n = rng.below(max + 1); n > 0; n -= 1) text += rng.pick(ALPHABET)
  return text
}

export type Rng = ReturnType<typeof random>

const RANDOM_KINDS = [...SEARCHABLE_KINDS, 'message.delivered', 'run.started'] as const
const RANDOM_PATTERNS = ['a+b', '[ab]{2}', '受.', 'k|s', '\\s', '^a', 'B$', '(a|b)(A|B)', '.']

function randomBlock(rng: Rng): TestBlock {
  const toModel = rng.below(3) > 0
  const kind = rng.pick(['text', 'text', 'thinking', 'tool_call'] as const)
  if (kind !== 'tool_call') return { kind, toModel, text: randomText(rng, 12) }
  const values = [randomText(rng, 8), { b: [randomText(rng, 6), 1, true, null] }] as const
  return { kind, toModel, name: rng.pick(['ab', 'Bk']), arguments: { a: rng.pick(values) } }
}

export function randomCommit(
  log: MemoryLog,
  rng: Rng,
  clock: { at: number },
  sessions: readonly SessionId[],
): void {
  const messages = Array.from({ length: 1 + rng.below(3) }, () => ({
    kind: rng.pick(RANDOM_KINDS) as string,
    blocks: Array.from({ length: rng.below(4) }, () => randomBlock(rng)),
  }))
  if (rng.below(8) === 0)
    log.attach(rng.pick(sessions), rng.pick([null, [], ['w-1'], ['w-1', 'w-2'], ['w-2']]))
  if (rng.below(6) === 0) messages.splice(rng.below(2), 0, { kind: 'session.opened', blocks: [] })
  clock.at += rng.below(3) * 50
  log.commit(rng.pick(sessions), messages, rng.below(4) === 0 ? null : clock.at)
}

export function randomQuery(rng: Rng, top: number, sessions: readonly SessionId[]): SearchQuery {
  const word = () => {
    let text = ''
    for (let n = 1 + rng.below(4); n > 0; n -= 1) text += rng.pick(ALPHABET)
    return text
  }
  const caseSensitive = rng.below(2) === 0
  const content: SearchQuery['content'] =
    rng.below(3) === 0
      ? { kind: 'regex', pattern: rng.pick(RANDOM_PATTERNS), caseSensitive }
      : { kind: 'literals', all: rng.below(4) === 0 ? [word(), word()] : [word()], caseSensitive }
  const from = rng.below(4) === 0 ? rng.below(top + 1) : null
  const scope = (): SearchQuery['scope'] => {
    const asked = rng.below(6)
    if (asked > 1) return { kind: 'tenant' }
    if (asked === 1)
      return { kind: 'sessions', sessions: sessions.filter(() => rng.below(2) === 0) }
    return { kind: 'sessions', sessions: [rng.pick(sessions)], segment: 1 + rng.below(3) }
  }
  return {
    content,
    kinds: SEARCHABLE_KINDS.filter(() => rng.below(3) === 0),
    parts: SEARCH_PARTS.filter(() => rng.below(3) === 0),
    from,
    to: rng.below(4) === 0 ? (from ?? 0) + rng.below(top + 1) : null,
    modelReadable: rng.below(3) === 0 ? 'only' : 'any',
    archived: rng.pick(['all', 'all', 'archived', 'unarchived'] as const),
    workspace: rng.pick([null, null, 'w-1', 'w-2']),
    scope: scope(),
  }
}
