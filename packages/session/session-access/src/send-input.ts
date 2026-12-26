import { MEMBER_INPUT_SOURCE } from './member-source.ts'
import type {
  InProcessAnswer,
  InProcessCall,
  LoginIdentity,
  Principal,
} from '@omne-harness/access-cordis-contract'
import { writeJsonText } from '@omne-harness/json-text'
import type { TenantId } from '@omne-harness/legal-identity'
import { judgeMessage, type Message } from '@omne-harness/message'
import type {
  InputId,
  Mention,
  OperationRequest,
  SessionFailure,
  SessionId,
} from '@omne-harness/session-contract'
import { commandControlOf, ingressOperations } from '@omne-harness/session-contract'
import {
  commitCall,
  describedBy,
  readCall,
  refused,
  UNAVAILABLE,
  type Admitted,
  type Answer,
  type Body,
  type Refusal,
  type Target,
} from './answers.ts'
import { controlOperation, inputIdentity, loginEntryOrigin } from './derivation.ts'
import type {
  PrincipalFact,
  PrincipalFacts,
  SessionAccessFaces,
  TargetTenantPrincipals,
} from './ports.ts'
import type { Admission, RequestDrain } from './request-drain.ts'
import type { QueuedRequest } from './request-queue.ts'

export type SendInputPorts = Readonly<{
  target(login: LoginIdentity, tenant: TenantId, session: string): Promise<Target | Refusal>
  factOf(principal: Principal): PrincipalFact | undefined
  faces(): SessionAccessFaces | undefined
  requests: Pick<RequestDrain, 'enqueue' | 'isQueued'>
}>

export type AdmissionPorts = Readonly<{
  principals: Pick<TargetTenantPrincipals, 'resume'>
  facts: PrincipalFacts
  faces(): SessionAccessFaces | undefined
  /** Does the operation a command asks for, for the login that sent it; without it such a command is unsupported. */
  perform?: (call: InProcessCall) => Promise<InProcessAnswer>
}>

type Performed = Readonly<{ outcome: string; detail: string | null }>

const SAID = ['refusal', 'reason', 'mode', 'model', 'kind'] as const

function performedOf(answer: InProcessAnswer, operation: string): Performed {
  if (answer.kind === 'not-executed')
    return answer.reason === 'not-offered'
      ? { outcome: 'unsupported', detail: operation }
      : { outcome: 'basis-unavailable', detail: null }
  const body = (answer.body ?? {}) as Record<string, unknown>
  const found = SAID.map(key => body[key]).find(value => value !== undefined)
  const said = typeof found === 'string' ? found : null
  const more = typeof body['detail'] === 'string' ? body['detail'] : null
  return {
    outcome: answer.outcome,
    detail: said === null || more === null ? (said ?? more) : `${said}: ${more}`,
  }
}

function userMessageOf(text: string): Message | undefined {
  const judged = judgeMessage(JSON.parse(text))
  return 'ok' in judged && judged.ok.role === 'user' ? judged.ok : undefined
}

type BroughtMention = NonNullable<Body<'send-input'>['mentions']>[number]

const mentionOf = ({ drafted, quote, ...mention }: BroughtMention): Mention => ({
  ...mention,
  isDrafted: drafted,
  ...(quote !== undefined && { quote: { text: quote.text, isDrafted: quote.drafted } }),
})

async function enqueueInput(
  ports: SendInputPorts,
  login: LoginIdentity,
  body: Body<'send-input'>,
  urgent: boolean,
): Promise<Answer<'send-input'> | Answer<'interrupt-input'>> {
  const message = writeJsonText(body.message)
  if (userMessageOf(message) === undefined) return { outcome: 'protocol-rejected' }
  const targeted = await ports.target(login, body.tenant, body.session)
  if ('outcome' in targeted) return targeted
  const caller = ports.factOf(targeted.access.principal)
  if (caller === undefined) return UNAVAILABLE
  return ports.requests.enqueue({
    tenant: targeted.tenantText,
    session: body.session,
    acceptId: body.acceptId,
    inputId: body.inputId,
    message,
    login: caller.login,
    ...(urgent ? { urgent: true as const } : {}),
    ...(body.seen === undefined ? {} : { seen: body.seen }),
    ...(body.mentions === undefined ? {} : { mentions: body.mentions.map(mentionOf) }),
    ...('afterRun' in body && body.afterRun === 'yes' ? { afterRun: true as const } : {}),
  })
}

