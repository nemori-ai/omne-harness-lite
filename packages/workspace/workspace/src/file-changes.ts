import { type Access, type TenantId } from '@omne-harness/legal-identity'
import {
  CHANGE_BOUNDS,
  type ChangedFile,
  type ChangesSince,
  type InstanceAt,
  type MadeChange,
  type RecordedChange,
  type WorkspaceFileChanges,
  type WorkspaceInstances,
} from '@omne-harness/workspace-contract'
import type { FileNewsFeed } from './file-news.ts'
import { tenantText, unavailable, workspaceText } from './gate.ts'
import type { WorkspaceStore } from './store.ts'
import type { ChangeRecord } from './txn.ts'

export type FileChangesDependencies<P> = Readonly<{
  instances: Pick<WorkspaceInstances<P>, 'verify'>
  store: Pick<WorkspaceStore, 'recordChange' | 'change' | 'changes'>
  news: Pick<FileNewsFeed, 'recorded'>
  now: () => number
  /** How long the changes made for this tenant are kept. */
  keepMs(tenant: TenantId): Promise<number>
}>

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
  id !== '' &&
  id.length <= CHANGE_BOUNDS.idLength &&
  files.length > 0 &&
  files.length <= CHANGE_BOUNDS.files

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

export function createFileChanges<P>(deps: FileChangesDependencies<P>): WorkspaceFileChanges<P> {
  const { instances, store, news, now } = deps
  return {
    async record(access: Access<P>, { workspace, instance }: InstanceAt, change) {
      const tenant = tenantText(access)
      const ofWorkspace = workspaceText(workspace)
      if (tenant === null || ofWorkspace === null || !isChange(change))
        return { kind: 'refused', reason: 'bad-request' }
      const atMs = now()
      const answer = await store.recordChange({
        tenant,
        workspace: ofWorkspace,
        instance,
        id: change.id,
        by: change.by,
        files: fitting(change.files),
        overwritten: change.overwritten ?? null,
        atMs,
        expiresAtMs: atMs + (await deps.keepMs(access.tenant)),
      })
      if (answer.kind !== 'committed') return unavailable('store')
      if (answer.value.kind === 'no-instance') return { kind: 'refused', reason: 'no-instance' }
      news.recorded(instance)
      return answer.value
    },

    async madeAs(access, at, id) {
      const verified = await instances.verify(access, at)
      if (verified.kind !== 'attachable') return verified
      const tenant = tenantText(access)
      if (tenant === null) return { kind: 'not-permitted' }
      const read = await store.change(tenant, id, now())
      if (read.kind !== 'read') return unavailable('store')
      if (read.value?.instance !== at.instance) return { kind: 'not-recorded' }
      const { files, overwritten } = read.value
      return { kind: 'found', files, overwritten }
    },

    async since(access, at, after, limit = CHANGE_BOUNDS.page): Promise<ChangesSince> {
      const verified = await instances.verify(access, at)
      if (verified.kind !== 'attachable') return verified
      const reader = tenantText(access)
      if (reader === null) return { kind: 'not-permitted' }
      const read = await store.changes({
        instance: at.instance,
        after: after ?? Number.MAX_SAFE_INTEGER,
        limit: Math.max(1, Math.min(limit, CHANGE_BOUNDS.page)),
        atMs: now(),
      })
      if (read.kind !== 'read') return unavailable('store')
      const { changes, latest, forgotten } = read.value
      const position = changes.at(-1)?.position ?? Math.max(after ?? 0, latest)
      return {
        kind: 'read',
        changes: changes.map(change => told(change, reader)),
        position,
        isAll: position >= latest,
        isWhole: after === null || after >= forgotten,
      }
    },
  }
}
