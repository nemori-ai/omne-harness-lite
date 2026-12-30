import {
  SESSION_ORDINARY_BASIS,
  sessionCommitCommands,
  sessionLookupCommands,
} from './commit-basis.ts'
import { createHash, randomUUID } from 'node:crypto'
import { tenantCodec, tenantEquals } from '@omne-harness/legal-identity'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import {
  childRecorded,
  commandDigest,
  mutationAccessRequest,
  readAccessRequest,
  type CommitReceipt,
  type ControlOperationResolution,
  type DurableEvidence,
  type GuardCommand,
  type MutationName,
  type OperationResolution,
  type SessionAccess,
  type SessionCommand,
  type SessionFailure,
  type SessionOperationId,
  commitWithinBudget,
  prepareIntakeTerms,
  type BudgetTerms,
  withIntakeTerms,
} from '@omne-harness/session-contract'
import {
  commitRejectionNature,
  type CommitRejectReason,
  type CommitRequestV2,
  type CommitResultV2,
  type FactCommandV2,
  type JsonValue,
  type QueryResultV2,
  type ReceiptV2,
  type SqlIdentity,
} from '@omne-harness/sql-contract'
import { blobDigest, canonicalText, decodeValue, encodeValue } from './codec.ts'
import { encodeCompact } from './compact-codec.ts'
import { OWNER } from './cursor.ts'
import {
  SESSION_PARTICIPANT,
  decodeSessionReply,
  executionRecordBlobFacts,
  sessionCommandFacts,
  sessionLookupAnswer,
  type SessionLookupAnswer,
} from './participants.ts'
import type { PrefixRow } from './worker/prefix-rows.ts'
import { heardOf, throughSessionLog } from './committed.ts'
import {
  failure,
  qualify,
  sessionDomainOf,
  unavailable,
  type Context,
  type TenantDomainRef,
  intakeBasisOf,
} from './context.ts'
import type {
  SessionProtectedBasis,
  SessionProtectedBasisSource,
  SessionProtectedCommit,
} from './protected-basis.ts'
import type { DomainRef } from '@omne-harness/sql-contract'
import { handAhead, type HandedCommand } from './handed-command.ts'
import { handOver, type Handed } from './related-handover.ts'

export type Expected = Readonly<{ operation: SessionOperationId; digest: string }>
type Found = Extract<SessionLookupAnswer, { kind: 'operation' }>
type Rest =
  | Readonly<{ kind: 'unknown' }>
  | Readonly<{ kind: 'not-committed'; exclusion: DurableEvidence }>

const identityOf = (domain: TenantDomainRef, operation: string, key: string): SqlIdentity => ({
  scope: domain.domain.scope,
  transactionDomain: domain.domain.transactionDomain,
  operation,
  protocolVersion: '2',
  operationKey: key,
})

const attemptOf = (
  domain: TenantDomainRef,
  session: string,
  operation: string,
  attempt: number,
): SqlIdentity => ({
  ...identityOf(domain, operation, JSON.stringify([session, operation, attempt])),
  recall: 'never',
})

type Submission = Omit<CommitRequestV2, 'identity'>
type Submit = () => Promise<Outcome<Submission, SessionFailure>>

const ordinaryOf = <P>(context: Context<P>, commands: readonly FactCommandV2[]): Submission => ({
  ...context.options.combination,
  commands: sessionCommitCommands(commands),
})

function handedBlob(value: unknown) {
  const payload = canonicalText(value)
  return { digest: blobDigest(payload), media: 'application/json', payload, shared: true }
}

function handedMessage(command: SessionCommand) {
  if (command.kind !== 'create' || command.input.creation.initial === null) return null
  return handedBlob(command.input.creation.initial.message)
}

