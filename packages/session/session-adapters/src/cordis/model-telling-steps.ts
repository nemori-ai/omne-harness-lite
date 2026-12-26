import {
  guidanceReservation,
  guidanceStorageOperation,
  reconcileGuidanceSubmission,
} from './guidance-recovery.ts'
import type { Failure } from '@omne-harness/agent-contract'
import type { SessionCommand, WorkSnapshot } from '@omne-harness/session-contract'
import {
  throughSessionLog,
  sessionCommandFacts,
  sessionCommitCommands,
} from '@omne-harness/session-storage-sql/participants'
import type { DomainRef } from '@omne-harness/sql-contract'
import { commitJournal, heardJournal, landedSessionCommand } from '../journal-commit.ts'
import { attachedChange } from './attached-change.ts'
import { createRegistering } from './contributed-commit.ts'
import { openContextScope, reminderOutcome } from './model-reminder-commit.ts'
import { workingDirectoryCommand } from './working-directory-commit.ts'
import type { Book, ModelTellingPorts, Told } from './model-telling.ts'

const failed = (failure: Failure): Extract<Told, { kind: 'answer' }> => ({
  kind: 'answer',
  value: { failure },
})
const down = (diagnostic: string) =>
  failed({ kind: 'unavailable', owner: 'session-log-journal', diagnostic })

function after(outcome: Parameters<typeof reminderOutcome>[0], subject: string): Told {
  const settled = reminderOutcome(outcome, subject)
  return typeof settled === 'string' ? { kind: 'again' } : failed(settled)
}

export function createModelTellingSteps<P, B extends Book>(ports: ModelTellingPorts<P, B>) {
  const { directory } = ports
  const resolved = new WeakMap<Book, string>()
  // Keep the exact command until its original commit has a definite answer.
  type Pending = Readonly<{
    command: SessionCommand
    advance: (() => void) | undefined
    singleAttempt: boolean
  }>
  const pending = new Map<string, Map<string, Pending>>()
  const storageOperation = (book: B, command: SessionCommand, singleAttempt: boolean) =>
    singleAttempt && 'expected' in command.input && command.input.expected !== undefined
      ? guidanceStorageOperation(book.session, command.input.operation, command.input.expected)
      : command.input.operation

  function settled(book: B, command: SessionCommand, advance?: () => void, singleAttempt = false) {
    const key = JSON.stringify([book.tenantText, book.session])
    const held = pending.get(key)
    held?.delete(command.input.operation)
    if (held?.size === 0) pending.delete(key)
    if (singleAttempt) resolved.set(book, storageOperation(book, command, true))
    advance?.()
  }

  async function commit(
    book: B,
    domain: DomainRef,
    command: SessionCommand,
    advance?: () => void,
    singleAttempt = false,
  ) {
    const operation = storageOperation(book, command, singleAttempt)
    const outcome = await throughSessionLog(
      { storage: ports.storage, domain, tenant: book.tenantText, session: book.session },
      () =>
        commitJournal({
          storage: ports.storage,
          domain,
          combination: ports.combination,
          operation,
          recall: 'never',
          commands: sessionCommitCommands([sessionCommandFacts(command, [])]),
          generations: ports.generations,
          ...(singleAttempt ? { singleAttempt: true } : {}),
        }),
      told => heardJournal(told, book.published),
    )
    const key = JSON.stringify([book.tenantText, book.session])
    const held = pending.get(key)
    if (outcome.kind === 'unknown') {
      const operations = held ?? new Map<string, Pending>()
      if (!operations.has(command.input.operation))
        operations.set(command.input.operation, { command, advance, singleAttempt })
      pending.set(key, operations)
    } else if (outcome.kind === 'committed' || outcome.kind === 'rolled-back')
      settled(book, command, outcome.kind === 'committed' ? advance : undefined, singleAttempt)
    return outcome
  }

  const register = createRegistering(ports, commit)

  async function submitGuidance(
    book: B,
    domain: DomainRef,
    command: Extract<SessionCommand, { kind: 'change' | 'commitDerived' }>,
    advance?: () => void,
  ) {
    const prepared = guidanceReservation(command)
    const reservation = await commit(book, domain, prepared.reserve)
    if (reservation.kind !== 'committed') return reservation
    return commit(book, domain, prepared.candidate, advance, true)
  }

  async function recover(
    book: B,
    domain: DomainRef,
    snapshot?: WorkSnapshot | null,
  ): Promise<Told> {
    const key = JSON.stringify([book.tenantText, book.session])
    const held = pending.get(key)?.values().next().value
    if (held !== undefined) {
      // No receipt is kept: whether the commit landed is read from the Session's own table first.
      const landed = await landedSessionCommand({
        storage: ports.storage,
        domain,
        combination: ports.combination,
        tenant: book.tenantText,
        session: book.session,
        operation: storageOperation(book, held.command, held.singleAttempt),
        generations: ports.generations,
      })
      if (landed === 'unknown')
        return down('whether the runtime context reminder landed is not known')
      if (landed === 'committed') {
        settled(book, held.command, held.advance, held.singleAttempt)
        return { kind: 'again' }
      }
      const outcome = reminderOutcome(
        await commit(book, domain, held.command, held.advance, held.singleAttempt),
      )
      return typeof outcome === 'string' ? { kind: 'again' } : failed(outcome)
    }
    return snapshot
      ? reconcileGuidanceSubmission(book, domain, snapshot, ports.storage, resolved, command =>
          commit(book, domain, command),
        )
      : null
  }

  async function refresh(
    book: B,
    domain: DomainRef,
    principal: P,
    snapshot: WorkSnapshot | null,
    step: string,
  ): Promise<Told> {
    const recovery = await recover(book, domain, snapshot)
    if (recovery !== null) return recovery
    if (directory === undefined) return null
    if (snapshot === null) return down('no Session snapshot to take the working directory from')
    const scope = openContextScope({ tenant: book.tenant, session: book.session, snapshot })
    if (scope === null) return down('the session has no open context scope')
    const { tenant, session } = book
    const refreshed = await directory.refresh({ principal, tenant, session, scope, snapshot })
    if (refreshed.kind === 'refreshed') return null
    if (refreshed.kind === 'unavailable') return down(refreshed.diagnostic)
    if (refreshed.kind === 'registration')
      return register(book, domain, refreshed.changes, snapshot.revision)
    if (refreshed.kind === 'commit' && refreshed.value.state === 'drb') {
      const { drb } = refreshed.value
      const change = await attachedChange(directory, { ...book, principal, snapshot, drb })
      if ('diagnostic' in change) return down(change.diagnostic)
      if (change.command !== null)
        return after(await commit(book, domain, change.command), 'what the session has attached')
    }
    const command = workingDirectoryCommand({
      tenant,
      session,
      scope,
      step,
      at: snapshot.revision,
      ...(refreshed.kind === 'guidance' ? { key: 'session.workspace-guidance' as const } : {}),
      value: refreshed.value,
    })
    const submit = refreshed.kind === 'guidance' ? submitGuidance : commit
    return after(await submit(book, domain, command), 'the working directory step commit')
  }

  return { commit, submitGuidance, recover, refresh }
}
