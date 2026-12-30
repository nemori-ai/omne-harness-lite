import type { SessionId } from '@omne-harness/session-contract'
import {
  DEFAULT_SEARCH_KINDS,
  MODEL_MARKER,
  SEARCHABLE_KINDS,
  SEARCH_PARTS,
  isSearchableKind,
  kindMarker,
  partMarker,
  type IndexDocument,
  type SearchBlock,
  type SearchPart,
  type SearchableKind,
} from './extract.ts'
import {
  closenessOf,
  passageOf,
  type Closeness,
  type ClosestLimits,
  type Weighed,
} from './closeness.ts'
import { foldText } from './fold.ts'
import { ANY, and, or, planLiteral, type GramPlan, type PlanLimits } from './plan.ts'
import { compileRegex, type Span } from './regex.ts'
import { snippetOf, type Snippet } from './snippet.ts'
import { soughtWith, type Sought } from './sought.ts'
import { placeOfWords } from './words.ts'

export type SearchScope =
  | Readonly<{ kind: 'tenant' }>
  | Readonly<{ kind: 'sessions'; sessions: readonly SessionId[]; segment?: number }>

export type SearchContent =
  | Readonly<{ kind: 'literals'; all: readonly string[]; caseSensitive: boolean }>
  | Readonly<{ kind: 'regex'; pattern: string; caseSensitive: boolean }>
  | Readonly<{
      kind: 'closest'
      text: string
      elsewhere?: string
      /** What they look for as it may have been said: for the search by meaning. */
      said?: readonly string[]
    }>
type Listing = Exclude<SearchContent, { kind: 'closest' }>

export type SearchQuery = Readonly<{
  scope: SearchScope
  archived: 'unarchived' | 'archived' | 'all'
  /** Only the work threads that have this workspace attached now; null: wherever they work. */
  workspace: string | null
  /** Commit time in epoch milliseconds, inclusive; null: open on that side. */
  from: number | null
  to: number | null
  kinds: readonly SearchableKind[]
  parts: readonly SearchPart[]
  modelReadable: 'only' | 'any'
  content: SearchContent
}>

export type QueryRefusal =
  | 'empty-literal'
  | 'too-many-literals'
  | 'literal-too-long'
  | 'pattern-too-long'
  | 'pattern-invalid'
  | 'pattern-too-large'
  | 'too-many-sessions'
  | 'segment-invalid'
  | 'workspace-invalid'
  | 'kind-unknown'
  | 'part-unknown'
  | 'window-invalid'

export type QueryLimits = PlanLimits &
  Readonly<{
    maxLiterals: number
    maxLiteralLength: number
    maxPatternLength: number
    maxProgramSize: number
    maxScopeSessions: number
    closest: ClosestLimits
  }>

export type JudgeSpec = Readonly<{
  content: Listing | Readonly<{ kind: 'closest'; pieces: readonly Weighed[] }>
  kinds: readonly SearchableKind[]
  parts: readonly SearchPart[]
  modelReadable: 'only' | 'any'
  segment: number | null
  limits: QueryLimits
}>

export type CompiledQuery = Readonly<{
  spec: JudgeSpec
  plan: GramPlan
  scope: SearchScope
  archived: SearchQuery['archived']
  workspace: string | null
  window: Readonly<{ from: number | null; to: number | null }>
  sought: readonly Sought[] | null
  /** The texts a search for the closest is asked by meaning with. */
  about: readonly string[]
  /** The match in one block, or null: the first, and of several words where they stand together.
   * Linear in the block for every query. */
  matches(block: string): Span | null
}>

const MOST_TEXT = 2000
/** Words for it in many languages, one after another. */
const MOST_ELSEWHERE = 8000
export const piecesOf = (sought: readonly Sought[] | null): readonly string[] =>
  (sought ?? []).flatMap(word => word.pieces)

type Matcher = Readonly<{ plan: GramPlan; matches(block: string): Span | null }>

function literalMatcher(
  content: Extract<SearchContent, { kind: 'literals' }>,
  limits: QueryLimits,
): Matcher | QueryRefusal {
  if (content.all.length === 0 || content.all.some(literal => literal === ''))
    return 'empty-literal'
  if (content.all.length > limits.maxLiterals) return 'too-many-literals'
  if (content.all.some(literal => literal.length > limits.maxLiteralLength))
    return 'literal-too-long'
  const wanted = content.caseSensitive ? content.all : content.all.map(foldText)
  return {
    plan: and(content.all.map(literal => planLiteral(literal, limits))),
    matches(block) {
      return placeOfWords(content.caseSensitive ? block : foldText(block), wanted)
    },
  }
}

