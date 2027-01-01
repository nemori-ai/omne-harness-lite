import {
  DecisionRequestSchema,
  InvalidateWaitSchema,
  OperationRefSchema,
  OriginSchema,
  ReceiverGenerationSchema,
  RegisterRequestSchema,
  byReplyKind,
  encodeFormSecretRef,
  type CommandResult,
  type Decision,
  type DecisionRequest,
  type InvalidateWait,
  type OperationInspection,
  type RegisterRequest,
} from '@omne-harness/human-intervention'
import {
  hitlCommandBinding,
  IndependentCommandSchema,
  type IndependentCommand,
} from '@omne-harness/human-intervention-local'
import {
  decisionWaitOf,
  hitlBackgroundWait,
  hitlDecisionWait,
} from '@omne-harness/human-intervention-tool'
import { standingPrincipalRef } from '@omne-harness/identity'
import { readJsonText } from '@omne-harness/json-text'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { standingOf, type SessionId, type WorkSnapshot } from '@omne-harness/session-contract'
import { commitAnswer, requestIsRefused, type CommitResultV2 } from '@omne-harness/sql-contract'
import { canonicalDigest } from '@omne-harness/tool'
import { TOOL_FORWARDING_OWNER } from '@omne-harness/tool-host-local'
import type { ActingForTenantPrincipal } from '@omne-harness/identity'
import {
  secretReference,
  type DecisionValue,
  type DurableEvidence,
  type Reply,
  type ToolAvailability,
  type ToolCallId,
  type ToolFailure,
  type ToolOperationId,
  type ToolWaitId,
} from '@omne-harness/tool-contract'
import type {
  ExternalOperationResolution,
  ToolDecisionBridge,
  ToolRecovery,
} from '@omne-harness/tool-contract/provider'
import { ASKS_A_PERSON, PERSON_CALL_CONSUMER } from '../tool-runtime/person-call.ts'
import { sessionWorkOf } from '../tool-runtime/session-work.ts'
import { HITL_DESTINATION, type TenantHitl, type ToolHitlHost } from './host.ts'
import type { HitlAudience } from './holder.ts'

export const TOOL_HITL_OWNER = '@omne-harness/harness-server/tool-hitl'
const BRIDGE_ADOPTION = `${TOOL_HITL_OWNER}/ask/1`
const RECEIVER_INSTANCE = 'harness-server'
const UNBOUND_GENERATION = '0'
const ANSWER_LIMITS = {
  maxBytes: 4_194_304,
  maxDepth: 8,
  maxItems: 64,
  maxMembers: 8,
  maxStringLength: 65_536,
  maxNumberLength: 32,
}

type Recovery = Pick<ToolRecovery, 'request' | 'waits' | 'waitRequest' | 'tasks'>

export type ToolHitlBridgeInput = Readonly<{
  host: () => ToolHitlHost | null
  audience: () => HitlAudience | undefined
  registrar: (tenant: TenantId) => ActingForTenantPrincipal | undefined
  recoveryOf: (
    input: Readonly<{ principal: unknown; tenant: TenantId; call: ToolCallId }>,
  ) => Reply<Recovery>
  readWork: (
    input: Readonly<{ tenant: TenantId; session: SessionId }>,
  ) => Promise<Outcome<WorkSnapshot, Readonly<{ kind: string }>> | undefined>
}>

const unavailable = (diagnostic: string): Outcome<never, ToolFailure> =>
  fail({ kind: 'unavailable', dependency: TOOL_HITL_OWNER, diagnostic })
const invalid = (field: string, reason: string): Outcome<never, ToolFailure> =>
  fail({ kind: 'invalid', field, reason })

function operationId(call: ToolCallId, wait: ToolWaitId, step: string): string {
  return `tool-wait/${canonicalDigest([call, wait]).replace(/^sha256:/, '')}/${step}`
}

export function runOf(work: WorkSnapshot, execution: string): string | undefined {
  if (work.run.kind === 'active' && work.run.execution.execution === execution) return work.run.run
  return work.executions?.find(item => item.execution.execution === execution)?.run
}

function questionsOf(original: string): Questions | undefined {
  let value: unknown
  try {
    value = JSON.parse(original)
  } catch {
    return undefined
  }
  const parsed = DecisionRequestSchema.safeParse(value)
  return parsed.success ? parsed.data.questions : undefined
}

