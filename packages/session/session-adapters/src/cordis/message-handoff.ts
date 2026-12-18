import { createHash, randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import {
  judgeAdoption,
  judgeEvidence,
  judgeHandoffPrepare,
  type Access,
  type Adoption,
  type AgentAccessOperation,
  type AgentAccessTarget,
  type AgentExecutionId,
  type DurableEvidence,
  type Failure,
  type HandoffDecision,
  type HandoffLookup,
  type HandoffOutcome,
  type HandoffPrepare,
  type HandoffRequest,
  type HandoffResolution,
  type InputOrigin,
  type MessageHandoff,
  type Reply,
} from '@omne-harness/agent-contract'
import {
  MessageHandoffService,
  agentAccessCheckKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { judgeMessage, type Message } from '@omne-harness/message'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { SessionId, WorkSnapshot } from '@omne-harness/session-contract'
import { sessionKey } from '@omne-harness/session-cordis-contract/cordis'
import {
  EXECUTION_RECORD_HANDLERS,
  EXECUTION_RECORD_PROTOCOL,
  SESSION_EXECUTION_HANDLER,
  SESSION_EXECUTION_SESSION_HANDLER,
  SESSION_READ_PROTOCOL,
  decodePreadmissionRecord,
  decodePreadmissionReply,
  readSessionExecution,
  preadmissionFacts,
  type PreadmissionRecord,
} from '@omne-harness/session-storage-sql/participants'
import type {
  DomainRef,
  FactCommandV2,
  JsonValue,
  SessionDomainLookup,
  SqlStorage,
  TenantDomainLookup,
} from '@omne-harness/sql-contract'
import {
  sessionDomainLookupKey,
  storageKey,
  tenantDomainLookupKey,
} from '@omne-harness/sql-contract/cordis'
import {
  commitJournal,
  refusalFailure,
  type GenerationMemory,
  type JournalCombination,
} from '../journal-commit.ts'
import { canonical } from '../testing/canonical.ts'
import { type SessionCoordinatorPrincipalFailure, sessionScopeEvidence } from './agent-drive.ts'
import { readExecutionRecords } from './execution-records.ts'
import { attemptOfAuthority, type GrantedAttachment } from './attempt-grant.ts'
import { resolveSessionDomain } from './journal-state.ts'
import { decodeState, encodeState } from './durable-codec.ts'
import {
  candidateIn,
  createHandoffCandidates,
  requestOf,
  withCandidate,
} from './handoff-candidate.ts'

const OWNER = 'session-adapters/message-handoff'
const LOGGER = 'session-adapters/message-handoff'

export type SessionMessageHandoffInput<P> = Readonly<{
  coordinator(
    input: Readonly<{ tenant: TenantId; session: SessionId }>,
  ): Promise<Outcome<P, SessionCoordinatorPrincipalFailure>>
  principalIdentity(principal: P): string
  provider: Adoption
  writerGeneration?: string
}>

export type MessageHandoffConfig = JournalCombination

type Ports<P> = Readonly<{
  storage: SqlStorage
  tenantDomainLookup: TenantDomainLookup
  sessionDomainLookup?: SessionDomainLookup
  readWork(
    access: Readonly<{ principal: P; tenant: TenantId; session: SessionId }>,
  ): Promise<Outcome<WorkSnapshot, unknown>>
  check(
    access: Access<P>,
    operation: AgentAccessOperation,
    target: AgentAccessTarget,
  ): Promise<Outcome<DurableEvidence, Failure>>
  combination: JournalCombination
  stopped(): boolean
}>

type Binding = Readonly<{
  bound: Bound
  origin: InputOrigin | null
  basis: DurableEvidence | null
}>

type Bound = Readonly<{
  tenant: TenantId
  tenantText: string
  session: SessionId
  execution: AgentExecutionId
  handoff: string
  entry: string | null
}>

const unavailable = (diagnostic: string): Failure => ({
  kind: 'unavailable',
  owner: OWNER,
  diagnostic,
})
const denied = (action: string): Failure => ({ kind: 'denied', action })

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

const handoffOf = (request: HandoffRequest): string => canonical(request.reference)

const entryOf = (of: Readonly<{ execution: string; entry: string; input: string }>): string =>
  canonical([of.execution, of.entry, of.input])

const preadmissionCommit = (tenant: string, handoff: string, command: FactCommandV2) => ({
  operation: `pre_${sha256(canonical([tenant, handoff, command.facts]))}`,
  recall: 'never' as const,
  commands: [command],
})

function recordEvidence(record: PreadmissionRecord): DurableEvidence {
  return {
    owner: OWNER,
    record: `${record.tenant}/${record.handoff}`,
    revision: '1',
    digest: record.intentDigest,
  }
}

function candidateOf(request: HandoffRequest): Message {
  if (request.kind === 'execution') return request.candidate
  return request.entry.kind === 'invoke'
    ? request.entry.initial.content
    : request.entry.value.content
}

function decodeIntent(record: PreadmissionRecord) {
  const intent = record.intent as Readonly<Record<string, JsonValue>>
  return {
    request: requestOf(intent),
    origin: decodeState(intent['origin'] ?? null) as InputOrigin | null,
    qualification: decodeState(intent['qualification'] ?? null) as DurableEvidence,
  }
}

function decodeOutcome(record: PreadmissionRecord): HandoffOutcome | null {
  if (record.outcome === null) return null
  const saved = outcomeMembers(decodeState(record.outcome))
  const legacy = !('format' in saved)
  if (!legacy && saved['format'] !== 'intent-relative-v1')
    throw new TypeError('the preadmission outcome format is not supported')
  const value = legacy ? outcomeMembers(saved['outcome']) : saved
  const provider = judgeAdoption(value['provider'])
  if ('failure' in provider) throw new TypeError('the preadmission provider is malformed')
  const original = decodeIntent(record)
  const evidence = recordEvidence(record)
  const decision = restoreDecision(value['decision'], original.request, legacy)
  if (saved['kind'] !== decision.kind)
    throw new TypeError('the preadmission outcome kind does not match its decision')
  if (
    legacy &&
    (canonical(value['request']) !== canonical(original.request) ||
      canonical(value['origin']) !== canonical(original.origin) ||
      canonical(value['qualification']) !== canonical(original.qualification) ||
      canonical(value['record']) !== canonical(evidence))
  )
    throw new TypeError('the preadmission outcome does not match its intent')
  return { ...original, provider: provider.ok, record: evidence, decision }
}

type StoredDecision =
  | Omit<Extract<HandoffDecision, { kind: 'prepared' }>, 'message'>
  | Extract<HandoffDecision, { kind: 'rejected' }>

function outcomeMembers(value: unknown): Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new TypeError('the preadmission outcome is malformed')
  return value as Readonly<Record<string, unknown>>
}

function restoreDecision(
  value: unknown,
  request: HandoffRequest,
  legacy: boolean,
): HandoffDecision {
  const decision = outcomeMembers(value)
  switch (decision['kind']) {
    case 'prepared': {
      const admission = judgeEvidence(decision['admission'])
      const message = candidateOf(request)
      if (
        'failure' in admission ||
        (legacy ? canonical(decision['message']) !== canonical(message) : 'message' in decision)
      )
        throw new TypeError('the prepared preadmission outcome is malformed')
      return { kind: 'prepared', message, admission: admission.ok }
    }
    case 'rejected': {
      const evidence = judgeEvidence(decision['evidence'])
      const reason = decision['reason']
      if ('failure' in evidence || typeof reason !== 'string')
        throw new TypeError('the rejected preadmission outcome is malformed')
      return { kind: 'rejected', reason, evidence: evidence.ok }
    }
    default:
      throw new TypeError('the preadmission decision is malformed')
  }
}

type ReadOnce = (
  domain: DomainRef,
  handler: string,
  protocol: string,
  input: JsonValue,
) => Promise<{ output: JsonValue } | null>

const indexReason = (failure: 'unreadable' | 'malformed'): string =>
  failure === 'malformed'
    ? 'the execution index row is malformed'
    : 'the execution index is not readable'

/** The session an execution was indexed under; a failure names the handler's own word for it. */
async function readExecutionIndex(
  ports: Ports<unknown>,
  domain: DomainRef,
  tenantText: string,
  execution: string,
): Promise<Outcome<SessionId | null, 'unreadable' | 'malformed'>> {
  const indexed = await readSessionExecution(ports.storage, {
    domain,
    handler: executionHandlerOf(ports),
    protocol: SESSION_READ_PROTOCOL,
    tenant: tenantText,
    execution,
  })
  if (indexed.kind !== 'row') return fail(indexed.kind)
  return succeed(indexed.row === null ? null : (indexed.row.session as SessionId))
}

/** The index that tells which session an execution belongs to: read in the session's own domain when the port can tell it. */
const executionHandlerOf = (ports: Ports<unknown>): string =>
  ports.sessionDomainLookup === undefined
    ? SESSION_EXECUTION_HANDLER
    : SESSION_EXECUTION_SESSION_HANDLER

async function tenantDomainOf(
  ports: Ports<unknown>,
  tenantText: string,
): Promise<Outcome<DomainRef, Failure>> {
  const found = await ports.tenantDomainLookup.lookup({ tenant: tenantText })
  if (found.kind === 'ready') return succeed(found.domain)
  return fail(
    unavailable(
      found.kind === 'unregistered' ? 'the tenant has no transaction domain' : found.diagnostic,
    ),
  )
}

// Preadmission records are execution records: they live in the session's own domain when the
// assembly keeps the owner domains apart, and in the tenant's when it does not.
async function recordsDomain(
  ports: Ports<unknown>,
  tenantText: string,
  session: SessionId,
): Promise<Outcome<DomainRef, Failure>> {
  const resolved = await resolveSessionDomain(ports, tenantText, session)
  return resolved.kind === 'ready'
    ? succeed(resolved.domain)
    : fail(unavailable(resolved.diagnostic))
}

async function readOnce(
  ports: Ports<unknown>,
  domain: DomainRef,
  handler: string,
  protocol: string,
  input: JsonValue,
): ReturnType<ReadOnce> {
  const result = await ports.storage.read({
    domain,
    handler,
    protocol,
    requestKey: randomUUID(),
    input,
  })
  return result.kind === 'read' ? { output: result.output } : null
}

function decide(request: HandoffRequest, basis: DurableEvidence): HandoffDecision {
  const judged = judgeMessage(candidateOf(request))
  return 'ok' in judged
    ? { kind: 'prepared', message: candidateOf(request), admission: basis }
    : {
        kind: 'rejected',
        reason: `the candidate message is not valid: ${judged.rejected}`,
        evidence: basis,
      }
}

function candidatesOf<P>(
  given: SessionMessageHandoffInput<P>,
  ports: Ports<P>,
  generations: GenerationMemory,
) {
  return createHandoffCandidates({
    storage: ports.storage,
    combination: ports.combination,
    generations,
    generation: given.writerGeneration ?? randomUUID(),
    domainOf: book => recordsDomain(ports, book.tenantText, book.session),
  })
}

function createMessageHandoff<P>(
  given: SessionMessageHandoffInput<P>,
  ports: Ports<P>,
): MessageHandoff<P> {
  const generations: GenerationMemory = new Map()

  const domainOf = (tenantText: string) => tenantDomainOf(ports, tenantText)
  const recordsDomainOf = (tenantText: string, session: SessionId) =>
    recordsDomain(ports, tenantText, session)
  const candidates = candidatesOf(given, ports, generations)
  const read: ReadOnce = (domain, handler, protocol, input) =>
    readOnce(ports, domain, handler, protocol, input)

  async function sessionOfExecution(
    tenantText: string,
    domain: DomainRef,
    execution: string,
    action: string,
  ): Promise<Outcome<SessionId, Failure>> {
    const indexed = await readExecutionIndex(ports, domain, tenantText, execution)
    if ('failure' in indexed) return fail(unavailable(indexReason(indexed.failure)))
    return indexed.ok === null ? fail(denied(action)) : succeed(indexed.ok)
  }

  async function snapshotOf(
    tenant: TenantId,
    session: SessionId,
  ): Promise<Outcome<WorkSnapshot, Failure>> {
    const principal = await given.coordinator({ tenant, session })
    if ('failure' in principal) return fail(unavailable('no coordinator principal for the session'))
    const work = await ports.readWork({ principal: principal.ok, tenant, session })
    return 'ok' in work
      ? succeed(work.ok)
      : fail(unavailable('the Session snapshot is not readable'))
  }

  const runHolds = (work: WorkSnapshot, execution: string): boolean =>
    work.run.kind === 'active' && work.run.execution.execution === execution

  async function qualified(
    access: Access<P>,
    session: SessionId,
    execution: string,
    action: 'invoke' | 'submit',
    target: AgentAccessTarget,
  ): Promise<Outcome<DurableEvidence, Failure>> {
    const work = await snapshotOf(access.tenant, session)
    if ('failure' in work) return work
    if (!runHolds(work.ok, execution)) return fail(denied(action))
    return ports.check(access, action, target)
  }

  // The scope digest only checks consistency; it has no key and is not a guard. Another tenant is kept out by the tenant domain lookup and the Session execution boundary.
  async function bindInvoke(
    access: Access<P>,
    tenantText: string,
    prepare: Extract<HandoffPrepare, { kind: 'invoke' }>,
  ): Promise<Outcome<Binding, Failure>> {
    const { scope, instance, definition, grant } = prepare.runtime
    const reference = prepare.request.reference
    const session = scope.record as SessionId
    if (canonical(sessionScopeEvidence(tenantText, session)) !== canonical(scope))
      return fail(denied('invoke'))
    const allowed = await qualified(access, session, reference.execution, 'invoke', {
      kind: 'scope',
      scope,
      definition,
    })
    if ('failure' in allowed) return allowed
    return succeed({
      bound: {
        tenant: access.tenant,
        tenantText,
        session,
        execution: reference.execution,
        handoff: handoffOf(prepare.request),
        entry: entryOf(reference),
      },
      origin: { kind: 'invoke', instance, scope, definition, grant },
      basis: allowed.ok,
    })
  }

  async function bindSubmit(
    access: Access<P>,
    tenantText: string,
    domain: DomainRef,
    prepare: Extract<HandoffPrepare, { kind: 'submit' }>,
  ): Promise<Outcome<Binding, Failure>> {
    const reference = prepare.request.reference
    const execution = reference.execution
    const session = await sessionOfExecution(tenantText, domain, execution, 'submit')
    if ('failure' in session) return session
    const allowed = await qualified(access, session.ok, execution, 'submit', {
      kind: 'execution',
      execution,
    })
    if ('failure' in allowed) return allowed
    return succeed({
      bound: {
        tenant: access.tenant,
        tenantText,
        session: session.ok,
        execution,
        handoff: handoffOf(prepare.request),
        entry: entryOf(reference),
      },
      origin: {
        kind: 'submit',
        executionBinding: {
          owner: OWNER,
          record: `${tenantText}/${execution}`,
          revision: '1',
          digest: sha256(canonical([tenantText, session.ok, execution])),
        },
        delivery: { kind: 'durable-view' },
      },
      basis: allowed.ok,
    })
  }

  async function bind(
    access: Access<P>,
    tenantText: string,
    prepare: HandoffPrepare,
  ): Promise<Outcome<Binding, Failure>> {
    const domain = await domainOf(tenantText)
    if ('failure' in domain) return domain
    if (prepare.kind === 'invoke') return bindInvoke(access, tenantText, prepare)
    if (prepare.kind === 'submit') return bindSubmit(access, tenantText, domain.ok, prepare)
    const execution = prepare.request.reference.execution
    const session = await sessionOfExecution(tenantText, domain.ok, execution, 'prepare')
    if ('failure' in session) return session
    return succeed({
      bound: {
        tenant: access.tenant,
        tenantText,
        session: session.ok,
        execution,
        handoff: handoffOf(prepare.request),
        entry: null,
      },
      origin: null,
      basis: null,
    })
  }

  async function internal(bound: Bound, prepare: Extract<HandoffPrepare, { kind: 'execution' }>) {
    const records = await readExecutionRecords(ports, bound, prepare.request.reference)
    if (records.kind === 'unavailable') return fail(unavailable(records.diagnostic))
    const execution = records.execution
    if (execution === null) return fail(denied('prepare'))
    if (execution.request === null || canonical(execution.request) !== canonical(prepare.request))
      return fail<Failure>({
        kind: 'invalid',
        field: 'request',
        reason: 'not the P the Journal saved',
      })
    return succeed(execution.attachments)
  }

  async function advances(
    bound: Bound,
    attachments: readonly GrantedAttachment[],
    prepare: Extract<HandoffPrepare, { kind: 'execution' }>,
  ): Promise<Outcome<null, Failure>> {
    const work = await snapshotOf(bound.tenant, bound.session)
    if ('failure' in work) return work
    const run = work.ok.run
    const attempt = attemptOfAuthority(attachments, work.ok.historyIndex?.attempts, prepare.advance)
    return run.kind === 'active' &&
      run.execution.execution === bound.execution &&
      run.advance !== null &&
      attempt?.attempt === run.advance.attempt
      ? succeed(null)
      : fail({ kind: 'stale-advance' })
  }

  async function recordOf(bound: Bound): Promise<Outcome<PreadmissionRecord | null, Failure>> {
    const domain = await recordsDomainOf(bound.tenantText, bound.session)
    if ('failure' in domain) return domain
    const input =
      bound.entry === null
        ? { tenant: bound.tenantText, handoff: bound.handoff }
        : { tenant: bound.tenantText, entry: bound.entry }
    const found = await read(
      domain.ok,
      EXECUTION_RECORD_HANDLERS.preadmission,
      EXECUTION_RECORD_PROTOCOL,
      input,
    )
    if (found === null) return fail(unavailable('the preadmission records are not readable'))
    const record = decodePreadmissionRecord(found.output)
    return record === 'malformed'
      ? fail(unavailable('a preadmission record is malformed'))
      : succeed(record)
  }

  async function write(
    bound: Bound,
    facts: Parameters<typeof preadmissionFacts>[0],
  ): Promise<Outcome<PreadmissionRecord, Failure>> {
    if (ports.stopped()) return fail(unavailable('the message handoff provider has stopped'))
    const domain = await recordsDomainOf(bound.tenantText, bound.session)
    if ('failure' in domain) return domain
    const command = preadmissionFacts(facts)
    const outcome = await commitJournal({
      storage: ports.storage,
      domain: domain.ok,
      combination: ports.combination,
      ...preadmissionCommit(bound.tenantText, bound.handoff, command),
      generations,
    })
    if (outcome.kind === 'refused') return fail(refusalFailure(outcome))
    if (outcome.kind === 'unknown' || outcome.kind === 'unavailable')
      return fail(unavailable(`the preadmission write is ${outcome.kind}: ${outcome.diagnostic}`))
    const reply = outcome.receipt.responses.find(item => item.participant === 'execution-record')
    if (reply === undefined) return fail(unavailable('a preadmission receipt without its reply'))
    const decoded = decodePreadmissionReply(reply.reply)
    switch (decoded.kind) {
      case 'saved':
        return succeed(decoded.record)
      case 'conflict':
        return fail({ kind: 'conflict', operation: bound.handoff as never })
      case 'invalid':
        return fail({ kind: 'invalid', field: 'handoff', reason: decoded.reason })
      default:
        return fail(unavailable(`the preadmission write failed: ${JSON.stringify(decoded)}`))
    }
  }

  function recall(
    record: PreadmissionRecord,
    request: HandoffRequest,
  ): Outcome<HandoffOutcome | null, Failure> {
    if (canonical(decodeIntent(record).request) !== canonical(request))
      return fail({
        kind: 'conflict',
        operation:
          request.reference.kind === 'execution'
            ? request.reference.operation
            : request.reference.entry,
      })
    return succeed(decodeOutcome(record))
  }

  async function saveIntent(
    access: Access<P>,
    binding: Binding,
    value: HandoffPrepare,
  ): Promise<Outcome<PreadmissionRecord, Failure>> {
    const { bound } = binding
    const stored = await candidates.store(bound, value.request)
    if ('failure' in stored) return stored
    const basis: DurableEvidence = binding.basis ?? {
      owner: OWNER,
      record: `${bound.tenantText}/${bound.handoff}/advance`,
      revision: '1',
      digest: sha256(canonical(value)),
    }
    const saved = await write(bound, {
      phase: 'intent',
      tenant: access.tenant,
      handoff: bound.handoff,
      entry: bound.entry,
      session: bound.session,
      execution: bound.execution,
      intent: {
        ...stored.ok.named,
        origin: encodeState(binding.origin),
        principal: given.principalIdentity(access.principal),
        qualification: encodeState(basis),
        adoption: encodeState(given.provider),
        materials: null,
      },
      ...stored.ok.carried,
    })
    if ('ok' in saved) return succeed(withCandidate(saved.ok, stored.ok.candidate))
    if (saved.failure.kind !== 'unavailable') await candidates.discard(bound, stored.ok.sent)
    return saved
  }

  async function fixOutcome(bound: Bound, record: PreadmissionRecord): Reply<HandoffOutcome> {
    const original = decodeIntent(record)
    const decision = decide(original.request, original.qualification)
    const stored: StoredDecision =
      decision.kind === 'prepared' ? { kind: 'prepared', admission: decision.admission } : decision
    const fixed = await write(bound, {
      phase: 'outcome',
      tenant: bound.tenant,
      handoff: record.handoff,
      outcome: {
        kind: decision.kind,
        format: 'intent-relative-v1',
        provider: encodeState(given.provider),
        decision: encodeState(stored),
      },
    })
    if ('failure' in fixed) return fixed
    const outcome = decodeOutcome(withCandidate(fixed.ok, candidateIn(record)))
    return outcome === null
      ? fail(unavailable('the preadmission write did not fix an outcome'))
      : succeed(outcome)
  }

  async function prepare(input: Access<P> & HandoffPrepare): Reply<HandoffOutcome> {
    const { principal, tenant, ...shape } = input
    const judged = judgeHandoffPrepare(shape)
    if ('failure' in judged)
      return fail({ kind: 'invalid', field: judged.failure.field, reason: judged.failure.reason })
    const tenantText = tenantCodec.encode(tenant)
    if (!tenantText.ok) return fail(denied('prepare'))
    const value = judged.ok
    const access = { principal, tenant }
    const binding = await bind(access, tenantText.value, value)
    if ('failure' in binding) return binding
    const held = await recordOf(binding.ok.bound)
    if ('failure' in held) return held
    return admit(access, binding.ok, value, held.ok)
  }

  async function decidedEarly(
    bound: Bound,
    value: HandoffPrepare,
    held: PreadmissionRecord | null,
  ): Promise<Outcome<HandoffOutcome, Failure> | null> {
    const saved = value.kind === 'execution' ? await internal(bound, value) : null
    if (saved !== null && 'failure' in saved) return saved
    if (held !== null) {
      const recalled = recall(held, value.request)
      if ('failure' in recalled) return recalled
      if (recalled.ok !== null) return succeed(recalled.ok)
    }
    if (value.kind === 'execution' && saved !== null) {
      const current = await advances(bound, saved.ok, value)
      if ('failure' in current) return current
    }
    return null
  }

  async function admit(
    access: Access<P>,
    binding: Binding,
    value: HandoffPrepare,
    held: PreadmissionRecord | null,
  ): Reply<HandoffOutcome> {
    const { bound } = binding
    const early = await decidedEarly(bound, value, held)
    if (early !== null) return early
    let record = held
    if (record === null) {
      const intent = await saveIntent(access, binding, value)
      if ('failure' in intent) return intent
      record = intent.ok
      const fixed = decodeOutcome(record)
      if (fixed !== null) return succeed(fixed)
    }
    return fixOutcome(bound, record)
  }

  async function lookup(input: Access<P> & HandoffLookup): Reply<HandoffResolution> {
    const tenantText = tenantCodec.encode(input.tenant)
    if (!tenantText.ok) return fail(denied('read-message-handoff'))
    const target: AgentAccessTarget =
      input.kind === 'execution'
        ? { kind: 'execution', execution: input.execution }
        : { kind: 'input-entry', execution: input.execution, operation: input.operation }
    const allowed = await ports.check(input, 'read-message-handoff', target)
    if ('failure' in allowed) return allowed
    // The preadmission record sits with the session: the execution index tells which one.
    const domain = await domainOf(tenantText.value)
    if ('failure' in domain) return domain
    const session = await sessionOfExecution(
      tenantText.value,
      domain.ok,
      input.execution,
      'read-message-handoff',
    )
    if ('failure' in session) return session
    if (session.ok === null) return succeed({ kind: 'unknown', original: null })
    const bound: Bound = {
      tenant: input.tenant,
      tenantText: tenantText.value,
      session: session.ok,
      execution: input.execution,
      handoff: input.kind === 'execution' ? canonical(input.handoff) : '',
      entry: input.kind === 'execution' ? null : entryOf({ ...input, entry: input.operation }),
    }
    const held = await recordOf(bound)
    if ('failure' in held) return held
    const record = held.ok
    if (record === null) return succeed({ kind: 'unknown', original: null })
    const outcome = decodeOutcome(record)
    if (outcome !== null) return succeed({ kind: 'recorded', outcome })
    const intent = decodeIntent(record)
    return succeed({
      kind: 'unknown',
      original: { request: intent.request, origin: intent.origin, record: recordEvidence(record) },
    })
  }

  return {
    prepare,
    lookup,
    exclude: async () => fail({ kind: 'unsupported' }),
  }
}

class SessionMessageHandoff extends MessageHandoffService<unknown> {
  readonly prepare: MessageHandoff<unknown>['prepare']
  readonly lookup: MessageHandoff<unknown>['lookup']
  readonly exclude: MessageHandoff<unknown>['exclude']
  constructor(ctx: Context, handoff: MessageHandoff<unknown>) {
    super(ctx)
    this.prepare = handoff.prepare
    this.lookup = handoff.lookup
    this.exclude = handoff.exclude
  }
}

type Issue = Readonly<{ message: string; path: readonly string[] }>

function parseConfig(
  value: unknown,
): Readonly<{ value: MessageHandoffConfig }> | Readonly<{ issues: readonly Issue[] }> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return { issues: [{ message: 'the configuration must be an object', path: [] }] }
  const { combinationVersion, manifestDigest } = value as Record<string, unknown>
  const issues: Issue[] = []
  if (typeof combinationVersion !== 'string' || combinationVersion === '')
    issues.push({ message: 'a non-empty string', path: ['combinationVersion'] })
  if (typeof manifestDigest !== 'string' || !/^[0-9a-f]{64}$/.test(manifestDigest))
    issues.push({ message: 'a lowercase hex SHA-256', path: ['manifestDigest'] })
  return issues.length > 0
    ? { issues }
    : {
        value: {
          combinationVersion: combinationVersion as string,
          manifestDigest: manifestDigest as string,
        },
      }
}

