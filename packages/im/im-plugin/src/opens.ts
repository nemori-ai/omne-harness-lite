import type { Context } from '@deepseek-ai/cordis'
import type { OpensTalk } from '@omne-harness/im-session'
import {
  parsePlace,
  type SessionCreation,
  type SessionFailure,
  type SessionPlace,
} from '@omne-harness/session-contract'
import { sessionKey, type SessionService } from '@omne-harness/session-cordis-contract/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { imSettings, workAgentOf } from './settings.ts'
import type { AgentNow, ImHost } from './host.ts'

export const REPLY_AGENT = 'im-reply'
/** The one that makes things for colleagues where the person named none; not there, the one the deployment starts with does. */
export const WORK_AGENT = 'work'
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
    purpose: REPLY_AGENT,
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

/** What the conversation that makes something for a colleague is made with. What is wanted is not what the person said, so it asks wherever a colleague would have to be trusted, whatever the deployment lets others skip. It works in a copy of the one workspace of the note, or in that itself where the person chose so, and somebody attends it. */
export function jobCreation(
  { mapped, modes }: AgentNow,
  { name, title, place }: Readonly<{ name: string; title: string; place: SessionPlace }>,
): SessionCreation | undefined {
  if (modes === undefined) return undefined
  return {
    ...mapped,
    definition: { name, candidate: mapped.candidate },
    purpose: 'im-job',
    ...place,
    modes: {
      kind: 'explicit',
      value: { ...modes, permission: 'auto_permission', collaboration: 'co-work' },
    },
    initial: null,
    attendance: 'attended',
    ...(title === '' ? {} : { title }),
  }
}

const HELD = '要先交给你看：你放行「把做好的交给同事」之后，才合进来'

const REFUSED = new Set<SessionFailure['kind']>(['invalid', 'denied', 'unsupported'])

/** Opens it as the system component of the IM. Asked again, the same one is there. */
export function createOpens(
  ctx: Context,
  host: Pick<
    ImHost,
    'system' | 'agentNow' | 'initialization' | 'settingBasis' | 'defaultAgent' | 'copies'
  >,
): OpensTalk {
  const intake = ctx.intercept(sessionKey, { caller: 'intake' })
  const logger = ctx.logger('im')
  const refused = (why: string) => {
    logger.warn('no conversation to answer from was opened: %s', why)
    return 'refused' as const
  }
  /** Who makes it: the one the person named, or `work`, or the one the deployment starts with. */
  async function maker(tenant: TenantId) {
    const text = tenantCodec.encode(tenant)
    const basis = text.ok ? await host.settingBasis(ctx, text.value, imSettings) : null
    const names = [workAgentOf(basis) ?? WORK_AGENT, WORK_AGENT, host.defaultAgent(ctx)]
    for (const name of new Set(names)) {
      const agent = name === undefined ? undefined : await host.agentNow(ctx, tenant, name)
      if (name !== undefined && agent !== undefined) return { name, agent }
    }
    return undefined
  }
  async function creationOf(
    what: 'reply' | 'job',
    tenant: TenantId,
    at: Readonly<{ title: string; place: SessionPlace }>,
  ): Promise<SessionCreation | undefined> {
    if (what === 'job') {
      const made = await maker(tenant)
      return made && jobCreation(made.agent, { ...at, name: made.name })
    }
    const agent = await host.agentNow(ctx, tenant, REPLY_AGENT)
    return agent && replyCreation(agent, at)
  }
  return async ({ tenant, session, operation, title, shows, what, isApart }) => {
    const service = intake.get(sessionKey, false) as SessionService | undefined
    const principal = host.system(ctx)
    if (service === undefined) return 'unknown'
    const shown = shows === null ? NOWHERE : parsePlace(shows.place)
    if (shown === null) return refused('what is shown there does not say where it is')
    let place = shown
    if (isApart && shows !== null) {
      const { workspace, instance } = shows
      const of = { tenant, session, operation, name: title, workspace, instance, held: HELD }
      const laid = await host.copies(ctx).lay(of)
      if (laid.kind === 'unknown') return 'unknown'
      if (laid.kind === 'barred') {
        logger.warn('nothing is made for a colleague, for no copy could be laid: %s', laid.said)
        return laid.why
      }
      ;({ place } = laid)
    }
    const creation = await creationOf(what, tenant, { title, place })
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
    if (!REFUSED.has(failure.kind)) return 'unknown'
    return refused('field' in failure ? `${failure.kind}: ${failure.field}` : failure.kind)
  }
}
