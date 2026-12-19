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

export function chainOf(origin: WorkSnapshot): readonly SessionId[] {
  const relation = origin.relation
  const ancestors = relation?.kind === 'handoff' ? (relation.chain ?? [relation.origin]) : []
  return [...ancestors, origin.session]
}

export function loopOf(origin: WorkSnapshot): Pick<SessionCreation, 'initialLoop'> {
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

/** The creation of a successor: the origin's definition, place, modes, model, loop and attendance, related to it. */
export function successorCreation(
  origin: WorkSnapshot,
  mapped: Mapped,
  taken: Readonly<{
    modes: Extract<SessionCreation['modes'], { kind: 'explicit' }>['value']
    model: SavedModelSelection | undefined
    initial: Ordinary
    loop: Pick<SessionCreation, 'initialLoop'>
    basis: Ordinary['origin']
  }>,
): SessionCreation {
  return {
    ...mapped,
    definition: { name: origin.definition.name, candidate: mapped.candidate },
    purpose: 'continuity-handoff',
    ...placeOf(origin),
    modes: { kind: 'explicit', value: taken.modes },
    initial: taken.initial,
    ...(taken.model === undefined ? {} : { initialModelSelection: taken.model }),
    ...taken.loop,
    ...(origin.attendance === undefined ? {} : { attendance: origin.attendance }),
    relation: {
      kind: 'handoff',
      origin: origin.session,
      basis: taken.basis,
      chain: chainOf(origin),
    },
  }
}

export function createContinuityHandoffPort(
  ctx: Context,
  options: Readonly<{ system?: unknown }> = {},
): ContinuityHandoffPort {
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

  /** The loop the successor runs and, for a loop named by its digest, the graph it reads; null when unreadable. */
  async function loopFor(actor: unknown, tenant: TenantId, origin: WorkSnapshot) {
    const loop = loopOf(origin)
    const digestOf = loop.initialLoop !== undefined && 'digest' in loop.initialLoop
    if (!digestOf) return { loop, graph: undefined }
    const graph = await graphOf(ctx, actor, tenant, origin, loop.initialLoop.digest)
    return graph === undefined ? null : { loop, graph }
  }

  async function partsOf(actor: unknown, input: Parameters<ContinuityHandoffPort['create']>[0]) {
    const { tenant, origin, successor, operation, baton, basis } = input
    const mapped = await definitionOf(actor, tenant, origin)
    const initial = batonValue(successor, operation, baton, basis)
    const looped = await loopFor(actor, tenant, origin)
    return mapped === null || initial === undefined || looped === null
      ? null
      : { mapped, initial, looped }
  }

  async function create(
    input: Parameters<ContinuityHandoffPort['create']>[0],
  ): Promise<HandoffAnswer> {
    const service = intake()
    const principal = options.system
    if (service === undefined || principal === undefined) return 'later'
    const { tenant, origin, successor, operation, basis } = input
    const reads = await originReads(tenant, origin)
    if (reads === null) return 'later'
    const parts = await partsOf(reads.actor, input)
    if (parts === null) return 'later'
    const { mapped, initial, looped } = parts
    const creation = successorCreation(origin, mapped, {
      modes: reads.modes,
      model: reads.model ?? mapped.initialModelSelection,
      initial,
      loop: looped.loop,
      basis,
    })
    const request = { principal, tenant, session: successor, operation, creation }
    const { initialization } = contextInitialization(request)
    const answer = await service.management
      .create({
        ...request,
        creation: { ...creation, initialization },
        ...(looped.graph === undefined ? {} : { loopGraph: looped.graph }),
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
      return doneIf(answer)
    }
    const spoken = value.message.role === 'user' && value.origin.owner === 'login-entry'
    const forwarded = spoken ? personForwarded(tenant, value) : systemForwarded(value)
    return forwarded === null ? 'later' : send(forwarded.principal, forwarded.value)
  }

  return { create, forward }
}
