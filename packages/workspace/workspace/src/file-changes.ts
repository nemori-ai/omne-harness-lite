import type { TenantId } from '@omne-harness/legal-identity'
import {
  CHANGE_BOUNDS,
  type ChangedFile,
  type ChangeRecorded,
  type ChangesSince,
  type InstanceAt,
  type MadeChange,
  type PutAside,
  type RecordedChange,
  type WorkspaceFileChanges,
  type WorkspaceInstances,
} from '@omne-harness/workspace-contract'
import type { FileNewsFeed } from './file-news.ts'
import { tenantText, textOfTenant, unavailable, workspaceText } from './gate.ts'
import { createOwedNotes, type OwedNote, type OwedNotesDependencies } from './owed-notes.ts'
import type { WorkspaceStore } from './store.ts'
import type { RecordChangeCommand } from './transactions/changes.ts'
import type { ChangeRecord } from './txn.ts'
import { createUnheard, type UnheardDependencies } from './unheard.ts'

export type FileChangesDependencies<P> = Readonly<{
  instances: Pick<WorkspaceInstances<P>, 'verify'>
  store: Pick<
    WorkspaceStore,
    'recordChange' | 'noteUnrecorded' | 'change' | 'changes' | 'changesFrom'
  >
  news: Pick<FileNewsFeed, 'recorded'>
  now: () => number
  /** How long the changes made for this tenant are kept. */
  keepMs(tenant: TenantId): Promise<number>
  contents: UnheardDependencies<P>['contents']
}> &
  Pick<OwedNotesDependencies, 'after' | 'diagnose'>

export type FileChanges<P> = WorkspaceFileChanges<P> &
  Readonly<{
    /** Tries what is owed so far again at once, without waiting for a write under way. */
    noteOwed(): Promise<void>
    /** Notes what could not be noted yet, or says that it could not. */
    close(): Promise<void>
  }>

const NO_INSTANCE = { kind: 'refused', reason: 'no-instance' } as const
const NOTHING_ASIDE: PutAside = { overwritten: null, leftover: null }
const RECORD_BYTES = 200_000

const sizeOf = (files: readonly ChangedFile[]) => Buffer.byteLength(JSON.stringify(files))

/** The lines are the first to go from a record that would be too large, and then the places. */
function fitting(files: readonly ChangedFile[]): readonly ChangedFile[] {
  if (sizeOf(files) <= RECORD_BYTES) return files
  const placesOnly = files.map(file =>
    file.kind === 'written' && file.lines !== null
      ? {
          ...file,
          lines: {
            ...file.lines,
            places: file.lines.places.map(place => ({ ...place, text: null })),
          },
        }
      : file,
  )
  if (sizeOf(placesOnly) <= RECORD_BYTES) return placesOnly
  return files.map(file => (file.kind === 'written' ? { ...file, lines: null } : file))
}

const isChange = ({ id, files }: MadeChange) =>
  id !== '' && id.length <= CHANGE_BOUNDS.idLength && files.length > 0

/** One for each record it takes, by the same ids each time it is told. */
const recordsOf = ({ id, files, by, aside = NOTHING_ASIDE }: MadeChange) =>
  Array.from({ length: Math.ceil(files.length / CHANGE_BOUNDS.files) }, (_, at) => ({
    id: at === 0 ? id : `${id}#${at + 1}`,
    by,
    files: fitting(files.slice(at * CHANGE_BOUNDS.files, (at + 1) * CHANGE_BOUNDS.files)),
    ...(at === 0 ? aside : NOTHING_ASIDE),
  }))

const told = (
  { id, position, atMs, tenant, by, files }: ChangeRecord,
  reader: string,
): RecordedChange => ({
  id,
  position,
  atMs,
  by: tenant === reader ? { kind: 'named', ...by } : { kind: 'another-participant' },
  files,
})

