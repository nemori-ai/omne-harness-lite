import type { Context } from '@deepseek-ai/cordis'
import type { BriefShows } from '@omne-harness/im-contract'
import type { OpensTalk } from '@omne-harness/im-session'
import type { TenantId } from '@omne-harness/legal-identity'
import type { SessionCreation, SessionFailure, SessionPlace } from '@omne-harness/session-contract'
import { sessionKey, type SessionService } from '@omne-harness/session-cordis-contract/cordis'
import type { AgentNow, ImHost } from './host.ts'

/** The Agent definition colleagues are answered by. */
export const REPLY_AGENT = 'im-reply'
const PURPOSE = 'im-reply'
const NOWHERE: SessionPlace = Object.freeze({ workspace: null, workspaceAttachment: null })

/** What the conversation that answers in the name of the person is made with. It asks before it speaks whatever the deployment lets others skip, somebody attends it so that it can ask, and its place is sealed: it reads what the brief shows and nothing else. */
export function replyCreation(
  { mapped, modes }: AgentNow,
  { title, place }: Readonly<{ title: string; place: SessionPlace }>,
): SessionCreation | undefined {
  if (modes === undefined) return undefined
  return {
    ...mapped,
    definition: { name: REPLY_AGENT, candidate: mapped.candidate },
    purpose: PURPOSE,
    ...place,
    sealed: true,
    modes: {
      kind: 'explicit',
      value: { ...modes, permission: 'auto_permission', collaboration: 'co-work' },
    },
    initial: null,
    attendance: 'attended',
    ...(title === '' ? {} : { title }),
  }
}

const REFUSED = new Set<SessionFailure['kind']>(['invalid', 'denied', 'unsupported'])

/** Opens it as the system component of the IM. Asked again, the same one is there. */
export function createOpens(
  ctx: Context,
  host: Pick<ImHost, 'system' | 'agentNow' | 'initialization' | 'actingFor' | 'placeShown'>,
): OpensTalk {
  const intake = ctx.intercept(sessionKey, { caller: 'intake' })
  const logger = ctx.logger('im')
  const shown = async (tenant: TenantId, shows: BriefShows) => {
    const principal = host.actingFor(ctx, tenant)
    return principal === undefined
      ? ({ kind: 'unavailable' } as const)
      : host.placeShown(ctx, { principal, tenant, shows })
  }
  return async ({ tenant, session, operation, title, shows }) => {
    const service = intake.get(sessionKey, false) as SessionService | undefined
    const principal = host.system(ctx)
    const agent = await host.agentNow(ctx, tenant, REPLY_AGENT)
    const place =
      shows === null ? ({ kind: 'read', value: NOWHERE } as const) : await shown(tenant, shows)
    if (place.kind === 'refused') {
      logger.warn('no conversation to answer from was opened: what it is to show cannot be used')
      return 'refused'
    }
    if (service === undefined || agent === undefined || place.kind !== 'read') return 'unknown'
    const creation = replyCreation(agent, { title, place: place.value })
    if (creation === undefined) return 'unknown'
    const request = { principal, tenant, session, operation, creation }
    const initialization = host.initialization(request)
    const made = await service.management.create({
      ...request,
      creation: { ...creation, initialization },
    })
    // The session is named by the request: one that is there already was made by it.
    if ('ok' in made || made.failure.kind === 'conflict') return 'open'
    const { failure } = made
    const why = 'field' in failure ? `${failure.kind}: ${failure.field}` : failure.kind
    logger.warn('no conversation to answer from was opened: %s', why)
    return REFUSED.has(failure.kind) ? 'refused' : 'unknown'
  }
}