// The graph and the first message of a create are kept once, by the owner of the content table, in the same commit. A commit takes one command of an owner, so both go in one.
function handedFacts(
  command: SessionCommand,
  message: ReturnType<typeof handedMessage>,
): readonly FactCommandV2[] {
  if (command.kind !== 'create') return []
  const { tenant, loopGraph } = command.input
  const graph = loopGraph === undefined ? [] : [handedBlob(loopGraph)]
  const blobs = [...graph, ...(message === null ? [] : [message])]
  return blobs.length === 0 ? [] : [executionRecordBlobFacts({ tenant, blobs })]
}

function protectedSubmission<P>(
  source: SessionProtectedBasisSource<P>,
  commit: SessionProtectedCommit<P>,
  ensure: (
    combination: SessionProtectedBasis['combination'],
  ) => Promise<Outcome<null, SessionFailure>>,
): Submit {
  return async () => {
    let basis: Awaited<ReturnType<SessionProtectedBasisSource<P>>>
    try {
      basis = await source(commit)
    } catch (error) {
      return failure(
        unavailable(
          `the protected basis source threw: ${error instanceof Error ? error.message : String(error)}`,
        ),
      )
    }
    if ('failure' in basis) return basis
    const { combination, commands } = basis.ok
    const held = await ensure(combination)
    if ('failure' in held) return held
    const own = [SESSION_PARTICIPANT, SESSION_ORDINARY_BASIS]
    if (commands.some(command => own.includes(command.participant)))
      return failure({
        kind: 'invalid',
        field: 'basis',
        reason: 'a protected basis carries no Session command and no ordinary basis',
      })
    return succeed({
      combinationVersion: combination.combinationVersion,
      manifestDigest: combination.manifestDigest,
      commands: [commit.session, ...commands],
    })
  }
}

const basisRegistered = new WeakMap<object, Map<string, Promise<Outcome<null, SessionFailure>>>>()

/** The combination a protected basis commits with is registered in the session domain it lands in,
 *  once per domain, before the commit that needs it. */
function ensureBasisCombination<P>(
  context: Context<P>,
  domain: DomainRef,
  _session: string,
  combination: SessionProtectedBasis['combination'],
): Promise<Outcome<null, SessionFailure>> {
  const { storage } = context.options
  let held = basisRegistered.get(storage)
  if (held === undefined) {
    held = new Map()
    basisRegistered.set(storage, held)
  }
  const key = `${domain.transactionDomain}\u0000${combination.combinationVersion}\u0000${combination.manifestDigest}`
  const cached = held.get(key)
  if (cached !== undefined) return cached
  const task = storage
    .registerCombination({
      scope: domain.scope,
      transactionDomain: domain.transactionDomain,
      combinationVersion: combination.combinationVersion,
      manifestDigest: combination.manifestDigest,
      participants: [...combination.participants],
    })
    .then(result => {
      if (result.kind === 'registered') return succeed(null)
      held.delete(key)
      return failure(
        unavailable(
          result.kind === 'rejected_before_accept'
            ? `basis combination rejected: ${result.reason}`
            : 'basis combination registration outcome unknown',
        ),
      )
    })
  held.set(key, task)
  return task
}

const sessionFacts = (facts: Readonly<Record<string, JsonValue>>): FactCommandV2 => ({
  participant: SESSION_PARTICIPANT,
  facts,
})

function markRecovered(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value
  const record = value as Record<string, unknown>
  const inner = record['receipt']
  if (typeof inner === 'object' && inner !== null && 'revision' in inner)
    return { ...record, receipt: { ...inner, recovered: true } }
  if ('revision' in record && 'first' in record && 'operation' in record)
    return { ...record, recovered: true }
  return value
}

export type Recall = (value: unknown) => unknown

function fromCommitted(
  receipt: ReceiptV2,
  expected: Expected,
  recall: boolean,
  mark: Recall = markRecovered,
): Outcome<unknown, SessionFailure> {
  const entry = receipt.responses.find(item => item.participant === SESSION_PARTICIPANT)
  if (entry?.reply.kind !== 'participated')
    return failure(unavailable('a committed receipt without a response'))
  const answer = decodeSessionReply(entry.reply)
  if (answer.kind !== 'participated') return failure(unavailable('an undecodable session reply'))
  if (answer.digest !== expected.digest)
    return failure({ kind: 'conflict', operation: expected.operation })
  if (recall || answer.recovered) return succeed(mark(answer.result))
  return succeed(answer.result)
}