export async function sendInput(
  ports: SendInputPorts,
  login: LoginIdentity,
  body: Body<'send-input'>,
): Promise<Answer<'send-input'>> {
  return (await enqueueInput(ports, login, body, false)) as Answer<'send-input'>
}

export async function interruptInput(
  ports: SendInputPorts,
  login: LoginIdentity,
  body: Body<'interrupt-input'>,
): Promise<Answer<'interrupt-input'>> {
  return (await enqueueInput(ports, login, body, true)) as Answer<'interrupt-input'>
}

const RETRY: Admission = Object.freeze({ kind: 'retry' })

// An urgent input that met no Run was taken as ordinary; the answer says which (C27).
function answerOf(
  value: Readonly<{ receipt: Readonly<{ recovered: boolean }>; progress: unknown }>,
): Readonly<{ recovered: boolean; as: 'interrupt' | 'ordinary' }> {
  return {
    recovered: value.receipt.recovered,
    as: value.progress === null ? 'ordinary' : 'interrupt',
  }
}

function settled(answer: Answer<'send-input'>): Admission {
  return { kind: 'settled', answer }
}

type Caller = NonNullable<ReturnType<typeof describedBy>>

// One queued input to Session: an urgent one interrupts the Run there, an ordinary one is accepted.
function commitInput(
  faces: SessionAccessFaces,
  principal: Principal,
  caller: Caller,
  request: QueuedRequest,
  message: Message,
) {
  const session = request.session as SessionId
  const access = { principal, tenant: caller.tenant, session }
  const operation = ingressOperations(request.tenant, session, request.acceptId).message
  const value = {
    kind: 'ordinary' as const,
    input: inputIdentity(request.tenant, session, request.inputId) as InputId,
    message,
    origin: loginEntryOrigin(caller.account, caller.login),
    source: MEMBER_INPUT_SOURCE.name,
    ...(request.afterRun === true ? { afterRun: true as const } : {}),
  }
  const beside = {
    ...(request.seen !== undefined && { seen: request.seen }),
    ...(request.mentions !== undefined && { mentions: request.mentions }),
  }
  if (request.urgent === true)
    return faces.management
      .interrupt({
        ...access,
        operation,
        run: null,
        urgent: value,
        decision: value.origin,
        ...beside,
      })
      .then(answer => ('ok' in answer ? { ok: answerOf(answer.ok) } : answer))
  return faces.work
    .accept({ ...access, operation, value, ...beside })
    .then(answer => ('ok' in answer ? { ok: { recovered: answer.ok.recovered } } : answer))
}

async function doneOf(
  { asked }: OperationRequest,
  request: QueuedRequest,
  perform: NonNullable<AdmissionPorts['perform']>,
): Promise<Performed> {
  if ('invalid' in asked) return { outcome: 'invalid', detail: asked.invalid }
  const { protocol, operation, fields } = asked
  const answer = await perform({
    protocol,
    operation,
    body: fields,
    login: request.login,
    tenant: request.tenant,
    id: `command:${request.acceptId}`,
  })
  return performedOf(answer, operation)
}

/** A system command: written into the session, then its operation done as itself; its answer is the operation's. */
async function commanded(
  admitted: Admitted,
  request: QueuedRequest,
  asked: OperationRequest,
  perform: NonNullable<AdmissionPorts['perform']>,
): Promise<Admission> {
  const { access, faces } = admitted
  const operation = ingressOperations(request.tenant, access.session, request.acceptId).command
  const recorded = await commitCall(() =>
    faces.management.recordCommand({
      ...access,
      operation,
      name: asked.name,
      args: asked.args,
      acceptId: request.acceptId,
    }),
  )
  if (recorded === 'unknown') return RETRY
  if ('failure' in recorded) {
    const { kind } = recorded.failure
    if (kind === 'unavailable' || kind === 'commit-unknown') return RETRY
    return settled(refused('send-input', recorded.failure))
  }
  const done = await doneOf(asked, request, perform)
  if (done.outcome === 'unknown' || done.outcome === 'basis-unavailable') return RETRY
  if (done.outcome !== 'succeeded' && done.outcome !== 'no-change')
    return settled({
      outcome: 'invalid',
      body: {
        field: 'value.message',
        reason: `${asked.name}: ${done.outcome}${done.detail === null ? '' : `: ${done.detail}`}`,
      },
    })
  const said = { name: asked.name, outcome: done.outcome, detail: done.detail }
  const as = request.urgent === true ? { as: 'ordinary' as const } : {}
  return settled({
    outcome: 'succeeded',
    body: { recovered: recorded.ok.recovered, ...as, operation: said },
  } as Answer<'send-input'>)
}

