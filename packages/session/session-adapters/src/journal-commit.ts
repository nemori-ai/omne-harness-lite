import { randomUUID } from 'node:crypto'
import type { Failure } from '@omne-harness/agent-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  sessionLookupAnswer,
  sessionLookupCommands,
  type SessionCommitHeard,
} from '@omne-harness/session-storage-sql/participants'
import {
  commitRejectionNature,
  type CommitRejectReason,
  type CommitRejectedV2,
  type CommitRequestV2,
  type CommittedV2,
  type DomainRef,
  type FactCommandV2,
  type RolledBackV2,
  type SqlIdentity,
  type SqlStorage,
} from '@omne-harness/sql-contract'

export type JournalCombination = Readonly<{ combinationVersion: string; manifestDigest: string }>

export type JournalCommitResult =
  | Readonly<{ kind: 'committed'; receipt: CommittedV2; recalled: boolean }>
  | Readonly<{ kind: 'rolled-back'; receipt: RolledBackV2 }>
  | Readonly<{ kind: 'unknown'; diagnostic: string; attempt: number }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>
  | Readonly<{ kind: 'refused'; reason: CommitRejectReason; said: string; diagnostic: string }>

const UNSUPPORTED: ReadonlySet<CommitRejectReason> = new Set([
  'combination_unregistered',
  'participant_not_in_combination',
])

type Refused = Extract<JournalCommitResult, { kind: 'refused' }>

// The reason the Agent reads is what the storage said: for a limit it names which one and by how much. The storage says identities and sizes only, so the line is disclosed.
export const refusalFailure = ({ reason, said }: Pick<Refused, 'reason' | 'said'>): Failure =>
  UNSUPPORTED.has(reason)
    ? { kind: 'unsupported' }
    : { kind: 'invalid', field: 'storage', reason: said, disclosed: said }

type Stop = RolledBackV2['responses'][number]

/** The reply that stopped a commit to read on; a failure when the same write is stopped again whatever comes. */
export function stoppedBy({ responses }: Pick<RolledBackV2, 'responses'>): Outcome<Stop, Failure> {
  const stop: Stop | undefined = responses.at(-1)
  if (stop === undefined)
    return fail({
      kind: 'unavailable',
      owner: 'session-log-journal',
      diagnostic: 'a rolled back receipt without a reply',
    })
  const { participant, reply } = stop
  const mayPass =
    reply.kind === 'failed'
      ? reply.category === 'participant_reported'
      : reply.kind !== 'unsupported'
  if (mayPass) return succeed(stop)
  const why = reply.kind === 'failed' ? reply.category : reply.kind
  const said = `${participant} stopped the commit: ${why}`
  return fail({ kind: 'invalid', field: 'storage', reason: said, disclosed: said })
}

export function heardJournal(
  outcome: JournalCommitResult,
  published: number | null,
): SessionCommitHeard {
  if (outcome.kind === 'unknown') return { kind: 'unknown' }
  if (outcome.kind !== 'committed') return { kind: 'not-applied' }
  return {
    kind: 'applied',
    receipt: outcome.receipt,
    recalled: outcome.recalled,
    journal: { published: published === null ? null : String(published) },
  }
}

export type JournalRecall = SqlIdentity['recall']

export type JournalCommitInput = Readonly<{
  storage: SqlStorage
  domain: DomainRef
  combination: JournalCombination
  operation: string
  recall: JournalRecall
  commands: readonly FactCommandV2[]
  generations: GenerationMemory
  singleAttempt?: true
}>

export type GenerationMemory = Map<string, number>

const memoryKey = (domain: DomainRef, operation: string): string =>
  [
    domain.scope.kind === 'tenant' ? `tenant:${domain.scope.tenant}` : 'system',
    domain.transactionDomain,
    operation,
  ].join('\0')

const identityOf = (
  domain: DomainRef,
  operation: string,
  attempt: number,
  recall: JournalRecall,
): SqlIdentity => ({
  scope: domain.scope,
  transactionDomain: domain.transactionDomain,
  operation,
  protocolVersion: '2',
  operationKey: `${operation}#${String(attempt)}`,
  ...(recall === undefined ? {} : { recall }),
})

