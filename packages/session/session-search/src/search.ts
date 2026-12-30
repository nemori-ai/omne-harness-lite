import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { FrozenCover, SearchCursor } from './cursor.ts'
import type { FoundHit, SearchHit } from './hit.ts'
import type { Candidates, IndexState, Progress } from './index-port.ts'
import type { Writing } from './languages.ts'
import type { LoggedSession } from './log-port.ts'
import { closest } from './search-closest.ts'
import type { Remembered } from './search-memo.ts'
import { candidatesAsk, type Run, type SearchDeps, type SearchInput } from './search-run.ts'
import { headsNow, lagOf, scopeOf, type Scope } from './search-scope.ts'
import { scanTails, type TailEnd } from './search-tail.ts'
import { walkIndex, type WalkEnd } from './search-walk.ts'
import type { Sought } from './sought.ts'

// One page of a search. The index judges the entries it holds, and what it has not reached is
// scanned in the logs. What was not looked at is said.

export type Incomplete = Readonly<{
  reason: 'budget' | 'tail-budget' | 'rebuilding'
  behind: number
  progress: Progress | null
}>

export type SearchPage = Readonly<{
  hits: readonly SearchHit[]
  nowhere: readonly string[]
  /** Of a search for the closest: what sessions are titled in and nothing was asked for in, the most used first. */
  unasked: readonly Writing[]
  next: SearchCursor | null
  complete: boolean
  incomplete: Incomplete | null
  /** Sessions not searched: which workspaces they have attached was not written down. */
  unplaced: number
}>

export type SearchFailure = 'unavailable' | 'index-broken' | 'cursor-stale'

type Opened = Readonly<{
  state: IndexState
  index: Readonly<{ generation: number; first: Omit<Candidates, 'covered'> }> | null
  sessions: readonly LoggedSession[]
  behind: readonly FrozenCover[]
}>

type Indexed = Readonly<{
  index: NonNullable<Opened['index']>
  covered: Remembered['covered']
}>

const staleFor = (cursor: SearchCursor | null, generation: number | null, digest: string) =>
  cursor !== null && (cursor.generation !== generation || cursor.query !== digest)

async function firstCandidates(
  deps: SearchDeps,
  input: SearchInput,
  generation: number,
  known: Remembered | undefined,
): Promise<Outcome<Indexed, SearchFailure>> {
  const { cursor } = input
  const ask = candidatesAsk(input, generation, cursor?.before ?? null, known?.stamp ?? null)
  const found = await deps.index.candidates(ask)
  if ('failure' in found) {
    const gone = found.failure === 'generation-gone' && cursor !== null
    return fail(gone ? 'cursor-stale' : 'unavailable')
  }
  const covered = found.ok.covered ?? known?.covered
  if (covered === undefined) return fail('unavailable')
  return succeed({ index: { generation, first: found.ok }, covered })
}

type IndexSide = Readonly<{
  held: Remembered | undefined
  known: Remembered | undefined
  found: Indexed | null
}>

async function readIndex(
  deps: SearchDeps,
  input: SearchInput,
  state: Exclude<IndexState, { kind: 'broken' }>,
): Promise<Outcome<IndexSide, SearchFailure>> {
  const generation = state.kind === 'absent' ? null : state.generation
  if (staleFor(input.cursor, generation, input.digest)) return fail('cursor-stale')
  const held = deps.memo?.get(input.tenant)
  const known = held?.generation === generation ? held : undefined
  if (generation === null) return succeed({ held, known, found: null })
  const indexed = await firstCandidates(deps, input, generation, known)
  return 'failure' in indexed ? indexed : succeed({ held, known, found: indexed.ok })
}

// The index is read first and the log heads after: a sound cover is behind them.
async function open(deps: SearchDeps, input: SearchInput): Promise<Outcome<Opened, SearchFailure>> {
  const { tenant } = input
  const state = await deps.index.state(tenant)
  if (state.kind === 'broken') return fail('index-broken')
  const read = await readIndex(deps, input, state)
  if ('failure' in read) return read
  const { held, known, found } = read.ok
  const logs = await headsNow(deps, tenant, held)
  if (logs === null) return fail('unavailable')
  const { heads, sessions } = logs
  if (found === null) {
    const behind = lagOf(known, undefined, sessions)
    return behind === 'broken'
      ? fail('index-broken')
      : succeed({ state, index: null, sessions, behind })
  }
  const { index, covered } = found
  const behind = lagOf(known, covered, sessions)
  const { generation } = index
  const { stamp } = index.first
  deps.memo?.set(tenant, { generation, stamp, covered, heads, sessions, behind })
  return behind === 'broken' ? fail('index-broken') : succeed({ state, index, sessions, behind })
}

type Ends =
  | Readonly<{ tail: Extract<TailEnd, { kind: 'stopped' }> }>
  | Readonly<{
      tail: Readonly<{ kind: 'done' }>
      walk: Extract<WalkEnd, { kind: 'done' | 'stopped' }>
    }>

const THROUGH: Ends = { tail: { kind: 'done' }, walk: { kind: 'done' } }

type Page = Omit<SearchPage, 'unplaced' | 'hits' | 'nowhere' | 'unasked'> &
  Readonly<{ hits: readonly FoundHit[] }>

