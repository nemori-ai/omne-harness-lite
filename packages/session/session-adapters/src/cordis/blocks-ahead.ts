import { createHash } from 'node:crypto'
import type { Failure } from '@omne-harness/agent-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { SessionId } from '@omne-harness/session-contract'
import {
  blobRows,
  executionRecordBlobFacts,
  executionRecordDiscardFacts,
  type ExecutionBlobRecord,
} from '@omne-harness/session-storage-sql/participants'
import { commandTextBytes, type DomainRef, type SqlStorage } from '@omne-harness/sql-contract'
import {
  commitJournal,
  refusalFailure,
  type GenerationMemory,
  type JournalCombination,
} from '../journal-commit.ts'
import type { JournalPublicationReport } from './agent-journal.ts'
import { unavailable } from './journal-publication.ts'
import { storageOperation } from './journal-read.ts'
import { reportUnstored, unstoredText } from './unstored-blocks.ts'

export const DEFAULT_CONTENT_CHUNK_BYTES = 256 * 1024

export type Ahead = Readonly<{
  withBatch: readonly ExecutionBlobRecord[]
  claims: readonly string[]
  sent: readonly string[]
}>

type Book = Readonly<{ tenant: TenantId; tenantText: string; session: SessionId }>

type Using = Readonly<{
  storage: SqlStorage
  combination: JournalCombination
  report?: (report: JournalPublicationReport) => void
  generations: GenerationMemory
  generation: () => string
  contentChunkBytes?: number
}>

const sizeOf = (blob: ExecutionBlobRecord): number => commandTextBytes(blob.payload)
const named = (digests: readonly string[]): string =>
  createHash('sha256').update(digests.join(',')).digest('hex')

type Split = Readonly<{
  withBatch: ExecutionBlobRecord[]
  ahead: ExecutionBlobRecord[]
  claims: string[]
}>

function split(blobs: readonly ExecutionBlobRecord[], budget: number): Split {
  const out: Split = { withBatch: [], ahead: [], claims: [] }
  const whole: ExecutionBlobRecord[] = []
  for (const blob of blobs)
    if (sizeOf(blob) > budget) {
      out.ahead.push(...blobRows(blob, budget))
      if (blob.shared === true) out.claims.push(blob.digest)
    } else whole.push(blob)
  let kept = 0
  for (const blob of whole.sort((left, right) => sizeOf(right) - sizeOf(left)))
    if (kept + sizeOf(blob) <= budget) {
      out.withBatch.push(blob)
      kept += sizeOf(blob)
    } else {
      out.ahead.push(blob)
      if (blob.shared === true) out.claims.push(blob.digest)
    }
  return out
}

export function blobBatches(
  ahead: readonly ExecutionBlobRecord[],
  budget: number,
): readonly (readonly ExecutionBlobRecord[])[] {
  const out: ExecutionBlobRecord[][] = []
  let size = 0
  for (const blob of ahead) {
    const batch = out[out.length - 1]
    if (batch === undefined || size + sizeOf(blob) > budget) {
      out.push([blob])
      size = sizeOf(blob)
    } else {
      batch.push(blob)
      size += sizeOf(blob)
    }
  }
  return out
}

export function createBlocksAhead(using: Using) {
  const budget = using.contentChunkBytes ?? DEFAULT_CONTENT_CHUNK_BYTES
  const commit = (
    domain: DomainRef,
    operation: string,
    command: Parameters<typeof commitJournal>[0]['commands'][number],
  ) =>
    commitJournal({
      storage: using.storage,
      domain,
      combination: using.combination,
      operation,
      recall: 'never',
      commands: [command],
      generations: using.generations,
    })

  async function discard(
    book: Book,
    domain: DomainRef,
    execution: string,
    sent: readonly string[],
  ): Promise<void> {
    if (sent.length === 0) return
    const operation = storageOperation(execution, `discard\0${named(sent)}`)
    await commit(domain, operation, executionRecordDiscardFacts(book.tenant, sent))
  }

  async function store(
    book: Book,
    domain: DomainRef,
    execution: string,
    blobs: readonly ExecutionBlobRecord[],
  ): Promise<Outcome<Ahead, Failure>> {
    const { withBatch, ahead, claims } = split(blobs, budget)
    const sent: string[] = []
    for (const batch of blobBatches(ahead, budget)) {
      const digests = batch.map(blob => blob.digest)
      const operation = storageOperation(execution, `blobs\0${named(digests)}`)
      const outcome = await commit(
        domain,
        operation,
        executionRecordBlobFacts({
          tenant: book.tenant,
          execution,
          blobs: batch,
          generation: using.generation(),
        }),
      )
      if (outcome.kind === 'committed') {
        sent.push(...batch.filter(blob => blob.shared === true).map(blob => blob.digest))
        continue
      }
      const bytes = batch.reduce((sum, blob) => sum + sizeOf(blob), 0)
      reportUnstored(using.report, book, { execution, storageOperation: operation, bytes }, outcome)
      await discard(book, domain, execution, sent)
      return fail(
        outcome.kind === 'refused'
          ? refusalFailure(outcome)
          : unavailable(`the content blocks were not stored: ${unstoredText(outcome)}`),
      )
    }
    return succeed({ withBatch, claims, sent })
  }

  return { store, discard }
}