function fromFound(
  found: Found,
  expected: Expected,
  mark: Recall,
): Outcome<unknown, SessionFailure> {
  if (found.digest !== expected.digest)
    return failure({ kind: 'conflict', operation: expected.operation })
  return succeed(mark(decodeValue(found.result)))
}

function fromRolledBack(receipt: ReceiptV2): Outcome<never, SessionFailure> {
  const stop = receipt.responses[receipt.responses.length - 1]?.reply
  if (stop === undefined || stop.kind === 'participated')
    return failure(unavailable('a rolled back receipt without a stopping response'))
  const decoded = decodeSessionReply(stop)
  switch (decoded.kind) {
    case 'stopped':
      return failure(decoded.failure)
    case 'unsupported':
      return failure({
        kind: 'invalid',
        field: 'command',
        reason: 'the participant does not support the facts',
      })
    case 'failed':
      return stop.kind === 'failed' && stop.category !== 'participant_reported'
        ? failure({ kind: 'invalid', field: 'storage', reason: stop.category })
        : failure(unavailable(`participant failed (${decoded.diagnostic})`))
    case 'participated':
      return failure(unavailable('a rolled back receipt without a stopping response'))
  }
}

// Others write down for good that a session refused a command; a broken domain says nothing of the command.
const refusesTheCommand = (reason: CommitRejectReason): boolean =>
  commitRejectionNature(reason) === 'definite' && reason !== 'domain_quarantined'

function fromResult(
  result: CommitResultV2,
  expected: Expected,
  mark: Recall,
): Outcome<unknown, SessionFailure> | 'next-attempt' {
  switch (result.kind) {
    case 'committed':
      return fromCommitted(result, expected, result.recalled, mark)
    case 'rolled_back':
      return result.recalled ? 'next-attempt' : fromRolledBack(result)
    case 'unknown':
      return failure({ kind: 'commit-unknown', operation: expected.operation })
    case 'identity_conflict':
      return result.existing.kind === 'rolled_back'
        ? 'next-attempt'
        : fromCommitted(result.existing, expected, true, mark)
    case 'rejected_before_accept':
      if (result.reason === 'writer_not_current')
        return failure({ kind: 'commit-unknown', operation: expected.operation })
      return refusesTheCommand(result.reason)
        ? failure({ kind: 'invalid', field: 'storage', reason: result.reason })
        : failure(unavailable(`storage rejected the commit: ${result.diagnostic ?? result.reason}`))
  }
}

const generationKey = (domain: TenantDomainRef, session: string, operation: string): string =>
  JSON.stringify([domain.text, domain.domain.transactionDomain, session, operation])

function saw(
  generations: Map<string, number>,
  key: string,
  attempt: number,
  kind: QueryResultV2['kind'],
): void {
  if (kind === 'committed') generations.delete(key)
  else if (kind === 'rolled_back' && attempt > (generations.get(key) ?? 0))
    generations.set(key, attempt)
}

type Settled = Extract<QueryResultV2, { kind: 'settled' }>

async function settledThrough<P>(
  context: Context<P>,
  domain: TenantDomainRef,
  session: string,
  operation: string,
  last: number,
): Promise<Settled | null> {
  let settled: Settled | null = null
  for (let attempt = 1; attempt <= last; attempt += 1) {
    const asked = await context.options.storage.query(
      attemptOf(domain, session, operation, attempt),
    )
    if (asked.kind !== 'settled') return null
    settled = asked
  }
  return settled
}

type Generation =
  | Readonly<{ kind: 'answered'; answer: Outcome<unknown, SessionFailure> }>
  | Readonly<{ kind: 'open'; attempt: number; identity: SqlIdentity }>

