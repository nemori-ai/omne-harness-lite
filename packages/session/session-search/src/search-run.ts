import type { TenantId } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import type { SearchCursor } from './cursor.ts'
import type { FoundHit } from './hit.ts'
import type { CandidateRequest, CoverStamp, DocId, HistoryIndex } from './index-port.ts'
import type { HistoryLogReader } from './log-port.ts'
import type { HistoryMeaning } from './meaning-port.ts'
import type { CompiledQuery } from './query.ts'
import type { SearchMemo } from './search-memo.ts'

export type SearchLimits = Readonly<{
  /** Rows the index looks at in one call. */
  candidateBatch: number
  /** What one page may spend before it says it is not through: time, candidates, tail bytes. */
  timeBudgetMs: number
  maxCandidates: number
  scanBytes: number
  tailPageBytes: number
  /** Sessions behind the index a cursor can carry; with more, a page cannot be continued. */
  maxFrozen: number
}>

export type SearchDeps = Readonly<{
  index: HistoryIndex
  log: HistoryLogReader
  /** Absent: messages are found by their words only. */
  meaning?: HistoryMeaning
  now(): number
  memo?: SearchMemo
}>

export type SearchInput = Readonly<{
  tenant: TenantId
  query: CompiledQuery
  /** The digest of the query as asked: a cursor of another query does not go on here. */
  digest: string
  cursor: SearchCursor | null
  pageSize: number
  limits: SearchLimits
}>

export type Run = Readonly<{
  deps: SearchDeps
  input: SearchInput
  hits: FoundHit[]
  spent: { bytes: number }
  started: number
  inScope(session: SessionId): boolean
  /** The sessions in scope when they are few enough to ask the index for; null: it is not told. */
  only: readonly SessionId[] | null
}>

export const pageFull = (run: Run): boolean => run.hits.length >= run.input.pageSize

export const spentOut = (run: Run): boolean =>
  run.deps.now() - run.started >= run.input.limits.timeBudgetMs ||
  run.spent.bytes >= run.input.limits.scanBytes

export function inWindow(window: CompiledQuery['window'], at: number): boolean {
  return (window.from === null || at >= window.from) && (window.to === null || at <= window.to)
}

/** What a search asks the index for: the same question for every batch, further down each time. */
export function candidatesAsk(
  input: SearchInput,
  generation: number,
  before: DocId | null,
  known: CoverStamp | null,
  examined = 0,
  only: Run['only'] = null,
): CandidateRequest {
  const { query, tenant } = input
  const sessions = only ?? (query.scope.kind === 'sessions' ? query.scope.sessions : null)
  const { candidateBatch, maxCandidates } = input.limits
  const limit = Math.max(1, Math.min(candidateBatch, maxCandidates - examined))
  return {
    tenant,
    generation,
    plan: query.plan,
    spec: query.spec,
    sessions,
    window: query.window,
    before,
    limit,
    known,
  }
}
