import type { SessionId } from '@omne-harness/session-contract'
import type { FactCommandV2 } from '@omne-harness/sql-contract'
import type { JournalCommitResult } from '../journal-commit.ts'
import { BATCH_OVERHEAD_BYTES } from '../journal/index.ts'
import type { JournalPublicationReport } from './agent-journal.ts'
import type { Prepared } from './journal-publication.ts'

type Unstored = Exclude<JournalCommitResult, { kind: 'committed' }>
type Stored = Readonly<{ execution: string; storageOperation: string; bytes: number }>

export const unstoredText = (outcome: Exclude<Unstored, { kind: 'refused' }>): string =>
  outcome.kind === 'rolled-back' ? 'rolled back' : outcome.diagnostic

export function reportUnstored(
  report: ((report: JournalPublicationReport) => void) | undefined,
  book: Readonly<{ tenantText: string; session: SessionId }>,
  { execution, storageOperation, bytes }: Stored,
  outcome: Unstored,
): void {
  try {
    report?.({
      tenant: book.tenantText,
      session: book.session,
      execution,
      operation: null,
      storageOperation,
      method: 'blobs',
      recordBytes: bytes,
      bytes,
      batchBytes: 0,
      blobBytes: bytes,
      facts: 0,
      outcome:
        outcome.kind === 'rolled-back'
          ? 'rolled-back'
          : outcome.kind === 'unknown'
            ? 'commit-unknown'
            : 'unavailable',
      diagnostic: outcome.kind === 'rolled-back' ? null : outcome.diagnostic,
    })
  } catch {}
}

const commandBytes = (command: FactCommandV2): number =>
  Buffer.byteLength(JSON.stringify(command), 'utf8')

export function reportPublication(
  report: ((report: JournalPublicationReport) => void) | undefined,
  book: Readonly<{ tenantText: string; session: SessionId }>,
  written: Readonly<{ method: string; operation: string | null }>,
  { execution, operation: storageOperation }: Readonly<{ execution: string; operation: string }>,
  commands: readonly FactCommandV2[],
  prepared: Pick<Prepared, 'batchBytes' | 'blobs' | 'records'>,
  outcome: JournalCommitResult,
): void {
  if (report === undefined) return
  const sizes = commands.map(command => [command.participant, commandBytes(command)] as const)
  const known =
    outcome.kind === 'committed'
      ? { outcome: outcome.recalled ? ('recalled' as const) : ('committed' as const) }
      : outcome.kind === 'rolled-back'
        ? { outcome: 'rolled-back' as const }
        : {
            outcome:
              outcome.kind === 'unknown' ? ('commit-unknown' as const) : ('unavailable' as const),
            diagnostic: outcome.diagnostic,
          }
  try {
    report({
      tenant: book.tenantText,
      session: book.session,
      execution,
      operation: written.operation,
      storageOperation,
      method: written.method,
      recordBytes: sizes.find(([participant]) => participant === 'execution-record')?.[1] ?? 0,
      bytes: sizes.reduce((total, [, size]) => total + size, 0),
      batchBytes: prepared.batchBytes + BATCH_OVERHEAD_BYTES,
      blobBytes: prepared.blobs.reduce(
        (sum, blob) => sum + Buffer.byteLength(blob.payload, 'utf8'),
        0,
      ),
      facts: prepared.records.length,
      diagnostic: null,
      ...known,
    })
  } catch {}
}
