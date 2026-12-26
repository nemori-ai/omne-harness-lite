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
import type { ContinuityHandoffPort, CreationAnswer } from '@omne-harness/session'
import {
  CONTINUITY_HANDOFF_PURPOSE,
  carriedFrom,
  deliveryOf,
  forwardOperation,
  inputSourceName,
  lineOf,
  originalContent,
  placeOf,
  sendAlongLine,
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
import { SUCCESSOR_CREATION_BYTES } from '../../reply-limits.ts'
import { contextInitialization } from '../../assembly/session-context-initialization.ts'
import {
  definitionMappingsKey,
  mappedDefinitionFor,
} from '../agent-adoptions/definition-mappings.ts'
import { SESSION_CONTINUITY_HANDOFF_COMPONENT } from '../authorization/grants.ts'
import { accessIdentityOfCall } from '../server-entry/identity.ts'
import { sessionsPortDeps } from '../session-input-sources/port.ts'
import { sessionModesInstallationKey } from '../session-ad03/modes.ts'
import { marksCarriedBy } from '../session-ad03/working-directory.ts'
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
    marks: readonly JsonValue[]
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
    ...(taken.marks.length === 0 ? {} : { carried: taken.marks }),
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
type Late = Extract<CreationAnswer, { kind: 'later' }>
type Request = Parameters<SessionService['management']['create']>[0]

const DONE = Object.freeze({ kind: 'done' })
const ADMISSION = 'sop_admission' as SessionOperationId
const later = (diagnostic: string): Late => ({ kind: 'later', diagnostic })

export function weightOf({ creation }: Pick<Request, 'creation'>): number {
  const { initial: _apart, ...weighed } = creation
  return Buffer.byteLength(JSON.stringify(weighed), 'utf8')
}

export type SuccessorAdmission = (tenant: TenantId, origin: WorkSnapshot) => Promise<boolean>
const admissions = new WeakMap<Context, SuccessorAdmission>()
export const offerSuccessorAdmission = (ctx: Context, admits: SuccessorAdmission): void => {
  admissions.set(ctx.root, admits)
  ctx.effect(() => () => admissions.delete(ctx.root), 'session-provider.successor-admission')
}
export const successorAdmissionOf = (ctx: Context): SuccessorAdmission | undefined =>
  admissions.get(ctx.root)

/** Whether the successor was made before: what it takes along is read anew each time and may differ, and the first one made stands. */
async function isThere(
  ctx: Context,
  maintenance: SessionService | undefined,
  { tenant, origin, successor }: CreateInput,
): Promise<boolean> {
  const principal = await maintainerOf(ctx, tenant, successor)
  if (principal === undefined || maintenance === undefined) return false
  const read = await maintenance.work
    .readWork({ principal, tenant, session: successor, opensAtRest: true })
    .catch(() => undefined)
  if (read === undefined || !('ok' in read)) return false
  const { relation } = read.ok
  const same = lineOf(read.ok) === lineOf(origin)
  return same && relation?.kind === 'handoff' && relation.origin === origin.session
}

export function createContinuityHandoffPort(
  ctx: Context,
  options: Readonly<{ system?: unknown }> = {},
): ContinuityHandoffPort & Readonly<{ admits: SuccessorAdmission }> {
  const acceptance = sessionsPortDeps(ctx)
  const face = (caller: 'intake' | 'maintainer') => () =>
    ctx.intercept(sessionKey, { caller }).get(sessionKey, false) as SessionService | undefined
  const intake = face('intake')
  const maintainer = face('maintainer')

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

  async function requestOf(input: CreateInput): Promise<Request | Late> {
    const { tenant, origin, successor, operation, baton, carried, rests, basis } = input
    const principal = options.system
    if (principal === undefined) return later('the release has no principal that creates it')
    const reads = await originReads(tenant, origin)
    if (reads === null) return later('the modes or the model of the origin cannot be read')
    const marks = await marksCarriedBy(ctx, { principal: reads.actor, tenant }, origin)
    if (marks === null) return later('what the origin keeps for reading only cannot be read')
    const mapped = await definitionOf(reads.actor, tenant, origin)
    if (mapped === null) return later('the definition of the origin cannot be mapped')
    const graph = await graphFor(reads.actor, input)
    if (graph === null) return later('the graph of its loop cannot be read')
    const initial = batonValue(successor, operation, baton, basis)
    if (initial === undefined) return later('the baton makes no message')
    const creation = successorCreation(origin, mapped, {
      modes: reads.modes,
      model: reads.model ?? mapped.initialModelSelection,
      initial: rests ? { ...initial, wake: false } : initial,
      carried,
      marks,
      basis,
    })
    const request = { principal, tenant, session: successor, operation, creation }
    const { initialization } = contextInitialization(request)
    return { ...request, creation: { ...creation, initialization }, ...graph }
  }

  const create: ContinuityHandoffPort['create'] = async input => {
    const service = intake()
    if (service === undefined) return later('Session is not there')
    const request = await requestOf(input)
    if ('kind' in request) return request
    const answer = await service.management.create(request)
    if ('ok' in answer || (await isThere(ctx, maintainer(), input))) return DONE
    return later(`the creation was refused: ${answer.failure.kind}`)
  }

  const admits: SuccessorAdmission = async (tenant, origin) => {
    const request = await requestOf({
      tenant,
      origin,
      successor: origin.session,
      operation: ADMISSION,
      baton: { text: 'admission', archive: origin.session, originChain: [], diagnostic: '' },
      carried: carriedFrom(origin) ?? {},
      rests: false,
      basis: origin.source,
    }).catch(() => later('the origin cannot be read'))
    return !('kind' in request) && weightOf(request) <= SUCCESSOR_CREATION_BYTES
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

  const forward: ContinuityHandoffPort['forward'] = async ({ tenant, successor, value, rests }) => {
    const accept = acceptance.accept()
    if (accept === undefined) return later('Session is not there')
    const spoken = value.message.role === 'user' && value.origin.owner === 'login-entry'
    if (!spoken && options.system === undefined)
      return later('the release has no principal that sends it on')
    const forwarded = spoken ? personForwarded(tenant, value) : systemForwarded(value)
    if (forwarded === null)
      return { kind: 'refused', reason: spoken ? 'denied' : 'invalid', detail: 'not sent on' }
    const sent = rests ? { ...forwarded.value, wake: false } : forwarded.value
    const answer = await sendAlongLine(successor, session =>
      accept({
        principal: forwarded.principal,
        tenant,
        session,
        operation: forwardOperation(session, value.input),
        value: sent,
      }),
    )
    return deliveryOf(answer)
  }

  return { create, forward, admits }
}