type Registration = Readonly<{
  at: Extract<TenantHitl, { kind: 'ready' }>['tenant']
  principal: ActingForTenantPrincipal
  prepare: Extract<IndependentCommand, { kind: 'prepare' }>
  register: RegisterRequest
}>

function evidenceOf(
  registered: Extract<CommandResult<'registerRequest'>, { kind: 'registered' }>,
): DurableEvidence {
  const { requestRef, revision, cards } = registered
  return {
    owner: TOOL_HITL_OWNER,
    record: `hitl-request/${requestRef.requestId}`,
    revision,
    digest: canonicalDigest({ requestRef, revision, cards }),
  }
}

type Registered = Extract<CommandResult<'registerRequest'>, { kind: 'registered' }>
type Decided = Readonly<{ cardId: string; decision: Decision }>

function toolWaitRef(wait: ToolWaitId) {
  return { owner: 'tool', waitId: wait, incarnation: '1', destination: HITL_DESTINATION } as const
}

function batchEvidence(registered: Registered, batch: readonly Decided[]): DurableEvidence {
  const { requestRef } = registered
  return {
    owner: TOOL_HITL_OWNER,
    record: `hitl-decisions/${requestRef.requestId}`,
    revision: '1',
    digest: canonicalDigest({ requestRef, decisions: batch.map(item => item.decision.ref) }),
  }
}

/** The name under which a token of a form's secret value says who resolves it. */
export const FORM_SECRET_KEEPER = 'human-intervention'

// The tool gets the token here, where the card and the submission that made the decision are both known.
function secretToken({ card, submission }: Decision['ref'], field: string) {
  const body = encodeFormSecretRef({ card, field, submission: submission.operationId })
  return secretReference({ keeper: FORM_SECRET_KEEPER, body })
}

function decisionOf(batch: readonly Decided[]): Outcome<DecisionValue, ToolFailure> {
  if (batch.every(item => item.decision.reply.kind === 'decline'))
    return succeed({ kind: 'no-answer' })
  const answers = batch.map(({ cardId, decision: { ref, reply } }) =>
    byReplyKind<Readonly<Record<string, unknown>>>(reply, {
      selection: chosen => ({ cardId, kind: 'selection', optionId: chosen.optionId }),
      text: written => ({ cardId, kind: 'text', text: written.text }),
      decline: () => ({ cardId, kind: 'no-answer' }),
      form: ({ fields, remember }) => ({
        cardId,
        kind: 'form',
        fields: fields.map(({ name, value }) => ({
          name,
          value:
            value.kind === 'secret' ? { kind: 'secret', reference: secretToken(ref, name) } : value,
        })),
        remember,
      }),
    }),
  )
  const tree = readJsonText(JSON.stringify({ answers }), ANSWER_LIMITS)
  if (tree.kind !== 'ok')
    return invalid('decision', `the answers do not form a JSON tree: ${tree.kind}`)
  return succeed({ kind: 'answer', value: tree.value })
}

type Access = Readonly<{ principal: unknown; tenant: TenantId; call: ToolCallId }>
type FindWait = (recovery: Pick<ToolRecovery, 'waits' | 'tasks'>) => ToolWaitId | undefined

type Questions = DecisionRequest['questions']
type AskIntent = Extract<Recovery['waits'][number]['intent'], { kind: 'ask' }>

const contractOf = ({ schemas }: AskIntent) => decisionWaitOf(schemas.contract)

function keptQuestions(
  fixed: Recovery,
  wait: ToolWaitId,
  intent: AskIntent,
  request: DurableEvidence | null,
): Outcome<Questions, ToolFailure> {
  if (contractOf(intent) === undefined)
    return invalid('wait', 'the wait is not a decision wait of human intervention')
  if (request !== null && canonicalDigest(intent.request) !== canonicalDigest(request))
    return invalid('request', 'the request is not the request of the wait')
  const kept = fixed.waitRequest
  if (kept === null || kept.wait !== wait) return invalid('request', 'the wait request is not kept')
  if (canonicalDigest(kept.request) !== intent.request.digest)
    return invalid('request', 'the kept request is not the request of the wait')
  const questions = questionsOf(kept.request)
  return questions === undefined
    ? invalid('request', 'the kept request is not a decision request')
    : succeed(questions)
}