async function generationFrom<P>(
  context: Context<P>,
  domain: TenantDomainRef,
  session: string,
  expected: Expected,
  from: number,
  mark: Recall,
): Promise<Generation> {
  const { operation } = expected
  const unknown = {
    kind: 'answered',
    answer: failure({ kind: 'commit-unknown', operation }),
  } as const
  if ((await settledThrough(context, domain, session, operation, from)) === null) return unknown
  const found = await lookup(context, domain, session, operation, 'change')
  if ('failure' in found)
    return found.failure.kind === 'denied' ? { kind: 'answered', answer: found } : unknown
  if (found.ok !== null) return { kind: 'answered', answer: fromFound(found.ok, expected, mark) }
  return { kind: 'open', attempt: from, identity: attemptOf(domain, session, operation, from) }
}

export async function withCommitTime<P>(
  context: Context<P>,
  command: FactCommandV2,
): Promise<FactCommandV2> {
  const { clock } = context.options
  if (clock === undefined) return command
  let at: string
  try {
    const sample = await clock.sample()
    if ('failure' in sample) return command
    at = sample.ok.at
  } catch {
    return command
  }
  return { ...command, facts: { ...command.facts, at } }
}

const tooLarge = (result: CommitResultV2 | undefined): boolean =>
  result?.kind === 'rejected_before_accept' && result.reason === 'command_limit'

// What a creation adopts grows with the tools an Agent holds; every other command keeps to the bounds of its intake.
function isGrowing({ participant, facts }: FactCommandV2): boolean {
  if (participant !== SESSION_PARTICIPANT || facts['intent'] !== 'command') return false
  const { kind } = facts['command'] as Readonly<{ kind?: JsonValue }>
  return kind === 'create' || kind === 'completeInitialization'
}

const named = (
  commands: readonly FactCommandV2[],
  handed: HandedCommand,
): readonly FactCommandV2[] =>
  commands.map(command => (isGrowing(command) ? handed.command : command))

async function handedOver<P>(
  context: Context<P>,
  domain: TenantDomainRef,
  commands: readonly FactCommandV2[],
): Promise<HandedCommand | null> {
  const command = commands.find(isGrowing)
  const tenant = tenantCodec.parse(domain.text)
  if (command === undefined || !tenant.ok) return null
  const { storage, combination } = context.options
  return handAhead({ tenant: tenant.value, text: domain.text }, command, async facts => {
    const key = `handed#${randomUUID()}`
    const identity: SqlIdentity = {
      ...identityOf(domain, 'session.handed-command', key),
      recall: 'never',
    }
    const answer = await storage.commit({ identity, ...combination, commands: [facts] })
    return answer.kind === 'committed'
  })
}

type Attempted = Readonly<{
  settled: Outcome<unknown, SessionFailure>
  result?: CommitResultV2
}>

export async function commitFacts<P>(
  context: Context<P>,
  domain: TenantDomainRef,
  session: string,
  expected: Expected,
  commands: readonly FactCommandV2[],
  mark: Recall = markRecovered,
  submit?: Submit,
): Promise<Outcome<unknown, SessionFailure>> {
  const send = (sent: readonly FactCommandV2[]) =>
    attempted(context, domain, session, expected, sent, mark, submit)
  const whole = await send(commands)
  const handed = tooLarge(whole.result) ? await handedOver(context, domain, commands) : null
  if (handed === null) return whole.settled
  const { settled, result } = await send(named(commands, handed))
  if (result?.kind !== 'unknown') await handed.discard()
  return settled
}