function regexMatcher(
  content: Extract<SearchContent, { kind: 'regex' }>,
  limits: QueryLimits,
): Matcher | QueryRefusal {
  if (content.pattern.length > limits.maxPatternLength) return 'pattern-too-long'
  const compiled = compileRegex(content, limits)
  if (typeof compiled === 'string') return compiled
  return { plan: compiled.plan, matches: block => compiled.find(block) }
}

function validWindow(query: SearchQuery): boolean {
  const fine = (at: number | null) => at === null || (Number.isSafeInteger(at) && at >= 0)
  return (
    fine(query.from) &&
    fine(query.to) &&
    !(query.from !== null && query.to !== null && query.from > query.to)
  )
}

function validSegment({ scope }: SearchQuery): boolean {
  if (scope.kind === 'tenant' || scope.segment === undefined) return true
  return scope.sessions.length === 1 && Number.isSafeInteger(scope.segment) && scope.segment >= 1
}

function filterPlan(
  { kinds, parts, modelReadable }: Pick<JudgeSpec, 'kinds' | 'parts' | 'modelReadable'>,
  limits: PlanLimits,
): GramPlan {
  const oneOf = (markers: readonly string[], all: number): GramPlan =>
    markers.length === all
      ? ANY
      : or(
          markers.map(gram => ({ kind: 'gram', gram })),
          limits,
        )
  return and([
    oneOf(kinds.map(kindMarker), SEARCHABLE_KINDS.length),
    oneOf(parts.map(partMarker), SEARCH_PARTS.length),
    modelReadable === 'only' ? { kind: 'gram', gram: MODEL_MARKER } : ANY,
  ])
}

function closestMatcher(
  { text, elsewhere = '', said = [] }: Extract<SearchContent, { kind: 'closest' }>,
  limits: QueryLimits,
): (Matcher & { sought: readonly Sought[] }) | QueryRefusal {
  if (elsewhere.length > MOST_ELSEWHERE) return 'literal-too-long'
  if ([text, ...said].some(({ length }) => length > MOST_TEXT)) return 'literal-too-long'
  const sought = soughtWith(text, elsewhere, limits.closest.pieces)
  if (sought.length === 0) return 'empty-literal'
  const pieces = sought.flatMap(word => word.pieces)
  return {
    sought,
    plan: ANY,
    matches(block) {
      const folded = foldText(block)
      const piece = pieces.find(one => folded.includes(one))
      if (piece === undefined) return null
      const start = folded.indexOf(piece)
      return { start, end: start + piece.length }
    },
  }
}

function matcherOf(
  content: SearchContent,
  limits: QueryLimits,
): (Matcher & { sought?: readonly Sought[] }) | QueryRefusal {
  switch (content.kind) {
    case 'literals':
      return literalMatcher(content, limits)
    case 'regex':
      return regexMatcher(content, limits)
    case 'closest':
      return closestMatcher(content, limits)
  }
}

/** Without words for how it was said, those that stand for the text in other languages serve. */
function aboutOf(content: SearchContent): readonly string[] {
  if (content.kind !== 'closest') return []
  const { text, elsewhere = '', said = [] } = content
  return [text, ...(said.length > 0 ? said : [elsewhere])].filter(one => one.trim() !== '')
}

const someOf = <T>(given: readonly T[], unless: readonly T[]): readonly T[] => [
  ...new Set(given.length === 0 ? unless : given),
]