/** That a card may be answered outside counts only where the tool came with the deployment. */
const saidOutside = (questions: Questions, tool: ToolAvailability): Questions =>
  tool.kind === 'available' && tool.layer.kind === 'official'
    ? questions
    : questions.map(question => {
        if (question.kind !== 'question') return question
        const { answerableOutside: _said, ...rest } = question
        return rest
      })

async function keptCards(
  input: ToolHitlBridgeInput,
  access: Access,
  find: FindWait,
  request: DurableEvidence | null,
): Promise<
  Outcome<
    Readonly<{
      fixed: Recovery
      outlivesRun: boolean
      cards: { wait: ToolWaitId; questions: Questions; tool: string }
    }>,
    ToolFailure
  >
> {
  const fixed = await input.recoveryOf(access)
  if ('failure' in fixed) return fixed
  const wait = find(fixed.ok)
  const intent = fixed.ok.waits.find(record => record.intent.wait === wait)?.intent
  if (wait === undefined || intent?.kind !== 'ask')
    return invalid('wait', 'no wait of the call asks a person')
  const questions = keptQuestions(fixed.ok, wait, intent, request)
  if ('failure' in questions) return questions
  const { availability } = fixed.ok.request
  const tool = availability.definition.name
  const outlivesRun = contractOf(intent) === 'background'
  return succeed({
    fixed: fixed.ok,
    outlivesRun,
    cards: { wait, questions: saidOutside(questions.ok, availability), tool },
  })
}

// A call that Tools forwarded, or one that waits in the background, outlives the turn that started it: its card is the session's, answerable after that Run ends.
async function located(
  input: ToolHitlBridgeInput,
  access: Access,
  { consumer }: Recovery['request'],
  outlivesRun: boolean,
): Promise<Outcome<Readonly<{ session: SessionId; run?: string }>, ToolFailure>> {
  // A person's call has no session to hang a card on, and the person is not waiting there: it is not done now.
  if (consumer.owner === PERSON_CALL_CONSUMER.owner)
    return fail({ kind: 'unsupported', adoption: hitlDecisionWait.adoption, reason: ASKS_A_PERSON })
  if (outlivesRun) return attendedSession(input, access)
  if (consumer.owner !== TOOL_FORWARDING_OWNER) return sessionRun(input, access, consumer.work)
  const work = sessionWorkOf(access.principal, access.tenant)
  return work === undefined
    ? fail({ kind: 'denied', action: 'tool-decisions' })
    : succeed({ session: work.session as SessionId })
}

type Work = Readonly<{ session: SessionId; snapshot: WorkSnapshot }>
async function workOf(
  input: ToolHitlBridgeInput,
  access: Access,
): Promise<Outcome<Work, ToolFailure>> {
  const work = sessionWorkOf(access.principal, access.tenant)
  if (work === undefined) return fail({ kind: 'denied', action: 'tool-decisions' })
  const session = work.session as SessionId
  const read = await input.readWork({ tenant: access.tenant, session })
  if (read === undefined) return unavailable('the session is not readable')
  if ('failure' in read) return unavailable(`the session read answered ${read.failure.kind}`)
  return succeed({ session, snapshot: read.ok })
}

async function attendedSession(
  input: ToolHitlBridgeInput,
  access: Access,
): Promise<Outcome<Readonly<{ session: SessionId }>, ToolFailure>> {
  const work = await workOf(input, access)
  if ('failure' in work) return work
  const { session, snapshot } = work.ok
  return standingOf(snapshot).attendance === 'attended'
    ? succeed({ session })
    : fail({
        kind: 'unsupported',
        adoption: hitlBackgroundWait.adoption,
        reason: 'nobody attends this session',
      })
}

async function sessionRun(
  input: ToolHitlBridgeInput,
  access: Access,
  execution: string,
): Promise<Outcome<Readonly<{ session: SessionId; run: string }>, ToolFailure>> {
  const work = await workOf(input, access)
  if ('failure' in work) return work
  const { session, snapshot } = work.ok
  const run = runOf(snapshot, execution)
  return run === undefined
    ? invalid('consumer', 'the call belongs to no run of its session')
    : succeed({ session, run })
}

type Commands = Readonly<{
  prepare: Extract<IndependentCommand, { kind: 'prepare' }>
  register: RegisterRequest
}>

