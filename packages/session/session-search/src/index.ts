export {
  BLOCK_SEPARATOR,
  DEFAULT_SEARCH_KINDS,
  EXTRACTION_VERSION,
  MODEL_MARKER,
  SEARCHABLE_KINDS,
  SEARCH_PARTS,
  documentOf,
  documentRow,
  isSearchableKind,
  kindMarker,
  partMarker,
  type IndexDocument,
  type SearchBlock,
  type SearchPart,
  type SearchableKind,
} from './extract.ts'
export {
  parseCursor,
  queryDigest,
  type FrozenCover,
  type SearchCursor,
  type TailPoint,
} from './cursor.ts'
export { weightOf, type ClosestLimits, type Closeness, type Weighed } from './closeness.ts'
export { foldText } from './fold.ts'
export { followSession, type FollowInput, type FollowStep } from './follow.ts'
export {
  createHistoryFollower,
  followTenant,
  type FollowLimits,
  type FollowPass,
  type FollowerOptions,
  type HistoryFollower,
} from './follower.ts'
export type {
  AppendRequest,
  CandidateRequest,
  CandidateRow,
  Candidates,
  Closest,
  ClosestRequest,
  Cover,
  CoverStamp,
  DocId,
  HistoryIndex,
  IndexWriter,
  IndexFailure,
  IndexState,
  IndexedEntry,
  Progress,
} from './index-port.ts'
export type {
  Extracted,
  HistoryLogReader,
  Judged,
  LogPage,
  LogRange,
  LogStamp,
  LoggedSession,
} from './log-port.ts'
export type { SearchHit } from './hit.ts'
export type { Language, LanguageLimits } from './languages.ts'
export type { HistoryMeaning, MeaningStanding, NearestRequest } from './meaning-port.ts'
export { SNIPPET_CONTEXT, SNIPPET_MATCH, SNIPPET_WIDE, snippetOf, type Snippet } from './snippet.ts'
export { ANY, planAdmits, type GramPlan, type PlanLimits } from './plan.ts'
export {
  compileQuery,
  createJudge,
  createJudges,
  judgeWith,
  type CompiledQuery,
  type Judge,
  type JudgeSpec,
  type QueryLimits,
  type QueryRefusal,
  type SearchContent,
  type SearchQuery,
  type SearchScope,
  type Verdict,
} from './query.ts'
export type { Span } from './regex.ts'
export type { SoughtLimits } from './sought.ts'
export {
  rewordedBy,
  rewordingOf,
  type Reworded,
  type ModelAsk,
  type RewordingLimits,
} from './rewording.ts'
export { rereadBy, rereadingOf } from './rereading.ts'
export { createSearchMemo, type SearchMemo } from './search-memo.ts'
export type { SearchDeps, SearchInput, SearchLimits } from './search-run.ts'
export { searchHistory, type Incomplete, type SearchFailure, type SearchPage } from './search.ts'
export {
  createHistorySearch,
  type HistorySearch,
  type HistorySearchDeps,
  type HistorySearchFailure,
  type HistorySearchPage,
  type HistorySearchReply,
  type HistorySearchRequest,
  type SearchCursorSeal,
  type SearchPolicy,
} from './service.ts'