async function attempted<P>(
  context: Context<P>,
  domain: TenantDomainRef,
  session: string,
  expected: Expected,
  commands: readonly FactCommandV2[],
  mark: Recall,
  submit?: Submit,
): Promise<Attempted> {
  const { operation } = expected
  const { storage } = context.options
  const { generations } = context
  const key = generationKey(domain, session, operation)
  for (let attempt = (generations.get(key) ?? 0) + 1; ; attempt += 1) {
    let identity: SqlIdentity
    let submission: Submission
    if (submit === undefined) {
      identity = attemptOf(domain, session, operation, attempt)
      submission = ordinaryOf(context, commands)
    } else {
      const slot = await generationFrom(context, domain, session, expected, attempt, mark)
      if (slot.kind === 'answered') return { settled: slot.answer }
      const asked = await submit()
      if ('failure' in asked) {
        const again = await generationFrom(context, domain, session, expected, slot.attempt, mark)
        return { settled: again.kind === 'answered' ? again.answer : asked }
      }
      attempt = slot.attempt
      identity = slot.identity
      submission = asked.ok
    }
    const result = await throughSessionLog(
      {
        storage,
        domain: domain.domain,
        tenant: domain.text,
        session,
        ...(context.options.workCache === undefined ? {} : { bounds: context.options.workCache }),
      },
      () => storage.commit({ identity, ...submission }),
      heardOf,
    )
    if (result.kind === 'committed' || result.kind === 'rolled_back')
      saw(generations, key, attempt, result.kind)
    else if (result.kind === 'identity_conflict')
      saw(generations, key, attempt, result.existing.kind)
    const settled = fromResult(result, expected, mark)
    if (settled !== 'next-attempt') return { settled, result }
  }
}

export async function commit<P, K extends MutationName>(
  context: Context<P>,
  input: Readonly<{
    access: SessionAccess<P>
    command: Extract<SessionCommand, { kind: K }>
    guards: readonly GuardCommand[]
  }>,
): Promise<Outcome<unknown, SessionFailure>> {
  const command: SessionCommand = input.command
  const access: SessionAccess<P> | undefined = input.access
  if (
    access === undefined ||
    !tenantEquals(access.tenant, command.input.tenant) ||
    access.session !== command.input.session
  )
    return failure({ kind: 'denied', action: command.kind })
  const allowed = await context.access(mutationAccessRequest(access, command))
  if ('failure' in allowed) return allowed
  const domain = await sessionDomainOf(context, command.input.tenant, command.input.session)
  if ('failure' in domain) return domain
  const handed = await handOver(context, command, domain.ok, (to, rows) =>
    submitPrefix(context, to, command.input.tenant, rows),
  )
  if ('failure' in handed) return handed
  const basis = { access, allowed: allowed.ok, domain: domain.ok }
  const carried = handed.ok === null ? {} : { carried: handed.ok.carried }
  const settled = await commitWithinBudget(context.options.budget, command, budget =>
    commitAllowed(context, { command, guards: input.guards, ...carried }, { ...basis, budget }),
  )
  return handed.ok === null || 'failure' in settled
    ? settled
    : recordedByParent(context, command, handed.ok.there, settled)
}

async function submitPrefix<P>(
  context: Context<P>,
  domain: TenantDomainRef,
  tenant: SessionCommand['input']['tenant'],
  rows: readonly PrefixRow[],
): Promise<boolean> {
  const identity: SqlIdentity = {
    ...identityOf(domain, 'session.prefix', `prefix#${randomUUID()}`),
    recall: 'never',
  }
  const kept = rows.filter(row => row.t !== 'blob')
  const blobs = rows.flatMap(row =>
    row.t === 'blob'
      ? [{ digest: row.digest, media: row.media, payload: row.payload, shared: true }]
      : [],
  )
  const commands = [
    sessionFacts({ intent: 'prefix-import', tenant: domain.text, rows: kept as never }),
    ...(blobs.length === 0 ? [] : [executionRecordBlobFacts({ tenant, blobs })]),
  ]
  const result = await context.options.storage.commit({
    identity,
    ...context.options.combination,
    commands: sessionCommitCommands(commands),
  })
  return result.kind === 'committed'
}

