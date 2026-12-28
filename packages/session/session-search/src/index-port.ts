import type { TenantId } from '@omne-harness/legal-identity'
import type { Outcome } from '@omne-harness/operation-result'
import type { EntryId, SessionId, SessionRevision } from '@omne-harness/session-contract'
import type { Weighed } from './closeness.ts'
import type { IndexDocument } from './extract.ts'
import type { GramPlan } from './plan.ts'
import type { JudgeSpec, Verdict } from './query.ts'

export type IndexState =
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'ready'; generation: number }>
  | Readonly<{
      kind: 'rebuilding'
      generation: number | null
      building: number
      progress: Progress
    }>
  | Readonly<{ kind: 'broken'; diagnostic: string }>

export type Progress = Readonly<{ indexed: number; total: number }>

/** The number of an index document, as decimal text: commit time, then a serial. Newer is larger. */
export type DocId = string

export type CandidateRow = Readonly<{
  doc: DocId
  session: SessionId
  position: EntryId
  revision: SessionRevision
  match: Verdict
}>

export type Cover = Readonly<{ through: SessionRevision; at: number }>

/** Covers of a generation only move on: two reads with one stamp read the same covers. */
export type CoverStamp = Readonly<{ sessions: number; total: string }>

export type Candidates = Readonly<{
  stamp: CoverStamp
  /** Read before the rows in one read transaction. Null: they are what `known` stands for. */
  covered: ReadonlyMap<SessionId, Cover> | null
  rows: readonly CandidateRow[]
  /** How many rows were looked at, and the last of them; null: there are no more below it. */
  examined: number
  end: DocId | null
}>

export type CandidateRequest = Readonly<{
  tenant: TenantId
  generation: number
  plan: GramPlan
  spec: JudgeSpec
  sessions: readonly SessionId[] | null
  window: Readonly<{ from: number | null; to: number | null }>
  before: DocId | null
  /** How many rows to look at, not how many to give. */
  limit: number
  /** The stamp of the covers the asker holds; while it stands, they are not sent again. */
  known: CoverStamp | null
}>

export type ClosestRequest = Omit<CandidateRequest, 'plan' | 'before' | 'spec'> &
  Readonly<{
    /** What a row must hold beside a piece: the kinds, the parts, what the model reads. */
    narrowing: GramPlan
    pieces: readonly Readonly<{ piece: string; plan: GramPlan }>[]
    /** The spec to judge with, once each piece is weighed by how many rows in scope hold it. */
    spec: Omit<JudgeSpec, 'content'>
  }>

export type Closest = Readonly<{
  stamp: CoverStamp
  covered: ReadonlyMap<SessionId, Cover> | null
  pieces: readonly Weighed[]
  /** How many rows in scope hold each piece; null: too many ways to say to be counted. */
  holding: readonly (number | null)[]
  /** Those with the most telling pieces, at most `limit`, in no order. */
  rows: readonly CandidateRow[]
}>

export type AppendRequest = Readonly<{
  tenant: TenantId
  generation: number
  session: SessionId
  through: SessionRevision
  at: number
  documents: readonly IndexedEntry[]
}>

export type IndexedEntry = Readonly<{
  position: EntryId
  revision: SessionRevision
  at: number
  document: IndexDocument
}>

export type IndexFailure = 'generation-gone' | 'unavailable'

export type IndexWriter = Readonly<{
  here(tenant: TenantId): Promise<boolean>
  gained(listener: (tenant: TenantId) => void): () => void
}>

export interface HistoryIndex {
  readonly writer?: IndexWriter
  state(tenant: TenantId): Promise<IndexState>
  candidates(input: CandidateRequest): Promise<Outcome<Candidates, IndexFailure>>
  /** The rows that hold the pieces that tell the most, judged with the weights it found. */
  closest(input: ClosestRequest): Promise<Outcome<Closest, IndexFailure>>
  covers(
    tenant: TenantId,
    generation: number,
  ): Promise<Outcome<ReadonlyMap<SessionId, Cover>, IndexFailure>>
  append(input: AppendRequest): Promise<Outcome<null, IndexFailure>>
  beginRebuild(
    tenant: TenantId,
    total: number,
  ): Promise<Outcome<{ generation: number }, 'unavailable'>>
  adopt(tenant: TenantId, generation: number): Promise<Outcome<null, IndexFailure>>
  compact(tenant: TenantId, pages: number): Promise<void>
}
