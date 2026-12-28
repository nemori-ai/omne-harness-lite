import type { Context } from '@deepseek-ai/cordis'
import type { Called, SessionCalls } from '@omne-harness/dispatch-session'
import type { TenantId } from '@omne-harness/legal-identity'
import type {
  SessionCreation,
  SessionFailure,
  SessionId,
  SessionWorkPrincipals,
} from '@omne-harness/session-contract'
import { sessionKey, type SessionService } from '@omne-harness/session-cordis-contract/cordis'
import { contextInitialization } from '../../assembly/session-context-initialization.ts'
import {
  definitionMappingsKey,
  mappedDefinitionFor,
  type DefinitionReading,
} from '../agent-adoptions/definition-mappings.ts'
import { madeForPlacing } from '../../unit-handing.ts'
import type { DefaultModels } from '../dispatch/holder.ts'
import { checkedPlace } from '../session-access/place.ts'
import { sessionModesInstallationKey } from '../session-ad03/modes.ts'
import { workPortOf } from '../session-provider/work-port.ts'
import { lastTurnOf, madeFrom, type Turn } from '../tenant-assets/turn.ts'
import { readForkPointOf } from './fork-point.ts'

const OWNER = 'harness-server/dispatch-session'
const absent = (what: string): { failure: SessionFailure } => ({
  failure: { kind: 'unavailable', owner: OWNER, diagnostic: `${what} is not available` },
})
const UNAVAILABLE = { kind: 'unavailable' } as const

/** The route a session of this definition starts on when its dispatch names none: what `creationOf` takes from the same mapping. */
export function defaultModelsOf(
  mappings: () => Pick<DefinitionReading, 'named'> | undefined,
  turnOf: (tenant: TenantId, session: SessionId) => Promise<Turn | null | undefined>,
): DefaultModels {
  return async (tenant, agent, dispatcher) => {
    const reading = mappings()
    const turn = await turnOf(tenant, dispatcher as SessionId)
    if (reading === undefined || turn === undefined) return undefined
    const resolved = await mappedDefinitionFor(
      reading,
      turn === null ? { tenant } : { tenant, turn },
      agent,
    )
    if (resolved === undefined || resolved === 'unavailable') return undefined
    return resolved.initialModelSelection?.name ?? null
  }
}

export type SessionCallPorts = Readonly<{
  /** The system principal of dispatch: it creates sessions, sends inputs and reads their fate. */
  system: unknown
  workPrincipals(): SessionWorkPrincipals<unknown> | undefined
}>

/** The calls of Session as this release makes them: the system principal through the intake caller class,
 * the work principal of the session itself through the maintainer and reader classes. */