/** The parent keeps a domain of its own: it records the child in a commit of its own, under the
 *  operation derived for it, and the create is not answered as done before that commit is. */
async function recordedByParent<P>(
  context: Context<P>,
  command: SessionCommand,
  there: TenantDomainRef,
  settled: Outcome<unknown, SessionFailure>,
): Promise<Outcome<unknown, SessionFailure>> {
  const record = command.kind === 'create' ? childRecorded(command.input) : null
  if (record === null) return settled
  const facts = sessionFacts({ intent: 'child-record', command: encodeCompact(command) })
  const done = await commitFacts(
    context,
    there,
    record.parent,
    { operation: record.operation, digest: commandDigest(command) },
    [await withCommitTime(context, facts)],
  )
  return 'failure' in done
    ? failure(
        unavailable(
          `the session is created; its parent has not recorded it yet: ${JSON.stringify(done.failure)}`,
        ),
      )
    : settled
}

type Allowed<P> = Extract<Awaited<ReturnType<Context<P>['access']>>, { ok: unknown }>['ok']

// The part of a commit that runs again with the budget once the decider says it depends on it.
async function commitAllowed<P>(
  context: Context<P>,
  input: Readonly<{
    command: SessionCommand
    guards: readonly GuardCommand[]
    carried?: Handed['carried']
  }>,
  basis: Readonly<{
    access: SessionAccess<P>
    allowed: Allowed<P>
    domain: TenantDomainRef
    budget: BudgetTerms | undefined
  }>,
): Promise<Outcome<unknown, SessionFailure>> {
  const { command } = input
  const { access, allowed, domain, budget } = basis
  const message = handedMessage(command)
  let facts: FactCommandV2
  try {
    const terms = prepareIntakeTerms(command, {
      ...intakeBasisOf(context, allowed.subject, budget),
      access: 'allowed',
    })
    const guards = withIntakeTerms(input.guards, terms)
    const body = message?.digest ?? null
    const base = sessionCommandFacts(command, guards, context.intakeLimits, null, body)
    const carried = input.carried === undefined ? {} : { carried: encodeValue(input.carried) }
    facts = {
      ...base,
      facts: { ...base.facts, evidence: encodeValue(allowed.evidence), ...carried },
    }
  } catch (error) {
    return failure({
      kind: 'invalid',
      field: 'command',
      reason: error instanceof Error ? error.message : 'not JSON data',
    })
  }
  facts = await withCommitTime(context, facts)
  const expected = { operation: command.input.operation, digest: commandDigest(command) }
  const source = context.options.protectedBasis
  if (
    source === undefined ||
    command.kind !== 'change' ||
    command.input.declaration.kind !== 'permission-assignment'
  )
    return commitFacts(context, domain, command.input.session, expected, [
      ...handedFacts(command, message),
      facts,
    ])
  const qualification = allowed.writeQualification
  if (qualification === undefined) return failure({ kind: 'denied', action: command.kind })
  return commitFacts(
    context,
    domain,
    command.input.session,
    expected,
    [facts],
    markRecovered,
    protectedSubmission(source, { access, command, qualification, session: facts }, combination =>
      ensureBasisCombination(context, domain.domain, command.input.session, combination),
    ),
  )
}

async function lookup<P>(
  context: Context<P>,
  domain: TenantDomainRef,
  session: string,
  operation: SessionOperationId,
  action: string,
): Promise<Outcome<Found | null, SessionFailure>> {
  const identity: SqlIdentity = {
    ...identityOf(domain, 'session.lookup', `lookup#${operation}#${randomUUID()}`),
    recall: 'never',
  }
  const result = await context.options.storage.commit({
    identity,
    ...context.options.combination,
    commands: sessionLookupCommands(domain.text, session, operation),
  })
  if (result.kind !== 'committed')
    return failure(unavailable(`the receipt lookup did not commit: ${result.kind}`))
  const answer = sessionLookupAnswer(result.responses)
  if (answer === null) return failure(unavailable('the receipt lookup has no Session answer'))
  if (answer.kind === 'no-session') return failure({ kind: 'denied', action })
  return succeed(answer.kind === 'operation' ? answer : null)
}

