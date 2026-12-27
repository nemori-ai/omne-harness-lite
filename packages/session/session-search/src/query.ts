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
  type SearchPart,
  type SearchableKind,
} from './extract.ts'
import { foldText } from './fold.ts'
import { ANY, and, or, planLiteral, type GramPlan, type PlanLimits } from './plan.ts'
import { compileRegex, type Span } from './regex.ts'
import { snippetOf, type Snippet } from './snippet.ts'

export type SearchScope =
  | Readonly<{ kind: 'tenant' }>
  | Readonly<{ kind: 'sessions'; sessions: readonly SessionId[]; segment?: number }>

export type SearchContent =
  | Readonly<{ kind: 'literals'; all: readonly string[]; caseSensitive: boolean }>
  | Readonly<{ kind: 'regex'; pattern: string; caseSensitive: boolean }>

export type SearchQuery = Readonly<{
  scope: SearchScope
  archived: 'unarchived' | 'archived' | 'all'
  /** Only the work threads that have this workspace attached now; null: wherever they work. */
  workspace: string | null
  /** Commit time in epoch milliseconds, inclusive; null: open on that side. */
  from: number | null
  to: number | null
  kinds: readonly SearchableKind[]
  /** What was said, thought or written into tool calls; empty: all of them. */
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
  }>

/** What decides whether an entry matches, as plain data: it goes to wherever the text is. */
export type JudgeSpec = Readonly<{
  content: SearchContent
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
  /** The first match in one block, or null. Linear in the block for every query. */
  matches(block: string): Span | null
}>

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
      const text = content.caseSensitive ? block : foldText(block)
      let first: Span | null = null
      for (const literal of wanted) {
        const start = text.indexOf(literal)
        if (start < 0) return null
        if (first === null || start < first.start) first = { start, end: start + literal.length }
      }
      return first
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
  const matcher =
    query.content.kind === 'literals'
      ? literalMatcher(query.content, limits)
      : regexMatcher(query.content, limits)
  if (typeof matcher === 'string') return matcher
  const { content, modelReadable, scope } = query
  const segment = scope.kind === 'sessions' ? (scope.segment ?? null) : null
  const kinds = someOf(query.kinds, DEFAULT_SEARCH_KINDS)
  const spec = {
    ...{ content, kinds, parts: someOf(query.parts, SEARCH_PARTS) },
    ...{ modelReadable, segment, limits },
  }
  return {
    spec,
    plan: and([matcher.plan, filterPlan(spec, limits)]),
    scope,
    archived: query.archived,
    workspace: query.workspace,
    window: { from: query.from, to: query.to },
    matches: matcher.matches,
  }
}

type Told = Readonly<{ kind: SearchableKind; part: SearchPart; segment: number }>
export type Verdict = Told & Readonly<{ snippet: Snippet }>
export type Judge = (document: IndexDocument) => Verdict | null

/** The match of a query in one message: its first matching text, or null. One hit per message. */
export function judgeWith(query: Pick<CompiledQuery, 'spec' | 'matches'>): Judge {
  const { kinds, parts, modelReadable, segment } = query.spec
  return document => {
    if (!kinds.includes(document.kind)) return null
    if (segment !== null && document.segment !== segment) return null
    for (const { part, text, toModel } of document.blocks) {
      if (!parts.includes(part) || (modelReadable === 'only' && !toModel)) continue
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
  const asked = { kinds, parts, modelReadable, content }
  const all = { scope: { kind: 'tenant' }, archived: 'all', workspace: null } as const
  const query = compileQuery({ ...all, from: null, to: null, ...asked }, limits)
  return typeof query === 'string' ? null : judgeWith({ spec, matches: query.matches })
}

/** The last few judges a thread made: the batches of one search bring the same spec again. */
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
