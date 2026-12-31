import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { EntryId, SessionId, SessionRevision } from '@omne-harness/session-contract'
import {
  EXTRACTION_VERSION,
  type Cover,
  type HistoryIndex,
  type IndexFailure,
  type IndexState,
} from '@omne-harness/session-search'
import type { Store, StoreCandidates, StoreFailure, StoreOptions, StoreState } from './store.ts'
import { createThread, threadFile } from './thread.ts'

export type SqliteHistoryIndexOptions = Readonly<{
  root: string
  vocabularyLimit?: number
  /** How long a read or a write may take before its thread counts as hung and is replaced. */
  readDeadlineMs?: number
  writeDeadlineMs?: number
  /** Adopting a generation merges and packs its whole file first, so it may take much longer. */
  adoptDeadlineMs?: number
  /** How long a thread with no call in flight stays; absent or 0, it stays. */
  idleMs?: number
}>

export type SqliteHistoryIndex = HistoryIndex & Readonly<{ close(): Promise<void> }>

const isFailure = (answer: unknown): answer is StoreFailure => typeof answer === 'string'

const coveredOf = (rows: NonNullable<StoreCandidates['covered']>): Map<SessionId, Cover> =>
  new Map(
    rows.map(row => [
      row.session as SessionId,
      { through: row.through as SessionRevision, at: row.at },
    ]),
  )

const namedIn = (found: Pick<StoreCandidates, 'covered' | 'rows'>) => ({
  covered: found.covered === null ? null : coveredOf(found.covered),
  rows: found.rows.map(row => ({
    ...row,
    session: row.session as SessionId,
    position: row.position as EntryId,
    revision: row.revision as SessionRevision,
  })),
})

function stateOf(state: StoreState): IndexState {
  if (state.kind !== 'rebuilding') return state
  const { indexed, total, ...rest } = state
  return { ...rest, progress: { indexed, total } }
}

/** The history index on files and two threads of its own: one reads while the other writes. */
export function createSqliteHistoryIndex(options: SqliteHistoryIndexOptions): SqliteHistoryIndex {
  const shared = {
    root: options.root,
    extraction: EXTRACTION_VERSION,
    vocabularyLimit: options.vocabularyLimit ?? 512,
  }
  const idleMs = options.idleMs ?? 0
  const threadOf = (readOnly: boolean, deadlineOf: (method: keyof Store) => number) =>
    createThread<Store>({
      file: threadFile('worker'),
      data: { ...shared, readOnly } satisfies StoreOptions,
      deadlineOf,
      idleMs,
    })
  const reads = threadOf(true, () => options.readDeadlineMs ?? 10_000)
  const writes = threadOf(false, method =>
    method === 'adopt' ? (options.adoptDeadlineMs ?? 900_000) : (options.writeDeadlineMs ?? 60_000),
  )
  const textOf = (tenant: TenantId): string | null => {
    const text = tenantCodec.encode(tenant)
    return text.ok ? text.value : null
  }
  async function answered<T>(
    call: () => Promise<T | StoreFailure>,
  ): Promise<Outcome<T, IndexFailure>> {
    try {
      const answer = await call()
      return isFailure(answer) ? fail(answer) : succeed(answer)
    } catch {
      return fail('unavailable')
    }
  }

  return {
    async state(tenant) {
      const text = textOf(tenant)
      if (text === null) return { kind: 'broken', diagnostic: 'the tenant has no text form' }
      try {
        return stateOf(await reads.call('state', text))
      } catch (cause) {
        return { kind: 'broken', diagnostic: `the index does not answer: ${String(cause)}` }
      }
    },
    async candidates(input) {
      const tenant = textOf(input.tenant)
      if (tenant === null) return fail('unavailable')
      const found = await answered(() => reads.call('candidates', { ...input, tenant }))
      return 'failure' in found ? found : succeed({ ...found.ok, ...namedIn(found.ok) })
    },
    async closest(input) {
      const tenant = textOf(input.tenant)
      if (tenant === null) return fail('unavailable')
      const found = await answered(() => reads.call('closest', { ...input, tenant }))
      return 'failure' in found ? found : succeed({ ...found.ok, ...namedIn(found.ok) })
    },
    async covers(tenant, generation) {
      const text = textOf(tenant)
      if (text === null) return fail('unavailable')
      const found = await answered(() => reads.call('covers', text, generation))
      if ('failure' in found) return found
      return succeed(coveredOf(found.ok))
    },
    async append(input) {
      const tenant = textOf(input.tenant)
      if (tenant === null) return fail('unavailable')
      return answered(() => writes.call('append', { ...input, tenant }))
    },
    async beginRebuild(tenant, total) {
      const text = textOf(tenant)
      if (text === null) return fail('unavailable')
      const begun = await answered(() => writes.call('beginRebuild', text, total))
      return 'failure' in begun ? fail('unavailable') : begun
    },
    async adopt(tenant, generation) {
      const text = textOf(tenant)
      if (text === null) return fail('unavailable')
      return answered(() => writes.call('adopt', text, generation))
    },
    async compact(tenant, pages) {
      const text = textOf(tenant)
      if (text !== null) await writes.call('compact', text, pages).catch(() => undefined)
    },
    async close() {
      await Promise.all([reads.close(), writes.close()])
    },
  }
}
