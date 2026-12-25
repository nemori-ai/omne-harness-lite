import type { Access } from '@omne-harness/legal-identity'
import {
  reason,
  type ContentsAt,
  type InstanceAt,
  type NotReached,
  type WorkspaceInstances,
} from '@omne-harness/workspace-contract'
import { unavailable } from './gate.ts'

export type Root = Omit<ContentsAt, 'path'>

export const INSTANCE_REPLACED = {
  kind: 'instance-unavailable',
  reason: reason('replaced'),
} as const

/** Where an instance is, verified at every call: an answer given earlier is never a permit. */
export async function rootOf<P>(
  instances: Pick<WorkspaceInstances<P>, 'verify'>,
  access: Access<P>,
  { workspace, instance }: InstanceAt,
): Promise<Readonly<{ kind: 'root'; root: Root }> | NotReached> {
  const verified = await instances.verify(access, { workspace, instance })
  if (verified.kind !== 'attachable') return verified
  const { directory, rootIdentity } = verified
  // Without it the directory opened could be another one than the one verified.
  return rootIdentity === undefined
    ? unavailable('root-identity')
    : { kind: 'root', root: { tenant: access.tenant, root: directory, rootIdentity } }
}
