import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { weightOf } from './closeness.ts'
import type { FoundHit } from './hit.ts'
import type { Closest, IndexState } from './index-port.ts'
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

// The messages that come closest to what is looked for. The index names those with the most
// telling pieces and says what each piece weighs; what it has not reached is judged in the logs
// with the same weights, and both are put in one order.

/** How many rows are judged by their text: past this many, more of them change nothing measured. */
const LOOKED_AT = 100

export type ClosestPage = Readonly<{
  hits: readonly FoundHit[]
  sessions: readonly LoggedSession[]
  incomplete: Incomplete | null
  nowhere: readonly string[]
  unplaced: number
}>

type Weighed = Pick<Closest, 'pieces' | 'holding' | 'rows'>
type Read = Readonly<{
  told: Weighed
  sessions: readonly LoggedSession[]
  scope: Scope
  behind: Exclude<Remembered['behind'], 'broken'>
}>

const pieceTexts = (sought: readonly Sought[]) => sought.flatMap(word => word.pieces)

/** Without an index nothing says how rare a piece is: they all weigh the same. */
const unweighed = (sought: readonly Sought[]): Weighed => {
  const pieces = pieceTexts(sought).map(piece => ({ piece, weight: weightOf(1, 1) }))
  return { pieces, holding: pieces.map(() => 0), rows: [] }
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
  const generation = state.kind === 'absent' ? null : state.generation
  if (generation === null) {
    const { sessions } = before
    const behind = lagOf(undefined, undefined, sessions)
    if (behind === 'broken') return fail('index-broken')
    return succeed({ told: unweighed(sought), sessions, scope: scopeOf(query, sessions), behind })
  }
  const known = held?.generation === generation ? held : undefined
  const { content: _, ...spec } = query.spec
  const { within } = scopeOf(query, before.sessions)
  const found = await deps.index.closest({
    tenant,
    generation,
    narrowing: query.plan,
    pieces: pieceTexts(sought).map(piece => ({ piece, plan: planLiteral(piece, spec.limits) })),
    spec,
    sessions: within === null ? null : [...within],
    window: query.window,
    limit: Math.max(LOOKED_AT, input.pageSize),
    known: known?.stamp ?? null,
  })
  if ('failure' in found) return fail('unavailable')
  const covered = found.ok.covered ?? known?.covered
  const after = await headsNow(deps, tenant, { ...held, ...before } as Remembered)
  if (covered === undefined || after === null) return fail('unavailable')
  const { heads, sessions } = after
  const behind = lagOf(known, covered, sessions)
  deps.memo?.set(tenant, { generation, stamp: found.ok.stamp, covered, heads, sessions, behind })
  if (behind === 'broken') return fail('index-broken')
  return succeed({ told: found.ok, sessions, scope: scopeOf(query, sessions), behind })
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
    // Which of them come closest is known once all were read, so none of them fills the page.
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

/** Closer first, then newer; the rest only makes one order of it. */
function closerFirst(left: FoundHit, right: FoundHit): number {
  const by = right.closeness!.score - left.closeness!.score
  if (by !== 0) return by
  const newer = (right.at ?? 0) - (left.at ?? 0)
  if (newer !== 0) return newer
  if (left.session !== right.session) return left.session < right.session ? -1 : 1
  return Number(right.position) - Number(left.position)
}

/** The words none of whose pieces stands anywhere that was looked at. */
function nowhereIn(
  sought: readonly Sought[],
  { holding }: Weighed,
  hits: readonly FoundHit[],
): readonly string[] {
  const found = new Set(hits.flatMap(hit => hit.closeness!.found))
  let at = 0
  return sought.flatMap(({ word, pieces }) => {
    const places = pieces.map(() => at++)
    return places.every(place => holding[place] === 0 && !found.has(place)) ? [word] : []
  })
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
  const tails = await tailsOf(deps, input, got.ok)
  if (tails === null) return fail('unavailable')
  const indexed = told.rows.filter(row => scope.inScope(row.session)).map(hitOf)
  const hits = [...tails.hits, ...indexed].sort(closerFirst)
  const incomplete = shortfall(state, got.ok, tails.left)
  return succeed({
    hits: hits.slice(0, input.pageSize),
    sessions,
    incomplete,
    nowhere: incomplete === null ? nowhereIn(sought, told, tails.hits) : [],
    unplaced: scope.unplaced,
  })
}