export function createFileChanges<P>(deps: FileChangesDependencies<P>): FileChanges<P> {
  const { instances, store, news, now } = deps
  const notes = createOwedNotes(deps)
  const unheard = createUnheard(deps)
  const underWay = new Set<Promise<unknown>>()
  const until = <T>(work: Promise<T>): Promise<T> => {
    const settled = work.finally(() => underWay.delete(settled))
    underWay.add(settled)
    return settled
  }
  const placeOf = (of: TenantId, at: InstanceAt): OwedNote | null => {
    const [tenant, workspace] = [textOfTenant(of), workspaceText(at.workspace)]
    return tenant === null || workspace === null
      ? null
      : { tenant, workspace, instance: at.instance }
  }

  async function keep(place: OwedNote, command: RecordChangeCommand): Promise<ChangeRecorded> {
    const answer = await store.recordChange(command).catch(() => null)
    if (answer?.kind !== 'committed') return unavailable('store')
    if (answer.value.kind === 'no-instance') return NO_INSTANCE
    const { position, beside } = answer.value
    news.recorded(place.instance)
    if (beside !== null) news.recorded(beside)
    await notes.settle(place.instance)
    return { kind: 'recorded', position }
  }

  async function record(
    tenant: TenantId,
    at: InstanceAt,
    change: MadeChange,
  ): Promise<ChangeRecorded> {
    const place = placeOf(tenant, at)
    if (place === null || !isChange(change)) return { kind: 'refused', reason: 'bad-request' }
    const keepMs = await deps.keepMs(tenant).catch(() => null)
    if (keepMs === null) return unavailable('how long the changes are kept')
    // A clock may tell a time between two milliseconds; the record holds whole ones.
    const kept = { atMs: Math.floor(change.atMs), expiresAtMs: Math.ceil(now() + keepMs) }
    let last: ChangeRecorded = NO_INSTANCE
    for (const each of recordsOf(change)) {
      last = await keep(place, { ...place, ...each, ...kept })
      if (last.kind !== 'recorded') return last
    }
    return last
  }

  return {
    record: (tenant, at, change) => until(record(tenant, at, change)),

    async missed(tenant, at, otherwise) {
      const place = placeOf(tenant, at)
      if (place === null) return true
      return until(otherwise === 'try-on' ? notes.owe(place) : notes.note(place))
    },

    async madeAs(access, at, id) {
      const verified = await instances.verify(access, at)
      if (verified.kind !== 'attachable') return verified
      const tenant = tenantText(access)
      if (tenant === null) return { kind: 'not-permitted' }
      const read = await store.change(tenant, id, now())
      if (read.kind !== 'read') return unavailable('store')
      if (read.value?.instance !== at.instance) return { kind: 'not-recorded' }
      const { files, overwritten, leftover } = read.value
      return { kind: 'found', files, overwritten, leftover }
    },

    async since(access, at, after, limit = CHANGE_BOUNDS.page): Promise<ChangesSince> {
      const verified = await instances.verify(access, at)
      if (verified.kind !== 'attachable') return verified
      const reader = tenantText(access)
      if (reader === null) return { kind: 'not-permitted' }
      await notes.settle(at.instance)
      const read = await store.changes({
        instance: at.instance,
        after: after ?? Number.MAX_SAFE_INTEGER,
        limit: Math.max(1, Math.min(limit, CHANGE_BOUNDS.page)),
        atMs: now(),
      })
      if (read.kind !== 'read') return unavailable('store')
      const { changes, latest, forgotten } = read.value
      const position = Math.max(after ?? 0, read.value.position)
      return {
        kind: 'read',
        changes: changes.map(change => told(change, reader)),
        position,
        isAll: position >= latest,
        isWhole: after === null || (after >= forgotten && !notes.owes(at.instance)),
      }
    },

    async unheard(access, at, asked) {
      await notes.settle(at.instance)
      return unheard(access, at, asked)
    },

    noteOwed: () => notes.settleAll(),

    async close() {
      while (underWay.size > 0) await Promise.allSettled(underWay)
      await notes.close()
    },
  }
}
