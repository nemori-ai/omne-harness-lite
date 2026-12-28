import type { Access } from '@omne-harness/legal-identity'
import {
  because,
  type CheckpointId,
  type FilesNamed,
  type InstanceId,
  type Relation,
} from '@omne-harness/workspace-contract'
import type { CopyRecord } from '../copy-txn.ts'
import { admitted, NOT_PERMITTED, tenantText, type Blocked } from '../gate.ts'
import { named } from '../landing/rework.ts'
import { maySteer } from '../transactions/copies.ts'
import { lineOf, type CopiesDependencies } from './dependencies.ts'
import type { Places } from './places.ts'
import { Hindered, kept, readIn } from './trouble.ts'

export const NONE: FilesNamed = { count: 0, first: [] }

export type Mine = Readonly<{ record: CopyRecord; tenant: string; relation: Relation | null }>

/** One of the tenant, or any of the workspace for whoever governs it. A copy nobody told of is as if it were not there. */
export async function seen<P>(
  { store, authority }: Pick<CopiesDependencies<P>, 'store' | 'authority'>,
  access: Access<P>,
  copy: InstanceId,
): Promise<Mine | Blocked> {
  const tenant = tenantText(access)
  const record = readIn(await store.copy(copy))
  if (tenant === null || record === null) return NOT_PERMITTED
  const blocked = await admitted(authority, access, 'workspace.attach', record.workspace)
  if (blocked !== null) return blocked
  const state = readIn(await store.state(tenant, record.workspace))
  if (state === null) return NOT_PERMITTED
  const { relation } = state
  return maySteer(relation, record, tenant) ? { record, tenant, relation } : NOT_PERMITTED
}

/** What the copy is told to differ from. While its landing is half way, what others wrote and only the copy has still counts as not in the source. */
export async function toldFrom(
  store: Pick<CopiesDependencies<unknown>['store'], 'sourceAt'>,
  { copy, origin, state }: CopyRecord,
): Promise<CheckpointId> {
  if (state.kind !== 'rework' && state.kind !== 'landing') return origin.base
  const { standing, work } = readIn(await store.sourceAt(origin.source))
  const isInPlace = standing?.queue.place?.copy === copy
  return (isInPlace ? work?.baseIfStopped : null) ?? origin.base
}

/** What the copy has that the source has not, as it is now. */
export async function changesIn(
  { copies, store }: Pick<CopiesDependencies<unknown>, 'copies' | 'store'>,
  places: Places,
  record: CopyRecord,
) {
  const { copy, origin, workspace, state, last, why } = record
  const checkpoints = copies.checkpointsOf(workspace)
  let now = last
  let repositories = NONE
  if (state.kind !== 'building' && state.kind !== 'closed') {
    const found = await places.find(origin.tenant, workspace, copy)
    if (found.kind !== 'place')
      throw new Hindered('never', found.kind === 'gone' ? found.reason : found.kind)
    const { root, as } = found.place
    const asked = { directory: root.root, as, line: lineOf.copy(copy), beside: origin.base }
    const recorded = kept(await checkpoints.record(asked))
    now = recorded.checkpoint
    repositories = named(recorded.repositoriesWithWork)
  }
  if (now === null && state.kind === 'closed' && why?.kind !== 'not-built')
    throw new Hindered('never', because('kept-nothing'))
  const from = await toldFrom(store, record)
  const changes = now === null ? [] : kept(await checkpoints.compare(from, now)).changes
  return { changes, repositories }
}
