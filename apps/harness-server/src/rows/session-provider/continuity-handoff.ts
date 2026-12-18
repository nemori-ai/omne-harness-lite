import type { Context } from '@deepseek-ai/cordis'
import { createHash } from 'node:crypto'
import type { AgentExecutionId } from '@omne-harness/agent-contract'
import {
  agentLoopGraphsKey,
  type LoopGraphsService,
} from '@omne-harness/agent-cordis-contract/cordis'
import type { JsonValue } from '@omne-harness/json-text'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { judgeMessage, type Message } from '@omne-harness/message'
import type { ContinuityHandoffPort, HandoffAnswer } from '@omne-harness/session'
import {
  inputSourceName,
  loopSelection,
  originalContent,
  selectedResource,
  type DeclarationChange,
  type InputSourceDeclaration,
  type RoutedInput,
  type SavedModelSelection,
  type SessionCreation,
  type SessionId,
  type SessionOperationId,
  type SessionWorkPrincipals,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import {
  sessionKey,
  sessionWorkPrincipalsKey,
  type SessionService,
} from '@omne-harness/session-cordis-contract/cordis'
import { contextInitialization } from '../../assembly/session-context-initialization.ts'
import {
  definitionMappingsKey,
  mappedDefinitionFor,
} from '../agent-adoptions/definition-mappings.ts'
import { SESSION_CONTINUITY_HANDOFF_COMPONENT } from '../authorization/grants.ts'
import { accessIdentityOfCall } from '../server-entry/identity.ts'
import { sessionModesInstallationKey } from '../session-ad03/modes.ts'
import { lastTurnIn } from '../tenant-assets/turn.ts'

type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>
type LoopChange = Extract<DeclarationChange, { kind: 'loop' }>
type MaintainerAccess = Readonly<{
  principal: unknown
  tenant: TenantId
  session: SessionId
}>

export const SESSION_HANDOFF_SOURCE = 'session.continuity-handoff'
export const SESSION_HANDOFF_SOURCE_DECLARATION: InputSourceDeclaration = Object.freeze({
  name: inputSourceName(SESSION_HANDOFF_SOURCE),
  label: 'Continuity handoff',
  accepts: Object.freeze({
    subject: 'system',
    component: SESSION_CONTINUITY_HANDOFF_COMPONENT,
    screened: false,
  }),
  wake: 'as-requested',
})

const digest = (parts: readonly string[]): string =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex')

function batonValue(
  successor: SessionId,
  operation: SessionOperationId,
  baton: Readonly<{ text: string }>,
  basis: Ordinary['origin'],
): Ordinary | undefined {
  const id = digest(['continuity-baton', successor, operation]).slice(0, 40)
  const judged = judgeMessage({
    id: `msg_${id}`,
    role: 'system_reminder',
    blocks: [
      {
        kind: 'text',
        id: `blk_${id.slice(0, 32)}`,
        visibility: { toHuman: true, toModel: true },
        text: baton.text,
      },
    ],
  })
  if (!('ok' in judged)) return undefined
  return {
    kind: 'ordinary',
    input: `in_${id}` as Ordinary['input'],
    message: judged.ok,
    origin: basis,
    source: inputSourceName(SESSION_HANDOFF_SOURCE),
  }
}

function chainOf(origin: WorkSnapshot): readonly SessionId[] {
  const relation = origin.relation
  const ancestors = relation?.kind === 'handoff' ? (relation.chain ?? [relation.origin]) : []
  return [...ancestors, origin.session]
}

function loopOf(origin: WorkSnapshot): Pick<SessionCreation, 'initialLoop'> {
  const chosen = loopSelection(origin)
  if (chosen.kind === 'none') return {}
  const changed = origin.changes?.findLast((change): change is LoopChange => change.kind === 'loop')
  const basis =
    chosen.kind === 'named' && changed !== undefined && changed.name !== null
      ? changed.authorization
      : origin.creation.initialLoop?.basis
  if (basis === undefined) return {}
  const initialLoop: NonNullable<SessionCreation['initialLoop']> =
    chosen.kind === 'named' ? { name: chosen.name, basis } : { digest: chosen.digest, basis }
  return { initialLoop }
}

function handedExecution(origin: WorkSnapshot): AgentExecutionId | undefined {
  const run =
    origin.handedOffRun ?? (origin.run.kind === 'terminal' ? origin.run.terminal.run : undefined)
  const found = origin.executions?.find(item => item.run === run) ?? origin.executions?.at(-1)
  return found?.execution.execution as AgentExecutionId | undefined
}

async function graphOf(
  ctx: Context,
  actor: unknown,
  tenant: TenantId,
  origin: WorkSnapshot,
  graphDigest: string,
): Promise<JsonValue | undefined> {
  const graphs = ctx.get(agentLoopGraphsKey, false) as LoopGraphsService<unknown> | undefined
  if (graphs === undefined) return undefined
  const execution = handedExecution(origin)
  try {
    const read = await graphs.read({
      principal: actor,
      tenant,
      digest: graphDigest,
      ...(execution === undefined ? {} : { execution }),
    })
    return 'ok' in read ? (read.ok as unknown as JsonValue) : undefined
  } catch {
    return undefined
  }
}

function asReminder(message: Message): Message | undefined {
  if (message.role === 'system_reminder') return message
  const judged = judgeMessage({ id: message.id, role: 'system_reminder', blocks: message.blocks })
  return 'ok' in judged ? judged.ok : undefined
}

async function maintainerOf(
  ctx: Context,
  tenant: TenantId,
  session: SessionId,
): Promise<unknown | undefined> {
  const principals = ctx.get(sessionWorkPrincipalsKey, false) as
    | SessionWorkPrincipals<unknown>
    | undefined
  if (principals === undefined) return undefined
  const issued = await principals.forSession({ actor: 'maintainer', tenant, session })
  return 'ok' in issued ? issued.ok : undefined
}

export function createContinuityHandoffPort(
  ctx: Context,
  options: Readonly<{ system?: unknown }> = {},
): ContinuityHandoffPort {
  const face = (caller: 'intake' | 'maintainer') => () =>
    ctx.intercept(sessionKey, { caller }).get(sessionKey, false) as SessionService | undefined
  const intake = face('intake')
  const maintainer = face('maintainer')

  async function create(
    input: Parameters<ContinuityHandoffPort['create']>[0],
  ): Promise<HandoffAnswer> {
    const service = intake()
    const principal = options.system
    if (service === undefined || principal === undefined) return 'later'
    const { tenant, origin, successor, operation, baton, basis } = input
    const actor = await maintainerOf(ctx, tenant, origin.session)
    const maintenance = maintainer()
    const mappings = ctx.get(definitionMappingsKey)
    const installation = ctx.get(sessionModesInstallationKey)
    if (
      actor === undefined ||
      maintenance === undefined ||
      mappings === undefined ||
      installation === undefined
    )
      return 'later'
    const access: MaintainerAccess = { principal: actor, tenant, session: origin.session }
    const [modesRead, modelRead] = await Promise.all([
      installation.readModes(access),
      maintenance.work.readModelSelection(access).catch(() => undefined),
    ])
    if (modesRead.kind !== 'read') return 'later'
    if (
      modelRead === undefined ||
      ('failure' in modelRead && modelRead.failure.kind !== 'not-ready')
    )
      return 'later'
    const turn = lastTurnIn({ access: { principal: actor, tenant }, work: origin })
    const resolved = await mappedDefinitionFor(
      mappings,
      turn === null ? { tenant } : { tenant, turn },
      origin.definition.name,
    )
    if (resolved === undefined || resolved === 'unavailable') return 'later'
    const selected = selectedResource(origin)
    const { tenantDefaults: _defaults, ...mapped } = resolved
    const chosenModel: SavedModelSelection | undefined =
      'ok' in modelRead ? modelRead.ok.selection : undefined
    const initialModelSelection = chosenModel ?? mapped.initialModelSelection
    const initial = batonValue(successor, operation, baton, basis)
    if (initial === undefined) return 'later'
    const loop = loopOf(origin)
    const graphDigest =
      loop.initialLoop !== undefined && 'digest' in loop.initialLoop
        ? loop.initialLoop.digest
        : undefined
    const loopGraph =
      graphDigest === undefined ? undefined : await graphOf(ctx, actor, tenant, origin, graphDigest)
    if (graphDigest !== undefined && loopGraph === undefined) return 'later'
    const creation: SessionCreation = {
      ...mapped,
      definition: { name: origin.definition.name, candidate: mapped.candidate },
      purpose: 'continuity-handoff',
      workspace: selected?.kind === 'workspace' ? selected.workspace : null,
      workspaceAttachment: selected?.kind === 'workspace' ? selected.attachment : null,
      ...(selected?.kind === 'drb' ? { drb: { drb: selected.drb, basis: selected.basis } } : {}),
      modes: { kind: 'explicit', value: modesRead.modes },
      initial,
      ...(initialModelSelection === undefined ? {} : { initialModelSelection }),
      ...loop,
      ...(origin.attendance === undefined ? {} : { attendance: origin.attendance }),
      relation: { kind: 'handoff', origin: origin.session, basis, chain: chainOf(origin) },
    }
    const request = { principal, tenant, session: successor, operation, creation }
    const { initialization } = contextInitialization(request)
    const answer = await service.management
      .create({
        ...request,
        creation: { ...creation, initialization },
        ...(loopGraph === undefined ? {} : { loopGraph }),
      })
      .catch(() => undefined)
    return answer !== undefined && 'ok' in answer ? 'done' : 'later'
  }

  async function forward(
    input: Parameters<ContinuityHandoffPort['forward']>[0],
  ): Promise<HandoffAnswer> {
    const service = intake()
    if (service === undefined) return 'later'
    const { tenant, successor, operation, value } = input
    const send = async (principal: unknown, forwarded: Ordinary): Promise<HandoffAnswer> => {
      const answer = await service.work
        .accept({ principal, tenant, session: successor, operation, value: forwarded })
        .catch(() => undefined)
      return answer !== undefined && 'ok' in answer ? 'done' : 'later'
    }
    if (value.message.role === 'user' && value.origin.owner === 'login-entry') {
      const tenantText = tenantCodec.encode(tenant)
      if (!tenantText.ok) return 'later'
      const issued = accessIdentityOfCall(ctx).resume(tenantText.value, value.origin.record)
      if (issued.outcome !== 'issued') return 'later'
      return send(issued.principal, { ...value, message: originalContent(value.message) })
    }
    const principal = options.system
    if (principal === undefined) return 'later'
    const message = asReminder(value.message)
    if (message === undefined) return 'later'
    return send(principal, {
      ...value,
      message,
      source: inputSourceName(SESSION_HANDOFF_SOURCE),
    })
  }

  return { create, forward }
}