function commandsOf(
  facts: Readonly<{
    access: Access
    tenantText: string
    wait: ToolWaitId
    questions: Questions
    tool: string
    session: SessionId
    run?: string
    actorRef: string
    audience: HitlAudience
  }>,
): Outcome<Commands, ToolFailure> {
  const { access, tenantText, wait, actorRef } = facts
  const operationOf = (step: 'prepare' | 'register') =>
    OperationRefSchema.safeParse({
      tenantRef: tenantText,
      actorRef,
      operationId: operationId(access.call, wait, step),
    })
  const origin = OriginSchema.safeParse({
    kind: 'tool',
    originRef: access.call,
    wait: toolWaitRef(wait),
    positionRef: wait,
    adoptionRef: BRIDGE_ADOPTION,
    toolCallRef: access.call,
    sessionRef: facts.session,
    ...(facts.run === undefined ? {} : { runRef: facts.run }),
  })
  if (!origin.success) return invalid('origin', 'the call does not form a HITL tool origin')
  let given: ReturnType<HitlAudience>
  try {
    given = facts.audience({ tenant: access.tenant, origin: origin.data })
  } catch {
    return unavailable('the audience of HITL cards threw')
  }
  const registerOperation = operationOf('register')
  const prepareOperation = operationOf('prepare')
  const register = RegisterRequestSchema.safeParse({
    protocol: 'hitl/1',
    operation: registerOperation.data,
    preparationRef: operationId(access.call, wait, 'prepare'),
    origin: origin.data,
    questions: facts.questions,
    displayContext: facts.tool,
  })
  if (!registerOperation.success || !prepareOperation.success || !register.success)
    return invalid('request', 'the wait does not form a HITL registration')
  const prepare = IndependentCommandSchema.safeParse({
    kind: 'prepare',
    operation: prepareOperation.data,
    preparation: {
      registration: register.data,
      readers: [...new Set([actorRef, ...given.readers])],
      responders: given.responders,
      compatibleImplementations: [BRIDGE_ADOPTION],
    },
  })
  if (!prepare.success || prepare.data.kind !== 'prepare')
    return invalid('audience', 'the audience does not form a HITL preparation')
  return succeed({ prepare: prepare.data, register: register.data })
}

type InvalidationCause = Parameters<ToolDecisionBridge<unknown>['invalidate']>[0]['cause']

type Invalidation = Readonly<{
  at: Registration['at']
  principal: ActingForTenantPrincipal
  command: InvalidateWait
}>

function invalidationEvidence(
  command: InvalidateWait,
  result: Readonly<{ affected: number; revision: string }>,
): DurableEvidence {
  return {
    owner: TOOL_HITL_OWNER,
    record: `hitl-invalidated/${command.operation.operationId}`,
    revision: result.revision,
    digest: canonicalDigest({ affected: result.affected, revision: result.revision }),
  }
}

function resolutionOf(
  operation: ToolOperationId,
  found: OperationInspection,
  sealed: string,
  receipt: (found: Extract<OperationInspection, { kind: 'committed' }>) => DurableEvidence | null,
): ExternalOperationResolution {
  switch (found.kind) {
    case 'committed': {
      const given = receipt(found)
      return given === null
        ? {
            kind: 'unknown',
            operation,
            diagnostic: `the original ${found.method} answered ${found.result.kind}`,
          }
        : { kind: 'committed', operation, receipt: given }
    }
    case 'not-committed':
      return {
        kind: 'excluded',
        operation,
        exclusion: {
          owner: TOOL_HITL_OWNER,
          record: `hitl-sealed/${sealed}`,
          revision: '1',
          digest: canonicalDigest(found.sealReceipt),
        },
      }
    default:
      return { kind: 'unknown', operation, diagnostic: `the HITL operation is ${found.kind}` }
  }
}

function preparation(
  result: CommitResultV2,
  operation: ToolOperationId,
): Outcome<null, ToolFailure> {
  const answer = commitAnswer(result)
  switch (answer.kind) {
    case 'settled':
      return answer.receipt.kind === 'committed'
        ? succeed(null)
        : fail({ kind: 'conflict', operation })
    case 'unknown':
      return unavailable(`the HITL preparation: ${answer.said}`)
    case 'not-done':
      if (answer.reason === 'identity_conflict') return fail({ kind: 'conflict', operation })
      return requestIsRefused(answer.reason)
        ? invalid('request', `the HITL preparation was refused: ${answer.said}`)
        : unavailable(`the HITL preparation: ${answer.said}`)
  }
}