export function compileQuery(
  query: SearchQuery,
  limits: QueryLimits,
): CompiledQuery | QueryRefusal {
  if (query.kinds.some(kind => !isSearchableKind(kind))) return 'kind-unknown'
  if (query.parts.some(part => !SEARCH_PARTS.includes(part))) return 'part-unknown'
  if (!validWindow(query)) return 'window-invalid'
  if (query.scope.kind === 'sessions' && query.scope.sessions.length > limits.maxScopeSessions)
    return 'too-many-sessions'
  if (!validSegment(query)) return 'segment-invalid'
  if (query.workspace === '') return 'workspace-invalid'
  const matcher = matcherOf(query.content, limits)
  if (typeof matcher === 'string') return matcher
  const { modelReadable, scope } = query
  const sought = matcher.sought ?? null
  const content: JudgeSpec['content'] =
    query.content.kind === 'closest'
      ? { kind: 'closest', pieces: piecesOf(sought).map(piece => ({ piece, weight: 1 })) }
      : query.content
  const segment = scope.kind === 'sessions' ? (scope.segment ?? null) : null
  const kinds = someOf(query.kinds, DEFAULT_SEARCH_KINDS)
  const parts = someOf(query.parts, SEARCH_PARTS)
  const spec = { content, kinds, parts, modelReadable, segment, limits }
  return {
    spec,
    plan: and([matcher.plan, filterPlan(spec, limits)]),
    scope,
    archived: query.archived,
    workspace: query.workspace,
    window: { from: query.from, to: query.to },
    sought,
    about: aboutOf(query.content),
    matches: matcher.matches,
  }
}

type Told = Readonly<{ kind: SearchableKind; part: SearchPart; segment: number }>
export type Verdict = Told &
  Readonly<{
    snippet: Snippet
    closeness?: Closeness
  }>
export type Judge = (document: IndexDocument) => Verdict | null

type Asked = Pick<JudgeSpec, 'kinds' | 'parts' | 'modelReadable' | 'segment'>
type AskedClosest = Asked & Pick<JudgeSpec, 'limits'>

function blocksOf(document: IndexDocument, asked: Asked): IndexDocument['blocks'] {
  const { kinds, parts, modelReadable, segment } = asked
  if (!kinds.includes(document.kind)) return []
  if (segment !== null && document.segment !== segment) return []
  return document.blocks.filter(
    ({ part, toModel }) => parts.includes(part) && (modelReadable === 'any' || toModel),
  )
}

function closestJudge(asked: AskedClosest, pieces: readonly Weighed[]): Judge {
  const { ranking } = asked.limits.closest
  return document => {
    const found = new Set<number>()
    let best: Readonly<{ block: SearchBlock; folded: string; score: number }> | null = null
    for (const block of blocksOf(document, asked)) {
      const folded = foldText(block.text)
      const near = closenessOf(folded, pieces, ranking)
      if (near === null) continue
      for (const at of near.found) found.add(at)
      if (best === null || near.score > best.score) best = { block, folded, score: near.score }
    }
    if (best === null) return null
    const { block, folded, score } = best
    const { kind, segment } = document
    const snippet = passageOf(block.text, folded, pieces)
    return { kind, part: block.part, segment, snippet, closeness: { score, found: [...found] } }
  }
}

export function judgeWith(query: Pick<CompiledQuery, 'spec' | 'matches'>): Judge {
  const { spec } = query
  if (spec.content.kind === 'closest') return closestJudge(spec, spec.content.pieces)
  return document => {
    for (const { part, text } of blocksOf(document, spec)) {
      const span = query.matches(text)
      if (span === null) continue
      const snippet = snippetOf({ block: text, span })
      return { kind: document.kind, part, segment: document.segment, snippet }
    }
    return null
  }
}

/** Judges as the search does, from a spec alone: built where the text lies, so that only verdicts
 * travel. Null: the spec is not one a query compiles to. */
export function createJudge(spec: JudgeSpec): Judge | null {
  const { content, kinds, parts, modelReadable, limits } = spec
  if (content.kind === 'closest') return closestJudge(spec, content.pieces)
  const asked = { kinds, parts, modelReadable, content }
  const all = { scope: { kind: 'tenant' }, archived: 'all', workspace: null } as const
  const query = compileQuery({ ...all, from: null, to: null, ...asked }, limits)
  return typeof query === 'string' ? null : judgeWith({ spec, matches: query.matches })
}

export function createJudges(capacity = 8): (spec: JudgeSpec) => Judge {
  const judges = new Map<string, Judge>()
  return spec => {
    const key = JSON.stringify(spec)
    const held = judges.get(key)
    if (held !== undefined) return held
    const judge = createJudge(spec)
    if (judge === null) throw new Error('invalid input')
    if (judges.size >= capacity) judges.delete(judges.keys().next().value!)
    judges.set(key, judge)
    return judge
  }
}
