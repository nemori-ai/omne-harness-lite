import type { TenantId } from '@omne-harness/legal-identity'
import type { Outcome } from '@omne-harness/operation-result'
import type { SessionId } from '@omne-harness/session-contract'
import type { CandidateRow } from './index-port.ts'
import type { JudgeSpec } from './query.ts'

export type NearestRequest = Readonly<{
  tenant: TenantId
  /** The generation of the index the rows are named in. */
  generation: number
  /** A message counts by the text it comes nearest to. */
  texts: readonly string[]
  spec: Omit<JudgeSpec, 'content'>
  sessions: readonly SessionId[] | null
  window: Readonly<{ from: number | null; to: number | null }>
  limit: number
}>

/** Finds messages by what they are about, beside the search by words, which never waits for it and stands
 * without it. It answers from what it holds by now: a message it has not read yet is found by its words only. */
export interface HistoryMeaning {
  nearest(request: NearestRequest): Promise<Outcome<readonly CandidateRow[], 'unavailable'>>
}