export function sessionCallsOf(ctx: Context, ports: SessionCallPorts): SessionCalls {
  const faceOf = (caller: 'intake' | 'maintainer' | 'reader') => {
    const scope = ctx.intercept(sessionKey, { caller })
    return () => scope.get(sessionKey, false) as SessionService | undefined
  }
  const [intake, maintainer, reader] = [faceOf('intake'), faceOf('maintainer'), faceOf('reader')]
  const { system } = ports

  type Issued = Readonly<{ principal: unknown }> | 'none' | 'unavailable'
  async function asSession(tenant: TenantId, session: SessionId): Promise<Issued> {
    const issued = await ports
      .workPrincipals()
      ?.forSession({ actor: 'maintainer', tenant, session })
    if (issued === undefined) return 'unavailable'
    if ('ok' in issued) return { principal: issued.ok }
    return issued.failure.kind === 'denied' ? 'none' : 'unavailable'
  }

  async function creationOf(
    input: Parameters<SessionCalls['create']>[0],
  ): Promise<SessionCreation | undefined> {
    const mappings = ctx.get(definitionMappingsKey)
    if (mappings === undefined) return undefined
    const { tenant } = input
    const from = madeFrom(input.creation.standing.relation)
    const turn = from === null ? null : await lastTurnOf(ctx, tenant, from)
    if (turn === undefined) return undefined
    const asker = turn === null ? { tenant } : { tenant, turn }
    const resolved = await mappedDefinitionFor(mappings, asker, input.creation.agent)
    if (resolved === undefined || resolved === 'unavailable') return undefined
    const { tenantDefaults, ...mapped } = resolved
    const { agent, place, modes, standing } = input.creation
    return {
      ...mapped,
      definition: { name: agent, candidate: resolved.candidate },
      purpose: 'dispatch',
      ...place,
      modes:
        modes === null
          ? { kind: 'tenant-default', source: tenantDefaults }
          : { kind: 'explicit', value: modes },
      ...standing,
    }
  }

  return {
    send: workPortOf(ctx, system).send,
    async create(input): Promise<Called<unknown>> {
      const service = intake()
      const creation = await creationOf(input)
      if (service === undefined) return absent('the Session service')
      if (creation === undefined) return absent(`the definition ${input.creation.agent}`)
      const { tenant, session, operation } = input
      const request = { principal: system, tenant, session, operation, creation }
      const { initialization } = contextInitialization(request)
      const { loopGraph } = input.creation
      return madeForPlacing(ctx, request, () =>
        service.management.create({
          ...request,
          creation: { ...creation, initialization },
          ...(loopGraph === undefined ? {} : { loopGraph }),
        }),
      )
    },
    async fate({ tenant, session, input }) {
      const service = intake()
      if (service === undefined) return absent('the Session service')
      return service.work.readInputFate({ principal: system, tenant, session, input })
    },
    async isThereAfterWritesSent({ tenant, session }) {
      const issued = await ports
        .workPrincipals()
        ?.forSession({ actor: 'maintainer', tenant, session, afterAllWritesSent: true })
      if (issued === undefined) return UNAVAILABLE
      if ('ok' in issued) return { kind: 'read', value: true }
      return issued.failure.kind === 'denied' ? { kind: 'read', value: false } : UNAVAILABLE
    },
    async work({ tenant, session }) {
      const as = await asSession(tenant, session)
      if (as === 'none') return { kind: 'read', value: null }
      const service = maintainer()
      if (as === 'unavailable' || service === undefined) return UNAVAILABLE
      const named = { principal: as.principal, tenant, session, opensAtRest: true }
      const read = await service.work.readWork(named)
      return 'ok' in read ? { kind: 'read', value: read.ok } : UNAVAILABLE
    },
    async modelSelection({ tenant, session }) {
      const as = await asSession(tenant, session)
      const service = maintainer()
      if (typeof as === 'string' || service === undefined) return UNAVAILABLE
      const read = await service.work.readModelSelection({
        principal: as.principal,
        tenant,
        session,
      })
      if ('ok' in read) return { kind: 'read', value: read.ok.selection }
      // A session that has chosen no model yet stands at none: its definition decides.
      return read.failure.kind === 'not-ready' ? { kind: 'read', value: null } : UNAVAILABLE
    },
    async modes({ tenant, session }) {
      const as = await asSession(tenant, session)
      const installation = ctx.get(sessionModesInstallationKey)
      if (typeof as === 'string' || installation === undefined) return UNAVAILABLE
      const read = await installation.readModes({ principal: as.principal, tenant, session })
      return read.kind === 'read' ? { kind: 'read', value: read.modes } : UNAVAILABLE
    },
    async checkPlace({ tenant, session, place, work }) {
      const as = await asSession(tenant, session)
      if (typeof as === 'string') return UNAVAILABLE
      return checkedPlace(ctx, { principal: as.principal, tenant }, place, work)
    },
    async archive({ tenant, session, operation }) {
      const as = await asSession(tenant, session)
      const service = maintainer()
      if (typeof as === 'string' || service === undefined) return absent('the session to archive')
      const access = { principal: as.principal, tenant, session, operation }
      return service.work.control({ ...access, intent: { kind: 'archive' } })
    },
    async cancelRun({ tenant, session, operation, run }) {
      const as = await asSession(tenant, session)
      const service = maintainer()
      if (typeof as === 'string' || service === undefined) return absent('the session to stop')
      const access = { principal: as.principal, tenant, session, operation }
      return service.work.cancelRun({ ...access, run, urgency: 'graceful' })
    },
    async history({ tenant, session, kinds, cursor, pageBytes }) {
      const as = await asSession(tenant, session)
      const service = reader()
      if (typeof as === 'string' || service === undefined)
        return absent('the history of the session')
      const access = { principal: as.principal, tenant, session }
      return cursor === null
        ? service.history.begin({ ...access, kinds, from: null, direction: 'backward', pageBytes })
        : service.history.next({ ...access, cursor })
    },
    async forkPoint({ tenant, session, asking }) {
      const as = await asSession(tenant, session)
      const service = reader()
      if (typeof as === 'string' || service === undefined) return UNAVAILABLE
      const access = { principal: as.principal, tenant, session, asking }
      return readForkPointOf(input => service.history.readForkPoint(input), access)
    },
  }
}
