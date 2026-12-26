import { tenantCodec } from '@omne-harness/legal-identity'
import type { Outcome } from '@omne-harness/operation-result'
import {
  residentsNow,
  type SessionAccess,
  type SessionFailure,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import {
  SESSION_PERMISSION_MODE_HANDLER,
  decodeSessionPermissionMode,
} from '@omne-harness/session-storage-sql/participants'
import type {
  SessionDomainLookup,
  SqlStorage,
  TenantDomainLookup,
} from '@omne-harness/sql-contract'
import { createSessionModesPublication, type SessionModeDefaults } from '../mode-publication.ts'
import type { ClosedCommand, SessionModesPublication } from '../mode-publication-schema.ts'
import type { SessionConditionsInput } from './conditions.ts'

export type SessionModesSourcePorts<P> = Readonly<{
  readWork(access: SessionAccess<P>): Promise<Outcome<WorkSnapshot, SessionFailure>>
  storage: Pick<SqlStorage, 'read'>
  domains: TenantDomainLookup
  /** Where one session's facts live, when the assembly keeps them apart from the tenant's. */
  sessionDomains?: SessionDomainLookup
  defaultModes: SessionConditionsInput['defaultModes']
  /** The commands of the tools the session keeps that its standing closes now; undefined: they cannot be read. Absent: none is listed. */
  closed?(
    input: Readonly<{
      access: SessionAccess<P>
      residents: WorkSnapshot['residents']
      interaction: SessionModesPublication['interaction']
    }>,
  ): Promise<readonly ClosedCommand[] | undefined>
}>

export type SessionModesObservation =
  | Readonly<{
      kind: 'ready'
      value: SessionModesPublication
      scopes: NonNullable<WorkSnapshot['contextScopes']>
    }>
  | Readonly<{ kind: 'refused' | 'unavailable' }>

export function createSessionModesSource<P>(ports: SessionModesSourcePorts<P>) {
  async function defaults(work: WorkSnapshot): Promise<SessionModeDefaults> {
    const adopted = work.creation.modes
    if (adopted.kind === 'explicit') return { kind: 'unavailable' }
    const result = await ports.defaultModes({
      tenant: work.tenant,
      session: work.session,
      definition: work.definition,
      source: adopted.source,
    })
    return 'failure' in result
      ? { kind: 'unavailable' }
      : {
          kind: 'available',
          adoption: adopted.source,
          modes: result.ok.modes,
          source: result.ok.basis,
        }
  }

  async function read(access: SessionAccess<P>): Promise<SessionModesObservation> {
    const observed = await ports.readWork(access)
    if ('failure' in observed)
      return { kind: observed.failure.kind === 'denied' ? 'refused' : 'unavailable' }
    const work = observed.ok
    const tenant = tenantCodec.encode(access.tenant)
    if (!tenant.ok) return { kind: 'unavailable' }
    const own =
      ports.sessionDomains === undefined
        ? undefined
        : await ports.sessionDomains.lookup({ tenant: tenant.value, session: access.session })
    // An assembly that keeps a session's facts apart answers for it; one that keeps them together,
    // or a session no owner domain knows, reads the tenant's domain.
    const domain =
      own !== undefined && own.kind !== 'unregistered'
        ? own
        : await ports.domains.lookup({ tenant: tenant.value })
    if (domain.kind !== 'ready') return { kind: 'unavailable' }
    const result = await ports.storage.read({
      domain: domain.domain,
      requestKey: `session-mode:${access.session}`,
      handler: SESSION_PERMISSION_MODE_HANDLER,
      protocol: '1',
      input: { tenant: tenant.value, session: access.session },
    })
    if (result.kind !== 'read') return { kind: 'unavailable' }
    const permission = decodeSessionPermissionMode(result.output)
    if (permission === 'malformed' || permission.kind !== 'current') return { kind: 'unavailable' }
    return told(access, work, { work, permission, defaults: await defaults(work) })
  }

  type Material = Parameters<typeof createSessionModesPublication>[0]
  /** The publication of what stands, with the commands the session cannot use where a port tells them. */
  async function told(
    access: SessionAccess<P>,
    work: WorkSnapshot,
    material: Material,
  ): Promise<SessionModesObservation> {
    const standing = createSessionModesPublication(material)
    if (standing.kind !== 'ready') return { kind: 'unavailable' }
    const scopes = work.contextScopes ?? []
    if (ports.closed === undefined) return { ...standing, scopes }
    const { interaction } = standing.value
    const closed = await ports
      .closed({ access, residents: residentsNow(work).residents, interaction })
      .catch(() => undefined)
    if (closed === undefined) return { kind: 'unavailable' }
    const publication = createSessionModesPublication({ ...material, closed })
    return publication.kind === 'ready' ? { ...publication, scopes } : { kind: 'unavailable' }
  }
  return Object.freeze({ read })
}

export type SessionModesSource<P> = ReturnType<typeof createSessionModesSource<P>>
