import { access, tenantCodec, type Access, type TenantId } from '@omne-harness/legal-identity'
import type { WorkspaceFaces, WorkspaceFileChanges, WorkspacePrincipals } from './ports.ts'

export type WorkspaceContributionInput = Readonly<{
  principals: WorkspacePrincipals
  faces: () => WorkspaceFaces | undefined
  changes: WorkspaceFileChanges
}>

export type Login = Parameters<WorkspacePrincipals['actingFor']>[0]

export const UNAVAILABLE = Object.freeze({ outcome: 'basis-unavailable' as const })
export const DENIED = Object.freeze({ outcome: 'denied' as const })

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
