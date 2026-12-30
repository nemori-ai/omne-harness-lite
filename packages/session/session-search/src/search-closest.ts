import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { weightOf } from './closeness.ts'
import type { FoundHit } from './hit.ts'
import type { Closest, ClosestRequest, IndexState } from './index-port.ts'
import type { LoggedSession } from './log-port.ts'
import { planLiteral } from './plan.ts'
import type { CompiledQuery } from './query.ts'
import type { Remembered } from './search-memo.ts'
import type { SearchDeps, SearchInput } from './search-run.ts'
import { headsNow, lagOf, scopeOf, type Scope } from './search-scope.ts'
import { scanTails } from './search-tail.ts'
import { hitOf } from './search-walk.ts'
import type { Incomplete, SearchFailure } from './search.ts'
import type { Sought } from './sought.ts'

// The index weighs the pieces; what it has not reached is judged in the logs with those weights.

export type ClosestPage = Readonly<{
  hits: readonly FoundHit[]
  sessions: readonly LoggedSession[]
  incomplete: Incomplete | null
  nowhere: readonly string[]
  unplaced: number
  /** Whether what finds by meaning was asked and did not answer. */
  unanswered: boolean
}>

type Weighed = Pick<Closest, 'pieces' | 'holding' | 'rows'>
type Read = Readonly<{
  told: Weighed
  sessions: readonly LoggedSession[]
  scope: Scope
  behind: Exclude<Remembered['behind'], 'broken'>
}>

const pieceTexts = (sought: readonly Sought[]) => sought.flatMap(word => word.pieces)

const unweighed = (sought: readonly Sought[]): Weighed => {
  const pieces = pieceTexts(sought).map(piece => ({ piece, weight: weightOf(1, 1) }))
  return { pieces, holding: pieces.map(() => 0), rows: [] }
}

function readAs(
  { query }: SearchInput,
  told: Weighed,
  sessions: readonly LoggedSession[],
  behind: Remembered['behind'],
): Outcome<Read, SearchFailure> {
  if (behind === 'broken') return fail('index-broken')
  return succeed({ told, sessions, scope: scopeOf(query, sessions), behind })
}

function requestOf(
  { tenant, query, pageSize }: SearchInput,
  sought: readonly Sought[],
  { within }: Scope,
  generation: number,
): Omit<ClosestRequest, 'known'> {
  const { content: _, ...spec } = query.spec
  return {
    tenant,
    generation,
    narrowing: query.plan,
    pieces: pieceTexts(sought).map(piece => ({ piece, plan: planLiteral(piece, spec.limits) })),
    spec,
    sessions: within === null ? null : [...within],
    window: query.window,
    limit: Math.max(spec.limits.closest.judged, pageSize),
  }
}

// The list of sessions is read twice: first for the sessions to ask about, then, after the index,
// for the heads a sound cover is behind.
async function read(
  deps: SearchDeps,
  input: SearchInput,
  sought: readonly Sought[],
  state: Exclude<IndexState, { kind: 'broken' }>,
): Promise<Outcome<Read, SearchFailure>> {
  const { tenant, query } = input
  const held = deps.memo?.get(tenant)
  const before = await headsNow(deps, tenant, held)
  if (before === null) return fail('unavailable')
  const { sessions } = before
  const generation = state.kind === 'absent' ? null : state.generation
  if (generation === null)
    return readAs(input, unweighed(sought), sessions, lagOf(undefined, undefined, sessions))
  const known = held?.generation === generation ? held : undefined
  const request = requestOf(input, sought, scopeOf(query, sessions), generation)
  const found = await deps.index.closest({ ...request, known: known?.stamp ?? null })
  if ('failure' in found) return fail('unavailable')
  const { stamp } = found.ok
  const covered = found.ok.covered ?? known?.covered
  const after = await headsNow(deps, tenant, { ...held, ...before } as Remembered)
  if (covered === undefined || after === null) return fail('unavailable')
  const behind = lagOf(known, covered, after.sessions)
  const { heads } = after
  deps.memo?.set(tenant, { generation, stamp, covered, heads, sessions: after.sessions, behind })
  return readAs(input, found.ok, after.sessions, behind)
}

type Tails = Readonly<{ hits: readonly FoundHit[]; left: number }>

async function tailsOf(
  deps: SearchDeps,
  input: SearchInput,
  { told, scope, behind }: Read,
): Promise<Tails | null> {
  const frozen = behind.filter(([session]) => scope.inScope(session))
  if (frozen.length === 0) return { hits: [], left: 0 }
  const content = { kind: 'closest', pieces: told.pieces } as const
  const query: CompiledQuery = { ...input.query, spec: { ...input.query.spec, content } }
  const run = {
    deps,
    input: { ...input, query, pageSize: Infinity },
    hits: [],
    spent: { bytes: 0 },
    started: deps.now(),
    inScope: scope.inScope,
    only: null,
  }
  const end = await scanTails(run, frozen, 'start')
  if (end.kind === 'unavailable' || end.kind === 'stale') return null
  return { hits: run.hits, left: end.kind === 'done' ? 0 : end.left }
}