export function createSessionMessageHandoffPlugin<P>(input: SessionMessageHandoffInput<P>) {
  return {
    name: 'session-handoff',
    inject: {
      [storageKey]: null,
      [tenantDomainLookupKey]: null,
      [agentAccessCheckKey]: null,
      [sessionKey]: { caller: 'coordinator' as const },
    },
    Config: {
      '~standard': { version: 1 as const, vendor: 'session-adapters', validate: parseConfig },
    },
    apply(ctx: Context, config: MessageHandoffConfig) {
      let stopped = false
      const session = ctx[sessionKey]
      const accessCheck = ctx[agentAccessCheckKey]
      const logger = ctx.logger(LOGGER)
      // Present when the assembly keeps owner domains apart; its row waits for the lookup.
      const sessionDomainLookup = ctx.get(sessionDomainLookupKey, false)
      const handoff = createMessageHandoff<P>(input, {
        storage: ctx[storageKey],
        tenantDomainLookup: ctx[tenantDomainLookupKey],
        ...(sessionDomainLookup === undefined ? {} : { sessionDomainLookup }),
        readWork: access => session.work.readWork(access as never),
        async check(access, operation, target) {
          let decision
          try {
            decision = await accessCheck.check({
              access: access as Access<unknown>,
              operation,
              target,
            })
          } catch (cause) {
            return fail(unavailable(`the access check threw: ${String(cause)}`))
          }
          return decision.kind === 'allowed'
            ? succeed(decision.evidence)
            : decision.kind === 'denied'
              ? fail(denied(operation))
              : fail(unavailable(decision.diagnostic))
        },
        combination: config,
        stopped: () => stopped,
      })
      const guard =
        <A extends unknown[], R>(call: (...args: A) => Reply<R>) =>
        async (...args: A): Reply<R> => {
          if (stopped) return fail(unavailable('the message handoff provider has stopped'))
          try {
            return await call(...args)
          } catch (cause) {
            logger.error(`a dependency threw: ${String(cause)}`)
            return fail(unavailable(`a dependency threw: ${String(cause)}`))
          }
        }
      new SessionMessageHandoff(ctx, {
        prepare: guard(input => handoff.prepare(input as Access<P> & HandoffPrepare)),
        lookup: guard(input => handoff.lookup(input as Access<P> & HandoffLookup)),
        exclude: guard(input => handoff.exclude(input as never)),
      })
      ctx.effect(() => () => {
        stopped = true
      })
    },
  }
}