export async function afterWrites(
  { storage, combination }: Pick<Context<unknown>['options'], 'storage' | 'combination'>,
  domain: TenantDomainRef,
  session: string,
): Promise<boolean> {
  const answer = await storage.commit({
    identity: {
      ...identityOf(domain, 'session.lookup', `settled#${randomUUID()}`),
      recall: 'never',
    },
    ...combination,
    commands: sessionLookupCommands(domain.text, session, 'settled'),
  })
  const wasNeverWritten =
    answer.kind === 'rejected_before_accept' && answer.reason === 'combination_unregistered'
  return answer.kind === 'committed' || wasNeverWritten
}

type Looked = Readonly<{ found: Found | null; rest: Rest | null }>

async function resolve<P>(
  context: Context<P>,
  access: SessionAccess<P>,
  operation: SessionOperationId,
  name: 'queryOperation' | 'queryControlOperation',
): Promise<Outcome<Looked, SessionFailure>> {
  const decided = await qualify(context, readAccessRequest(access, name))
  if ('failure' in decided) return decided
  const domain = await sessionDomainOf(context, access.tenant, access.session)
  if ('failure' in domain) return domain
  const { session } = access
  const found = await lookup(context, domain.ok, session, operation, name)
  if ('failure' in found) return found
  if (found.ok !== null) return succeed({ found: found.ok, rest: null })
  const last = (context.generations.get(generationKey(domain.ok, session, operation)) ?? 0) + 1
  const settled = await settledThrough(context, domain.ok, session, operation, last)
  if (settled === null) return succeed({ found: null, rest: { kind: 'unknown' } })
  const again = await lookup(context, domain.ok, session, operation, name)
  if ('failure' in again) return again
  if (again.ok !== null) return succeed({ found: again.ok, rest: null })
  return succeed({
    found: null,
    rest: {
      kind: 'not-committed',
      exclusion: {
        owner: OWNER,
        record: `${domain.ok.domain.transactionDomain}/${operation}`,
        revision: '1',
        digest: `sha256:${createHash('sha256').update(canonicalText(settled)).digest('hex')}`,
      },
    },
  })
}

type Unfound = ControlOperationResolution & OperationResolution

function unfound(rest: Rest): Outcome<Unfound, SessionFailure> {
  switch (rest.kind) {
    case 'not-committed':
    case 'unknown':
      return succeed({ kind: 'unknown' })
  }
}

export async function queryOperation<P>(
  context: Context<P>,
  input: SessionAccess<P> & Readonly<{ operation: SessionOperationId }>,
): Promise<Outcome<OperationResolution, SessionFailure>> {
  const looked = await resolve(context, input, input.operation, 'queryOperation')
  if ('failure' in looked) return looked
  const { found, rest } = looked.ok
  if (found === null) return unfound(rest as Rest)
  if (found.form === 'control' || found.form === 'answer' || found.form === 'log')
    return failure({ kind: 'conflict', operation: input.operation })
  return succeed({ kind: 'committed', receipt: decodeValue(found.receipt) as CommitReceipt })
}

export async function queryControlOperation<P>(
  context: Context<P>,
  input: SessionAccess<P> & Readonly<{ operation: SessionOperationId }>,
): Promise<Outcome<ControlOperationResolution, SessionFailure>> {
  const looked = await resolve(context, input, input.operation, 'queryControlOperation')
  if ('failure' in looked) return looked
  const { found, rest } = looked.ok
  if (found === null) return unfound(rest as Rest)
  if (found.form === 'batch' || found.form === 'entries' || found.form === 'log')
    return failure({ kind: 'conflict', operation: input.operation })
  return succeed({ kind: 'committed', receipt: decodeValue(found.result) as never })
}