function closerFirst(left: FoundHit, right: FoundHit): number {
  const by = right.closeness!.score - left.closeness!.score
  if (by !== 0) return by
  const newer = (right.at ?? 0) - (left.at ?? 0)
  if (newer !== 0) return newer
  if (left.session !== right.session) return left.session < right.session ? -1 : 1
  return Number(right.position) - Number(left.position)
}

function nowhereIn(
  sought: readonly Sought[],
  { holding }: Weighed,
  hits: readonly FoundHit[],
): readonly string[] {
  const found = new Set(hits.flatMap(hit => hit.closeness!.found))
  let at = 0
  return sought.flatMap(({ word, pieces, elsewhere }) => {
    const places = pieces.map(() => at++)
    const absent = places.every(place => holding[place] === 0 && !found.has(place))
    return absent && elsewhere === undefined ? [word] : []
  })
}

/** What comes near by meaning, nearest first; none where nothing finds by it, null where it does not answer. */
async function nearestOf(
  deps: SearchDeps,
  { tenant, query }: SearchInput,
  state: Exclude<IndexState, { kind: 'broken' }>,
  { within, inScope }: Scope,
): Promise<readonly FoundHit[] | null> {
  const generation = state.kind === 'absent' ? null : state.generation
  if (deps.meaning === undefined || generation === null) return []
  const { content: _, ...spec } = query.spec
  const found = await deps.meaning.nearest({
    tenant,
    generation,
    texts: query.about,
    spec,
    sessions: within === null ? null : [...within],
    window: query.window,
    limit: spec.limits.closest.judged,
  })
  return 'failure' in found ? null : found.ok.filter(row => inScope(row.session)).map(hitOf)
}

const placeOf = ({ session, position }: FoundHit) => `${session} ${position}`

/** One order out of two: a message counts by how high it stands in each. Where both hold it, the words show why. */
function joined(
  byWords: readonly FoundHit[],
  byMeaning: readonly FoundHit[],
  joining: number,
): readonly FoundHit[] {
  if (byMeaning.length === 0) return byWords
  const held = new Map<string, { hit: FoundHit; score: number }>()
  for (const order of [byWords, byMeaning])
    for (const [at, hit] of order.entries()) {
      const place = placeOf(hit)
      const score = 1 / (joining + at + 1)
      const before = held.get(place)
      held.set(place, { hit: before?.hit ?? hit, score: score + (before?.score ?? 0) })
    }
  return [...held.values()].sort((left, right) => right.score - left.score).map(({ hit }) => hit)
}

function shortfall(state: IndexState, read: Read, left: number): Incomplete | null {
  if (left === 0) return null
  const progress = state.kind === 'rebuilding' ? state.progress : null
  if (state.kind === 'ready' || (state.kind === 'rebuilding' && state.generation !== null))
    return { reason: 'tail-budget', behind: left, progress }
  const built = progress ?? { indexed: 0, total: read.sessions.length }
  return { reason: 'rebuilding', behind: left, progress: built }
}

export async function closest(
  deps: SearchDeps,
  input: SearchInput,
  sought: readonly Sought[],
): Promise<Outcome<ClosestPage, SearchFailure>> {
  // The closest are one list, cut off below: there is no place in it to go on from.
  if (input.cursor !== null) return fail('cursor-stale')
  const state = await deps.index.state(input.tenant)
  if (state.kind === 'broken') return fail('index-broken')
  const got = await read(deps, input, sought, state)
  if ('failure' in got) return got
  const { told, scope, sessions } = got.ok
  const [tails, near] = await Promise.all([
    tailsOf(deps, input, got.ok),
    nearestOf(deps, input, state, scope),
  ])
  if (tails === null) return fail('unavailable')
  const indexed = told.rows.filter(row => scope.inScope(row.session)).map(hitOf)
  const byWords = [...tails.hits, ...indexed].sort(closerFirst)
  const hits = joined(byWords, near ?? [], input.query.spec.limits.closest.joining)
  const incomplete = shortfall(state, got.ok, tails.left)
  return succeed({
    hits: hits.slice(0, input.pageSize),
    sessions,
    incomplete,
    nowhere: incomplete === null ? nowhereIn(sought, told, tails.hits) : [],
    unplaced: scope.unplaced,
    unanswered: near === null,
  })
}