export async function admitRequest(
  ports: AdmissionPorts,
  request: QueuedRequest,
): Promise<Admission> {
  const issued = await readCall(() => ports.principals.resume(request.tenant, request.login))
  if (issued === 'basis-unavailable') return RETRY
  if ('refused' in issued)
    return issued.refused === 'denied' ? settled({ outcome: 'denied' }) : RETRY
  const faces = ports.faces()
  if (faces === undefined) return RETRY
  const caller = describedBy(ports.facts, issued.ok)
  if (caller === undefined) return settled(UNAVAILABLE)
  const message = userMessageOf(request.message)
  if (message === undefined) return settled({ outcome: 'protocol-rejected' })
  const result = await commitCall(() => commitInput(faces, issued.ok, caller, request, message))
  if (result === 'unknown') return RETRY
  if ('ok' in result) return settled({ outcome: 'succeeded', body: result.ok })
  const asked = result.failure.kind === 'unsupported' ? result.failure.request : undefined
  if (asked === undefined || ports.perform === undefined) return notTaken(result.failure)
  const access = {
    principal: issued.ok,
    tenant: caller.tenant,
    session: request.session as SessionId,
  }
  return commanded({ access, tenantText: request.tenant, faces }, request, asked, ports.perform)
}

/** An input Session did not take: tried again when the answer may change, refused otherwise. */
function notTaken(failure: SessionFailure): Admission {
  if (failure.kind === 'unavailable' || failure.kind === 'commit-unknown') return RETRY
  return settled(refused('send-input', failure))
}

export async function querySendInput(
  ports: SendInputPorts,
  login: LoginIdentity,
  body: Body<'query-send-input'>,
): Promise<Answer<'query-send-input'>> {
  const targeted = await ports.target(login, body.tenant, body.session)
  if ('outcome' in targeted) return targeted
  const { access, tenantText } = targeted
  if (ports.requests.isQueued(tenantText, access.session, body.acceptId))
    return { outcome: 'unknown' }
  const faces = ports.faces()
  if (faces === undefined) return UNAVAILABLE
  const { message, command } = ingressOperations(tenantText, access.session, body.acceptId)
  const said = await askedAfter(faces, access, message)
  if (said.outcome !== 'unknown' && said.outcome !== 'not-committed') return said
  const recorded = await askedAfter(faces, access, command)
  if (recorded.outcome !== 'succeeded')
    return recorded.outcome === 'not-committed' ? said : recorded
  const caller = ports.factOf(access.principal)
  if (caller === undefined) return UNAVAILABLE
  const asked = controlOperation(
    caller.login,
    tenantText,
    access.session,
    commandControlOf(message),
  )
  // The record says that a command came; only its own operation says that it was done.
  const done = await askedAfter(faces, access, asked)
  if (done.outcome === 'succeeded') return { outcome: 'succeeded', body: { command: true } }
  return done.outcome === 'not-committed' ? { outcome: 'unknown' } : done
}

async function askedAfter(
  faces: SessionAccessFaces,
  access: Target['access'],
  operation: ReturnType<typeof ingressOperations>['message'],
): Promise<Answer<'query-send-input'>> {
  const result = await readCall(() => faces.work.queryOperation({ ...access, operation }))
  if (result === 'basis-unavailable') return UNAVAILABLE
  if ('failure' in result) return refused('query-send-input', result.failure)
  switch (result.ok.kind) {
    case 'committed':
      return { outcome: 'succeeded', body: {} }
    case 'not-committed':
      return { outcome: 'not-committed', body: {} }
    case 'attempt-rejected':
    case 'unknown':
      return { outcome: 'unknown' }
  }
}