async function recallRegistration({ at, principal, register }: Registration) {
  const binding = hitlCommandBinding('registerRequest', register)
  const found = await at.application.getOperation(principal, {
    protocol: 'hitl/1',
    operationRef: binding.operationRef,
    inputDigest: binding.inputDigest,
  })
  return { binding, found }
}

/** Reads the request of a registered wait; null while any of its cards is undecided. */
async function decidedBatch(
  at: Registration['at'],
  principal: ActingForTenantPrincipal,
  result: Registered,
): Promise<Outcome<readonly Decided[] | null, ToolFailure>> {
  const read = await at.application.getRequest(principal, {
    protocol: 'hitl/1',
    requestRef: result.requestRef,
  })
  if (read.kind !== 'found') return unavailable(`the HITL request read answered ${read.kind}`)
  const batch: Decided[] = []
  for (const ref of result.cards) {
    const card = read.request.cards.find(item => item.ref.cardId === ref.cardId)
    if (card === undefined) return unavailable('the HITL request lost a registered card')
    if (card.kind !== 'decided') return succeed(null)
    batch.push({ cardId: ref.cardId, decision: card.decision })
  }
  return succeed(batch)
}

/** The cards of a call's waits that the owner has decided, with the reply each one got. */
export type DecidedCard = Readonly<{ cardId: string; reply: Decision['reply'] }>
export type ToolHitlBridge = ToolDecisionBridge<unknown> &
  Readonly<{ decidedCards(access: Access): Promise<Outcome<readonly DecidedCard[], ToolFailure>> }>