function pageOf(run: Run, opened: Opened, frozen: readonly FrozenCover[], ends: Ends): Page {
  const { digest, limits } = run.input
  const { state, index } = opened
  const progress = state.kind === 'rebuilding' ? state.progress : null
  const page = (next: SearchCursor | null, incomplete: Incomplete | null): Page => ({
    hits: run.hits,
    next,
    complete: incomplete === null,
    incomplete,
  })
  const { tail } = ends
  if (index === null) {
    if (tail.kind === 'done') return page(null, null)
    const total = opened.sessions.length
    const built = progress ?? { indexed: 0, total }
    return page(null, { reason: 'rebuilding', behind: tail.left, progress: built })
  }
  // A page that stops with a way on is through; one that spent its budget, or has no way on, is not.
  const onward = (
    rest: Pick<SearchCursor, 'tail' | 'before'>,
    spent: boolean,
    short: Pick<Incomplete, 'reason' | 'behind'>,
  ): Page => {
    const carried = frozen.length <= limits.maxFrozen
    const next = carried ? { query: digest, generation: index.generation, frozen, ...rest } : null
    return page(next, spent || next === null ? { ...short, progress } : null)
  }
  if (!('walk' in ends)) {
    const short = { reason: 'tail-budget', behind: ends.tail.left } as const
    return onward({ tail: ends.tail.resume, before: null }, ends.tail.spent, short)
  }
  const { walk } = ends
  if (walk.kind === 'done') return page(null, null)
  const short = { reason: 'budget', behind: 0 } as const
  return onward({ tail: null, before: walk.before }, walk.spent, short)
}

const runOf = (deps: SearchDeps, input: SearchInput, scope: Scope): Run => ({
  deps,
  input,
  hits: [],
  spent: { bytes: 0 },
  started: deps.now(),
  inScope: scope.inScope,
  only: scope.only,
})

function tailsOf(run: Run, frozen: readonly FrozenCover[]): TailEnd | Promise<TailEnd> {
  const { cursor } = run.input
  const from = cursor === null ? (frozen.length > 0 ? 'start' : null) : cursor.tail
  return from === null ? { kind: 'done' } : scanTails(run, frozen, from)
}

// The tails are through, and a page they had filled would have stopped in them: the walk goes on.
async function walkPart(
  run: Run,
  opened: Opened,
  frozen: readonly FrozenCover[],
): Promise<Outcome<Page, SearchFailure>> {
  const { index } = opened
  if (index === null) return succeed(pageOf(run, opened, frozen, THROUGH))
  const { cursor } = run.input
  const walk = await walkIndex(run, { ...index, frozen })
  if (walk.kind === 'unavailable') return fail('unavailable')
  if (walk.kind === 'stale') return fail(cursor === null ? 'unavailable' : 'cursor-stale')
  return succeed(pageOf(run, opened, frozen, { tail: { kind: 'done' }, walk }))
}

async function searched(run: Run, opened: Opened): Promise<Outcome<Page, SearchFailure>> {
  const behind = () => opened.behind.filter(([session]) => run.inScope(session))
  const frozen = run.input.cursor?.frozen ?? behind()
  const tail = await tailsOf(run, frozen)
  if (tail.kind === 'unavailable') return fail('unavailable')
  if (tail.kind === 'stale') return fail('cursor-stale')
  if (tail.kind === 'stopped') return succeed(pageOf(run, opened, frozen, { tail }))
  return walkPart(run, opened, frozen)
}

function named(
  hits: readonly FoundHit[],
  sessions: readonly LoggedSession[],
): readonly SearchHit[] {
  const wanted = new Set(hits.map(hit => hit.session))
  const known = new Map(
    sessions.flatMap(item => (wanted.has(item.session) ? [[item.session, item] as const] : [])),
  )
  return hits.map(({ session, segment, position, kind, part, at, snippet }) => {
    const { title = null, archived = false } = known.get(session) ?? {}
    return { session, title, archived, segment, position, kind, part, at, snippet }
  })
}

async function searchClosest(
  deps: SearchDeps,
  input: SearchInput,
  sought: readonly Sought[],
): Promise<Outcome<SearchPage, SearchFailure>> {
  const found = await closest(deps, input, sought)
  if ('failure' in found) return found
  const { hits, sessions, incomplete, nowhere, unasked, unplaced } = found.ok
  const complete = incomplete === null
  return succeed({
    hits: named(hits, sessions),
    next: null,
    complete,
    incomplete,
    nowhere,
    unasked,
    unplaced,
  })
}

export async function searchHistory(
  deps: SearchDeps,
  input: SearchInput,
): Promise<Outcome<SearchPage, SearchFailure>> {
  const { sought } = input.query
  if (sought !== null) return searchClosest(deps, input, sought)
  const opened = await open(deps, input)
  if ('failure' in opened) return opened
  const { sessions } = opened.ok
  const scope = scopeOf(input.query, sessions)
  const page = await searched(runOf(deps, input, scope), opened.ok)
  if ('failure' in page) return page
  const hits = named(page.ok.hits, sessions)
  return succeed({ ...page.ok, hits, nowhere: [], unasked: [], unplaced: scope.unplaced })
}
