import type { Failure } from '@omne-harness/agent-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import type { HandoffRequest } from '@omne-harness/agent-contract'
import type { SessionId } from '@omne-harness/session-contract'
import type {
  PreadmissionIntentWrite,
  PreadmissionRecord,
} from '@omne-harness/session-storage-sql/participants'
import type { DomainRef, JsonValue, SqlStorage } from '@omne-harness/sql-contract'
import type { GenerationMemory, JournalCombination } from '../journal-commit.ts'
import { canonical } from '../testing/canonical.ts'
import { createBlocksAhead } from './blocks-ahead.ts'
import { decodeState, encodeState } from './durable-codec.ts'
import { BLOB_MEDIA, blobRef } from './journal-batch.ts'

export type CandidateBook = Readonly<{
  tenant: TenantId
  tenantText: string
  session: SessionId
  execution: string
}>

export type StoredRequest = Readonly<{
  named: Readonly<{ request: JsonValue; candidateBody?: string }>
  carried: Readonly<{ contents?: NonNullable<PreadmissionIntentWrite['contents']> }>
  candidate: JsonValue | undefined
  sent: readonly string[]
}>

type CandidatesInput = Readonly<{
  storage: SqlStorage
  combination: JournalCombination
  generations: GenerationMemory
  generation: string
  domainOf(book: CandidateBook): Promise<Outcome<DomainRef, Failure>>
}>

export function createHandoffCandidates(input: CandidatesInput) {
  const blocksAhead = createBlocksAhead({ ...input, generation: () => input.generation })
  const bookOf = (book: CandidateBook) => ({
    tenant: book.tenant,
    tenantText: book.tenantText,
    session: book.session,
  })

  async function store(
    book: CandidateBook,
    request: HandoffRequest,
  ): Promise<Outcome<StoredRequest, Failure>> {
    if (request.kind !== 'execution')
      return succeed({
        named: { request: encodeState(request) },
        carried: {},
        candidate: undefined,
        sent: [],
      })
    const { candidate, ...rest } = request
    const payload = canonical(candidate)
    const digest = blobRef(payload).digest
    const domain = await input.domainOf(book)
    if ('failure' in domain) return domain
    const ahead = await blocksAhead.store(bookOf(book), domain.ok, book.execution, [
      { digest, media: BLOB_MEDIA, payload, shared: true },
    ])
    if ('failure' in ahead) return ahead
    return succeed({
      named: { request: encodeState(rest), candidateBody: digest },
      carried: { contents: { blobs: ahead.ok.withBatch, claims: ahead.ok.claims } },
      candidate: encodeState(candidate),
      sent: ahead.ok.sent,
    })
  }

  async function discard(book: CandidateBook, sent: readonly string[]): Promise<void> {
    const domain = await input.domainOf(book)
    if ('ok' in domain) await blocksAhead.discard(bookOf(book), domain.ok, book.execution, sent)
  }

  return { store, discard }
}

export function requestOf(intent: Readonly<Record<string, JsonValue>>): HandoffRequest {
  const request = decodeState(intent['request'] ?? null) as HandoffRequest
  if (typeof intent['candidateBody'] !== 'string') return request
  if (intent['candidate'] === undefined)
    throw new TypeError('the preadmission intent names a candidate it does not carry')
  return { ...request, candidate: decodeState(intent['candidate']) } as HandoffRequest
}

export function withCandidate(
  record: PreadmissionRecord,
  candidate: JsonValue | undefined,
): PreadmissionRecord {
  const intent = record.intent as Readonly<Record<string, JsonValue>>
  return candidate === undefined ||
    typeof intent['candidateBody'] !== 'string' ||
    intent['candidate'] !== undefined
    ? record
    : { ...record, intent: { ...intent, candidate } }
}

export const candidateIn = (record: PreadmissionRecord): JsonValue | undefined =>
  (record.intent as Readonly<Record<string, JsonValue>>)['candidate']
