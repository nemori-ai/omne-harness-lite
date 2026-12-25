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
  CONTINUITY_HANDOFF_PURPOSE,
  forwardOperation,
  inputSourceName,
  lineOf,
  originalContent,
  selectedResource,
  type CarriedState,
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
import { acceptAlong, sessionsPortDeps } from '../session-input-sources/port.ts'
import { sessionModesInstallationKey } from '../session-ad03/modes.ts'
import { lastTurnIn } from '../tenant-assets/turn.ts'

type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>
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

export function chainOf(origin: WorkSnapshot): readonly SessionId[] {
  const relation = origin.relation
  const ancestors = relation?.kind === 'handoff' ? (relation.chain ?? [relation.origin]) : []
  return [...ancestors, origin.session]
}

export function handedExecution(origin: WorkSnapshot): AgentExecutionId | undefined {
  const run =
    origin.handedOffRun ?? (origin.run.kind === 'terminal' ? origin.run.terminal.run : undefined)
  const found = origin.executions?.find(item => item.run === run) ?? origin.executions?.at(-1)
  return found?.execution.execution as AgentExecutionId | undefined
}

export async function graphOf(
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

export function asReminder(message: Message): Message | undefined {
  if (message.role === 'system_reminder') return message
  const judged = judgeMessage({ id: message.id, role: 'system_reminder', blocks: message.blocks })
  return 'ok' in judged ? judged.ok : undefined
}

async function selectionOf(maintenance: SessionService, access: MaintainerAccess) {
  const read = await maintenance.work.readModelSelection(access).catch(() => undefined)
  if (read === undefined || ('failure' in read && read.failure.kind !== 'not-ready')) return null
  return { selection: 'ok' in read ? read.ok.selection : undefined }
}

const doneIf = (answer: object | undefined): HandoffAnswer =>
  answer !== undefined && 'ok' in answer ? 'done' : 'later'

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

export function placeOf(
  origin: WorkSnapshot,
): Pick<SessionCreation, 'workspace' | 'workspaceAttachment' | 'drb'> {
  const selected = selectedResource(origin)
  if (selected?.kind === 'drb')
    return {
      workspace: null,
      workspaceAttachment: null,
      drb: { drb: selected.drb, basis: selected.basis },
    }
  if (selected?.kind === 'workspace')
    return { workspace: selected.workspace, workspaceAttachment: selected.attachment }
  return { workspace: null, workspaceAttachment: null }
}

type Mapped = Omit<
  Exclude<Awaited<ReturnType<typeof mappedDefinitionFor>>, undefined | 'unavailable'>,
  'tenantDefaults'
>

/** The creation of a successor: on the line of the origin, with its definition, place, modes, model, loop and attendance, and what goes along. */
export function successorCreation(
  origin: WorkSnapshot,
  mapped: Mapped,
  taken: Readonly<{
    modes: Extract<SessionCreation['modes'], { kind: 'explicit' }>['value']
    model: SavedModelSelection | undefined
    initial: Ordinary
    carried: CarriedState
    basis: Ordinary['origin']
  }>,
): SessionCreation {
  return {
    ...mapped,
    ...taken.carried,
    line: lineOf(origin),
    definition: { name: origin.definition.name, candidate: mapped.candidate },
    purpose: CONTINUITY_HANDOFF_PURPOSE,
    ...placeOf(origin),
    modes: { kind: 'explicit', value: taken.modes },
    initial: taken.initial,
    ...(taken.model === undefined ? {} : { initialModelSelection: taken.model }),
    ...(origin.attendance === undefined ? {} : { attendance: origin.attendance }),
    relation: {
      kind: 'handoff',
      origin: origin.session,
      basis: taken.basis,
      chain: chainOf(origin),
    },
  }
}

type CreateInput = Parameters<ContinuityHandoffPort['create']>[0]

export function createContinuityHandoffPort(
  ctx: Context,
  options: Readonly<{ system?: unknown }> = {},
): ContinuityHandoffPort {
  const acceptance = sessionsPortDeps(ctx)
  const face = (caller: 'intake' | 'maintainer') => () =>
    ctx.intercept(sessionKey, { caller }).get(sessionKey, false) as SessionService | undefined
  const intake = face('intake')
  const maintainer = face('maintainer')

  /** What the successor takes over from the origin: who acts for it, its modes and its model selection. */
  async function originReads(tenant: TenantId, origin: WorkSnapshot) {
    const actor = await maintainerOf(ctx, tenant, origin.session)
    const maintenance = maintainer()
    const installation = ctx.get(sessionModesInstallationKey)
    if (actor === undefined || maintenance === undefined || installation === undefined) return null
    const access: MaintainerAccess = { principal: actor, tenant, session: origin.session }
    const [modesRead, model] = await Promise.all([
      installation.readModes(access),
      selectionOf(maintenance, access),
    ])
    if (modesRead.kind !== 'read' || model === null) return null
    return { actor, modes: modesRead.modes, model: model.selection }
  }

  /** The definition the successor starts from: the origin's, mapped for the tenant at its last turn. */
  async function definitionOf(actor: unknown, tenant: TenantId, origin: WorkSnapshot) {
    const mappings = ctx.get(definitionMappingsKey)
    if (mappings === undefined) return null
    const turn = lastTurnIn({ access: { principal: actor, tenant }, work: origin })
    const resolved = await mappedDefinitionFor(
      mappings,
      turn === null ? { tenant } : { tenant, turn },
      origin.definition.name,
    )
    if (resolved === undefined || resolved === 'unavailable') return null
    const { tenantDefaults: _defaults, ...mapped } = resolved
    return mapped
  }

  /** The graph the successor reads, for a loop that goes along by its digest; null when unreadable. */
  async function graphFor(
    actor: unknown,
    { tenant, origin, carried: { initialLoop: loop } }: CreateInput,
  ): Promise<Readonly<{ loopGraph?: JsonValue }> | null> {
    if (loop === undefined || !('digest' in loop)) return {}
    const loopGraph = await graphOf(ctx, actor, tenant, origin, loop.digest)
    return loopGraph === undefined ? null : { loopGraph }
  }

  async function partsOf(actor: unknown, input: CreateInput) {
    const { tenant, origin, successor, operation, baton, basis } = input
    const mapped = await definitionOf(actor, tenant, origin)
    const initial = batonValue(successor, operation, baton, basis)
    const graph = await graphFor(actor, input)
    return mapped === null || initial === undefined || graph === null
      ? null
      : { mapped, initial, graph }
  }

  const create: ContinuityHandoffPort['create'] = async input => {
    const service = intake()
    const principal = options.system
    if (service === undefined || principal === undefined) return 'later'
    const { tenant, origin, successor, operation, carried, basis } = input
    const reads = await originReads(tenant, origin)
    if (reads === null) return 'later'
    const parts = await partsOf(reads.actor, input)
    if (parts === null) return 'later'
    const { mapped, initial, graph } = parts
    const creation = successorCreation(origin, mapped, {
      modes: reads.modes,
      model: reads.model ?? mapped.initialModelSelection,
      initial,
      carried,
      basis,
    })
    const request = { principal, tenant, session: successor, operation, creation }
    const { initialization } = contextInitialization(request)
    const answer = await service.management
      .create({
        ...request,
        creation: { ...creation, initialization },
        ...graph,
      })
      .catch(() => undefined)
    return doneIf(answer)
  }

  /** A person's input goes on under the login it came in with, its content as the person wrote it. */
  function personForwarded(tenant: TenantId, value: Ordinary) {
    const tenantText = tenantCodec.encode(tenant)
    if (!tenantText.ok) return null
    const issued = accessIdentityOfCall(ctx).resume(tenantText.value, value.origin.record)
    if (issued.outcome !== 'issued') return null
    return {
      principal: issued.principal,
      value: { ...value, message: originalContent(value.message) },
    }
  }

  /** Any other input goes on from the system, as a reminder from the handoff source. */
  function systemForwarded(value: Ordinary) {
    const message = asReminder(value.message)
    if (options.system === undefined || message === undefined) return null
    const source = inputSourceName(SESSION_HANDOFF_SOURCE)
    return { principal: options.system, value: { ...value, message, source } }
  }

  const forward: ContinuityHandoffPort['forward'] = async ({ tenant, successor, value }) => {
    const accept = acceptance.accept()
    const spoken = value.message.role === 'user' && value.origin.owner === 'login-entry'
    const forwarded = spoken ? personForwarded(tenant, value) : systemForwarded(value)
    if (accept === undefined || forwarded === null) return 'later'
    const answer = await acceptAlong(accept, successor, session => ({
      ...forwarded,
      tenant,
      session,
      operation: forwardOperation(session, value.input),
    })).catch(() => undefined)
    return doneIf(answer)
  }

  return { create, forward }
}
