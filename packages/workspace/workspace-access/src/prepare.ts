import {
  access,
  tenantCodec,
  workspaceCodec,
  type Access,
  type TenantId,
} from '@omne-harness/legal-identity'
import type { InstanceAt, InstanceId, NotReached } from '@omne-harness/workspace-contract'
import type {
  WorkspaceCopyChanges,
  WorkspaceFaces,
  WorkspaceFileChanges,
  WorkspacePrincipals,
} from './ports.ts'

export type WorkspaceContributionInput = Readonly<{
  principals: WorkspacePrincipals
  faces: () => WorkspaceFaces | undefined
  changes: WorkspaceFileChanges
  copyChanges: WorkspaceCopyChanges
}>

export type Login = Parameters<WorkspacePrincipals['actingFor']>[0]

export const UNAVAILABLE = Object.freeze({ outcome: 'basis-unavailable' as const })
export const DENIED = Object.freeze({ outcome: 'denied' as const })

export const NO_PATH = { outcome: 'not-found', body: { what: 'path' } } as const
export const invalid = (reason: string) => ({ outcome: 'invalid', body: { reason } }) as const

export function notReached(answer: NotReached) {
  switch (answer.kind) {
    case 'instance-unavailable':
      return { outcome: 'not-found', body: { what: 'instance', reason: answer.reason } } as const
    case 'not-permitted':
      return DENIED
    case 'unavailable':
      return UNAVAILABLE
  }
}

type Ready = Readonly<{ outcome: null; faces: WorkspaceFaces; caller: Access<unknown> }>

/** Steps one to three: the login acts for the tenant, the principal is current, the faces are here. */
export async function prepare(
  input: WorkspaceContributionInput,
  login: Login,
  tenant: TenantId,
): Promise<Ready | typeof DENIED | typeof UNAVAILABLE> {
  const encoded = tenantCodec.encode(tenant)
  if (!encoded.ok) return DENIED
  let issued: Awaited<ReturnType<WorkspacePrincipals['actingFor']>>
  try {
    issued = await input.principals.actingFor(login, encoded.value)
  } catch {
    return UNAVAILABLE
  }
  if ('refused' in issued) return issued.refused === 'denied' ? DENIED : UNAVAILABLE
  const faces = input.faces()
  if (faces === undefined) return UNAVAILABLE
  return { outcome: null, faces, caller: access(issued.ok, tenant) }
}

type InstanceReady = Readonly<
  { outcome: null; caller: Access<unknown>; at: InstanceAt } & Pick<
    WorkspaceFaces,
    'files' | 'record' | 'conventions'
  >
>

/** The same for a call on an instance. A text that is no workspace identity is no workspace. */
export async function prepareInstance(
  input: WorkspaceContributionInput,
  login: Login,
  named: Readonly<{ tenant: TenantId; workspace: string; instance: string }>,
): Promise<InstanceReady | typeof DENIED | typeof UNAVAILABLE> {
  const ready = await prepare(input, login, named.tenant)
  if (ready.outcome !== null) return ready
  const workspace = workspaceCodec.parse(named.workspace)
  if (!workspace.ok) return DENIED
  const at = { workspace: workspace.value, instance: named.instance as InstanceId }
  const { files, record, conventions } = ready.faces
  return { outcome: null, files, record, conventions, caller: ready.caller, at }
}