export function createToolHitlBridge(input: ToolHitlBridgeInput): ToolHitlBridge {
  const registration = async (
    access: Access,
    find: FindWait,
    request: DurableEvidence | null,
  ): Promise<Outcome<Registration, ToolFailure>> => {
    const host = input.host()
    if (host === null) return unavailable('the HITL host is not installed')
    const tenantText = tenantCodec.encode(access.tenant)
    if (!tenantText.ok) return invalid('tenant', 'not-a-tenant')
    const kept = await keptCards(input, access, find, request)
    if ('failure' in kept) return kept
    const { fixed, outlivesRun, cards } = kept.ok
    const place = await located(input, access, fixed.request, outlivesRun)
    if ('failure' in place) return place
    const principal = input.registrar(access.tenant)
    if (principal === undefined) return unavailable('the registering principal is not issued')
    const audience = input.audience()
    if (audience === undefined) return unavailable('no audience of HITL cards is installed')
    const commands = commandsOf({
      access,
      tenantText: tenantText.value,
      ...cards,
      ...place.ok,
      actorRef: standingPrincipalRef(principal),
      audience,
    })
    if ('failure' in commands) return commands
    const at = await host.tenant(tenantText.value)
    if (at.kind === 'unregistered') return unavailable('the tenant has no domain')
    if (at.kind !== 'ready') return unavailable(at.diagnostic)
    return succeed({ at: at.tenant, principal, ...commands.ok })
  }

  const ensure: ToolDecisionBridge<unknown>['ensure'] = async request => {
    const built = await registration(request, () => request.wait, request.request)
    if ('failure' in built) return built
    const { at, principal, prepare, register } = built.ok
    const host = input.host()
    if (host === null) return unavailable('the HITL host is not installed')
    const prepared = preparation(await host.prepare(at, prepare), request.operation)
    if ('failure' in prepared) return prepared
    const registered = await at.application.registerRequest(principal, register)
    switch (registered.kind) {
      case 'registered':
        return succeed(evidenceOf(registered))
      case 'unknown':
        return fail({ kind: 'commit-unknown', operation: request.operation })
      case 'unavailable':
        return unavailable(`the HITL registration is unavailable: ${registered.reason}`)
      case 'conflict':
        return fail({ kind: 'conflict', operation: request.operation })
      default:
        return invalid('request', `the HITL registration answered ${registered.kind}`)
    }
  }

  const invalidation = async (
    access: Access,
    wait: ToolWaitId,
    terminal: DurableEvidence,
    cause: InvalidationCause,
  ): Promise<Outcome<Invalidation, ToolFailure>> => {
    const host = input.host()
    if (host === null) return unavailable('the HITL host is not installed')
    const tenantText = tenantCodec.encode(access.tenant)
    if (!tenantText.ok) return invalid('tenant', 'not-a-tenant')
    const principal = input.registrar(access.tenant)
    if (principal === undefined) return unavailable('the registering principal is not issued')
    const at = await host.tenant(tenantText.value)
    if (at.kind === 'unregistered') return unavailable('the tenant has no domain')
    if (at.kind !== 'ready') return unavailable(at.diagnostic)
    const command = InvalidateWaitSchema.safeParse({
      protocol: 'hitl/1',
      operation: {
        tenantRef: tenantText.value,
        actorRef: standingPrincipalRef(principal),
        operationId: operationId(access.call, wait, 'invalidate'),
      },
      waitRef: toolWaitRef(wait),
      terminalEvidenceRef: `tool-terminal/${canonicalDigest(terminal).replace(/^sha256:/, '')}`,
      reason: cause === 'cancelled' ? 'cancelled' : 'origin-terminal',
    })
    if (!command.success) return invalid('operation', 'the wait does not form a HITL invalidation')
    return succeed({ at: at.tenant, principal, command: command.data })
  }

  const recallEnsure = async (
    request: Parameters<ToolDecisionBridge<unknown>['inspectOperation']>[0],
    wait: ToolWaitId,
  ): Promise<ExternalOperationResolution> => {
    const built = await registration(request, () => wait, null)
    if ('failure' in built)
      return {
        kind: 'unknown',
        operation: request.operation,
        diagnostic: `the registration cannot be rebuilt: ${built.failure.kind}`,
      }
    const { binding, found } = await recallRegistration(built.ok)
    return resolutionOf(request.operation, found, binding.operationRef.operationId, committed =>
      committed.method === 'registerRequest' && committed.result.kind === 'registered'
        ? evidenceOf(committed.result)
        : null,
    )
  }

  const recallInvalidation = async (
    request: Parameters<ToolDecisionBridge<unknown>['inspectOperation']>[0],
    wait: ToolWaitId,
    terminal: DurableEvidence,
    cause: InvalidationCause,
  ): Promise<ExternalOperationResolution> => {
    const built = await invalidation(request, wait, terminal, cause)
    if ('failure' in built)
      return {
        kind: 'unknown',
        operation: request.operation,
        diagnostic: `the invalidation cannot be rebuilt: ${built.failure.kind}`,
      }
    const { at, principal, command } = built.ok
    const binding = hitlCommandBinding('invalidateWait', command)
    const found = await at.application.getOperation(principal, { protocol: 'hitl/1', ...binding })
    return resolutionOf(request.operation, found, binding.operationRef.operationId, committed =>
      committed.method === 'invalidateWait' && committed.result.kind === 'invalidated'
        ? invalidationEvidence(command, committed.result)
        : null,
    )
  }

  const inspectOperation: ToolDecisionBridge<unknown>['inspectOperation'] = async request => {
    const fixed = await input.recoveryOf(request)
    if ('failure' in fixed)
      return succeed({
        kind: 'unknown' as const,
        operation: request.operation,
        diagnostic: `the call cannot be read: ${fixed.failure.kind}`,
      })
    const task = fixed.ok.tasks.find(
      item => item.kind === 'wait-registration' && item.operation === request.operation,
    )
    if (task?.kind !== 'wait-registration')
      return succeed({
        kind: 'unknown' as const,
        operation: request.operation,
        diagnostic: 'no wait duty of the call has the operation',
      })
    if (task.action !== 'invalidate') return succeed(await recallEnsure(request, task.wait))
    const closed = fixed.ok.waits.find(record => record.intent.wait === task.wait)
    if (closed?.phase !== 'closed' || closed.cause === 'continued')
      return succeed({
        kind: 'unknown' as const,
        operation: request.operation,
        diagnostic: 'the wait of the invalidation is not closed by a control or a terminal',
      })
    return succeed(await recallInvalidation(request, task.wait, task.evidence, closed.cause))
  }

  const registered = async (
    access: Access,
    wait: ToolWaitId,
  ): Promise<Outcome<Registration & Readonly<{ result: Registered }>, ToolFailure>> => {
    const built = await registration(access, () => wait, null)
    if ('failure' in built) return built
    const { found } = await recallRegistration(built.ok)
    if (found.kind !== 'committed')
      return unavailable(`the registration of the wait is ${found.kind}`)
    if (found.method !== 'registerRequest' || found.result.kind !== 'registered')
      return unavailable(`the registration of the wait answered ${found.result.kind}`)
    return succeed({ ...built.ok, result: found.result })
  }

  const inspect: ToolDecisionBridge<unknown>['inspect'] = async request => {
    const original = await registered(request, request.wait)
    if ('failure' in original) return original
    const { at, principal, result } = original.ok
    const batch = await decidedBatch(at, principal, result)
    if ('failure' in batch) return batch
    return succeed({
      registration: evidenceOf(result),
      decision: batch.ok === null ? null : batchEvidence(result, batch.ok),
    })
  }

  const consume = async (
    built: Registration,
    access: Access,
    wait: ToolWaitId,
    batch: readonly Decided[],
  ): Promise<Outcome<null, ToolFailure>> => {
    const { at, principal, register } = built
    const operationOf = (step: string) =>
      OperationRefSchema.parse({
        ...register.operation,
        operationId: operationId(access.call, wait, step),
      })
    const waitRef = register.origin.wait
    const bound = await at.application.bindReceiver(principal, {
      protocol: 'hitl/1',
      waitRef,
      operation: operationOf('bind'),
      expectedGeneration: ReceiverGenerationSchema.parse(UNBOUND_GENERATION),
      instanceId: RECEIVER_INSTANCE,
      implementationRef: BRIDGE_ADOPTION,
    })
    if (bound.kind !== 'bound')
      return unavailable(`the HITL receiver binding answered ${bound.kind}`)
    for (const { cardId, decision } of batch) {
      const operation = operationOf(`consume/${cardId}`)
      const consumed = await at.application.consumeDecision(principal, {
        protocol: 'hitl/1',
        waitRef,
        operation,
        receiverGeneration: bound.receiverGeneration,
        decisionRef: decision.ref,
        consumeOperationId: operation.operationId,
      })
      if (consumed.kind !== 'accepted')
        return unavailable(`the HITL consumption answered ${consumed.kind}`)
      const acknowledged = await at.application.acknowledgeDelivery(principal, {
        protocol: 'hitl/1',
        operation: operationOf(`acknowledge/${cardId}`),
        consumerReceipt: consumed.receipt,
      })
      if (acknowledged.kind !== 'acknowledged')
        return unavailable(`the HITL delivery acknowledgement answered ${acknowledged.kind}`)
    }
    return succeed(null)
  }

  const resolve: ToolDecisionBridge<unknown>['resolve'] = async request => {
    const original = await registered(request, request.wait)
    if ('failure' in original) return original
    const { at, principal, result } = original.ok
    const batch = await decidedBatch(at, principal, result)
    if ('failure' in batch) return batch
    if (
      batch.ok === null ||
      canonicalDigest(batchEvidence(result, batch.ok)) !== canonicalDigest(request.decision)
    )
      return invalid('decision', 'the decision is not the decided batch of the wait')
    const consumed = await consume(original.ok, request, request.wait, batch.ok)
    if ('failure' in consumed) return consumed
    return decisionOf(batch.ok)
  }

  const invalidate: ToolDecisionBridge<unknown>['invalidate'] = async request => {
    const built = await invalidation(request, request.wait, request.terminal, request.cause)
    if ('failure' in built) return built
    const { at, principal, command } = built.ok
    const answer = await at.application.invalidateWait(principal, command)
    switch (answer.kind) {
      case 'invalidated':
        return succeed(invalidationEvidence(command, answer))
      case 'unknown':
        return fail({ kind: 'commit-unknown', operation: request.operation })
      default:
        return unavailable(`the HITL invalidation answered ${answer.kind}`)
    }
  }

  /** Reads what HITL keeps for each Ask wait of the call; a wait without a decision adds nothing. */
  const decidedCards: ToolHitlBridge['decidedCards'] = async access => {
    const fixed = await input.recoveryOf(access)
    if ('failure' in fixed) return fixed
    const cards: DecidedCard[] = []
    for (const { intent } of fixed.ok.waits) {
      if (intent.kind !== 'ask') continue
      const original = await registered(access, intent.wait)
      if ('failure' in original) return original
      const { at, principal, result } = original.ok
      const batch = await decidedBatch(at, principal, result)
      if ('failure' in batch) return batch
      for (const item of batch.ok ?? [])
        cards.push({ cardId: item.cardId, reply: item.decision.reply })
    }
    return succeed(cards)
  }

  return Object.freeze({ ensure, inspectOperation, inspect, invalidate, resolve, decidedCards })
}