export async function commitJournal(input: JournalCommitInput): Promise<JournalCommitResult> {
  const key = memoryKey(input.domain, input.operation)
  const result = await commitFrom(
    input,
    input.singleAttempt ? 1 : (input.generations.get(key) ?? 1),
  )
  if (result.outcome.kind === 'committed' || result.attempt === 1) input.generations.delete(key)
  else input.generations.set(key, result.attempt)
  return result.outcome
}

async function commitFrom(
  input: JournalCommitInput,
  first: number,
): Promise<Readonly<{ outcome: JournalCommitResult; attempt: number }>> {
  for (let attempt = first; ; attempt += 1) {
    const outcome = await commitGeneration(input, attempt)
    if (outcome !== 'rolled back') return { outcome, attempt }
  }
}

async function commitGeneration(
  input: JournalCommitInput,
  attempt: number,
): Promise<JournalCommitResult | 'rolled back'> {
  const request: CommitRequestV2 = {
    identity: identityOf(input.domain, input.operation, attempt, input.recall),
    ...input.combination,
    commands: input.commands,
  }
  const result = await input.storage.commit(request)
  switch (result.kind) {
    case 'committed': {
      const { recalled, ...receipt } = result
      return { kind: 'committed', receipt, recalled }
    }
    case 'rolled_back': {
      const { recalled, ...receipt } = result
      return recalled && !input.singleAttempt ? 'rolled back' : { kind: 'rolled-back', receipt }
    }
    case 'unknown':
      return { kind: 'unknown', diagnostic: result.diagnostic ?? '', attempt }
    case 'identity_conflict':
      if (result.existing.kind === 'rolled_back')
        return input.singleAttempt
          ? { kind: 'rolled-back', receipt: result.existing }
          : 'rolled back'
      return { kind: 'committed', receipt: result.existing, recalled: true }
    case 'rejected_before_accept':
      return beforeAccept(result)
  }
}

function beforeAccept({
  reason,
  diagnostic: words,
}: Pick<CommitRejectedV2, 'reason' | 'diagnostic'>): JournalCommitResult {
  const said = words ?? reason
  const diagnostic = `storage rejected the commit: ${said}`
  return commitRejectionNature(reason) === 'temporary'
    ? { kind: 'unavailable', diagnostic }
    : { kind: 'refused', reason, said, diagnostic }
}

// not-run does not prove the generation was sent and dropped: the storage cannot tell that from never sent. Only a caller that knows it sent it may read it so.
export type GenerationStanding = 'committed' | 'not-run' | 'settled' | 'unknown'

export async function standingOf(
  storage: SqlStorage,
  domain: DomainRef,
  operation: string,
  attempt: number,
  recall: JournalRecall,
): Promise<GenerationStanding> {
  try {
    const found = await storage.query(identityOf(domain, operation, attempt, recall))
    switch (found.kind) {
      case 'committed':
        return 'committed'
      case 'rolled_back':
      case 'not_committed':
        return 'not-run'
      case 'settled':
        return 'settled'
      case 'unknown':
        return 'unknown'
    }
  } catch {
    return 'unknown'
  }
}

/** Whether a Session command sent with no receipt landed: once its attempts settled, the Session's own table says. */
export async function landedSessionCommand(
  input: Readonly<{
    storage: SqlStorage
    domain: DomainRef
    combination: JournalCombination
    tenant: string
    session: string
    operation: string
    generations: GenerationMemory
  }>,
): Promise<'committed' | 'not-run' | 'unknown'> {
  const { storage, domain, operation } = input
  const key = memoryKey(domain, operation)
  const last = input.generations.get(key) ?? 1
  for (let attempt = 1; attempt <= last; attempt += 1)
    if ((await standingOf(storage, domain, operation, attempt, 'never')) !== 'settled')
      return 'unknown'
  const looked = await storage
    .commit({
      identity: {
        scope: domain.scope,
        transactionDomain: domain.transactionDomain,
        operation: 'session.lookup',
        protocolVersion: '2',
        operationKey: `lookup#${operation}#${randomUUID()}`,
        recall: 'never',
      },
      ...input.combination,
      commands: sessionLookupCommands(input.tenant, input.session, operation),
    })
    .catch(() => undefined)
  const answer = looked?.kind === 'committed' ? sessionLookupAnswer(looked.responses) : null
  if (answer?.kind === 'operation') input.generations.delete(key)
  return answer?.kind === 'operation'
    ? 'committed'
    : answer?.kind === 'unknown'
      ? 'not-run'
      : 'unknown'
}
