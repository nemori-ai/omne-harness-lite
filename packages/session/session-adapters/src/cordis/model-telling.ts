import type { Failure } from '@omne-harness/agent-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { ScopeRef } from '@omne-harness/runtime-context-contract'
import {
  deriveSessionOperation,
  segmentOf,
  type ModelViewBasis,
  type SessionCommand,
  type SessionId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import type { DomainRef, SqlStorage } from '@omne-harness/sql-contract'
import type {
  GenerationMemory,
  JournalCombination,
  JournalCommitResult,
} from '../journal-commit.ts'
import type { PublishedBatch } from '../journal/index.ts'
import { atLimit, type HandoffLimitNow } from './handoff-standing.ts'
import { projectionCommand } from './model-projection-commit.ts'
import {
  openContextScope,
  reminderCommand,
  reminderOutcome,
  reminderReadFailure,
} from './model-reminder-commit.ts'
import type { ModelReminders } from './model-reminders.ts'
import { createModelTellingSteps } from './model-telling-steps.ts'
import type { StepDirectory } from './working-directory-step.ts'

// Before a step takes its inputs the model is told the runtime context: the reminder is its own
// Session commit, and the step is written again on the revision it made.

export type Book = Readonly<{
  tenant: TenantId
  tenantText: string
  session: SessionId
  published: number | null
}>
type Scratch = Readonly<{ snapshot: WorkSnapshot | null; commands: readonly SessionCommand[] }>
const principalOf = <P>(write: object): P => (write as Readonly<{ principal: P }>).principal

/** What the write does next: go on, write again, or answer with the failure. */
export type Told =
  | null
  | Readonly<{ kind: 'again' }>
  | Readonly<{ kind: 'answer'; value: Readonly<{ failure: Failure }> }>

type Preparation = Exclude<Told, null> | Readonly<{ kind: 'ready'; basis: ModelViewBasis | null }>
const stepTell = (prepared: Preparation): Told => (prepared.kind === 'ready' ? null : prepared)

export type StepOpening<P> = Readonly<{
  reminders?: ModelReminders<P> | undefined
  directory?: StepDirectory<P> | undefined
  handoffLimit?: HandoffLimitNow<P> | undefined
}>

export type ModelTellingPorts<P, B extends Book> = StepOpening<P> &
  Readonly<{
    storage: SqlStorage
    combination: JournalCombination
    generations: GenerationMemory
    fault?: ((diagnostic: string) => void) | undefined
    read(book: B, domain: DomainRef): Promise<Outcome<WorkSnapshot | null, Failure>>
  }>

function begunStep(appended: readonly PublishedBatch[]): string | null {
  for (const batch of appended)
    for (const fact of batch.facts) if (fact.kind === 'step.begun') return String(fact.step)
  return null
}

const failed = (failure: Failure): Extract<Told, { kind: 'answer' }> => ({
  kind: 'answer',
  value: { failure },
})
const down = (diagnostic: string) =>
  failed({ kind: 'unavailable', owner: 'session-log-journal', diagnostic })

async function tellLimit<P, B extends Book>(
  ports: ModelTellingPorts<P, B>,
  commit: ReturnType<typeof createModelTellingSteps<P, B>>['commit'],
  at: Readonly<{ book: B; domain: DomainRef; principal: P; snapshot: WorkSnapshot }>,
): Promise<void> {
  const { book, domain, principal, snapshot } = at
  const { tenant, session } = book
  if (snapshot.limitTold === true) return
  const access = { tenant, session, principal }
  const limit = await atLimit(snapshot, access, ports.handoffLimit?.() ?? null)
  if (limit.kind !== 'spent') return
  const ordinal = segmentOf(snapshot)
  const operation = deriveSessionOperation({ kind: 'handoff-limit', session, ordinal })
  const input = { tenant, session, operation, limit: limit.most }
  const outcome = await commit(book, domain, { kind: 'noteHandoffLimit', input })
  const told = reminderOutcome(outcome, 'the word on the handoff limit')
  if (typeof told !== 'string')
    ports.fault?.(`the handoff limit is not told yet: ${JSON.stringify(told)}`)
}

const compacts = ({ commands }: Scratch): boolean =>
  commands.some(item => item.kind === 'commitDerived' && item.input.value.kind === 'compaction')

export function createModelTelling<P, B extends Book>(ports: ModelTellingPorts<P, B>) {
  const { reminders } = ports
  const { commit, submitGuidance, refresh } = createModelTellingSteps(ports)

  function forgetScope(book: B, snapshot: WorkSnapshot | null): void {
    const scope = snapshot && openContextScope({ ...book, snapshot })
    if (scope !== null) reminders?.forget({ tenant: book.tenant, scope })
  }

  async function prepareTell(
    book: B,
    domain: DomainRef,
    principal: P,
    snapshot: WorkSnapshot | null,
  ): Promise<Preparation> {
    if (reminders === undefined) return { kind: 'ready', basis: null }
    if (snapshot === null) return down('no Session snapshot to tell the model from')
    const scope = openContextScope({ tenant: book.tenant, session: book.session, snapshot })
    if (scope === null) return down('the session has no open context scope')
    const prepared = await reminders.prepare({
      session: book.session,
      principal,
      tenant: book.tenant,
      scope,
      segment: segmentOf(snapshot),
      at: String(snapshot.revision),
    })
    if ('failure' in prepared) return failed(reminderReadFailure(prepared.failure))
    if (prepared.ok.projection !== undefined) {
      const command = projectionCommand({
        tenant: book.tenant,
        session: book.session,
        scope,
        at: snapshot.revision,
        projection: prepared.ok.projection,
      })
      const settled = reminderOutcome(await submitGuidance(book, domain, command))
      return typeof settled === 'string' ? { kind: 'again' } : failed(settled)
    }
    const [message] = prepared.ok.messages
    if (message === undefined) {
      prepared.ok.advance()
      return { kind: 'ready', basis: prepared.ok.modelView ?? null }
    }
    const command = reminderCommand({
      tenant: book.tenant,
      session: book.session,
      scope,
      at: snapshot.revision,
      viewRevision: prepared.ok.viewRevision,
      message,
    })
    const submit = prepared.ok.modelView === undefined ? commit : submitGuidance
    const settled = reminderOutcome(await submit(book, domain, command, prepared.ok.advance))
    return typeof settled === 'string' ? { kind: 'again' } : failed(settled)
  }

  async function tellAnew(book: B, domain: DomainRef, principal: P): Promise<Told> {
    const fresh = await ports.read(book, domain)
    if ('failure' in fresh) return failed(fresh.failure)
    return (
      (await refresh(book, domain, principal, fresh.ok, 'compaction')) ??
      stepTell(await prepareTell(book, domain, principal, fresh.ok))
    )
  }

  return {
    async ensureHistory(
      book: B,
      domain: DomainRef,
      principal: P,
      expectedScope: ScopeRef,
    ): Promise<Outcome<ModelViewBasis | null, Failure>> {
      for (let attempt = 0; attempt < 16; attempt++) {
        const before = await ports.read(book, domain)
        if ('failure' in before) return before
        if (before.ok === null)
          return fail({
            kind: 'unavailable',
            owner: 'session-log-journal',
            diagnostic: 'the Session snapshot is missing',
          })
        const scope = openContextScope({
          tenant: book.tenant,
          session: book.session,
          snapshot: before.ok,
        })
        if (scope?.ref !== expectedScope.ref) return fail({ kind: 'changed' })
        const refreshed = await refresh(book, domain, principal, before.ok, 'request')
        if (refreshed?.kind === 'answer') return refreshed.value
        if (refreshed?.kind === 'again') continue
        const prepared = await prepareTell(book, domain, principal, before.ok)
        if (prepared.kind === 'answer') return prepared.value
        if (prepared.kind !== 'ready') continue
        const current = await ports.read(book, domain)
        if ('failure' in current) return current
        if (current.ok?.revision === before.ok.revision) return succeed(prepared.basis)
      }
      return fail({
        kind: 'unavailable',
        owner: 'session-log-journal',
        diagnostic: 'the workspace guidance revision kept changing',
      })
    },
    /** A read that fails fails the step; nothing told moves on unless its commit is accepted. */
    async beforeStep(
      book: B,
      domain: DomainRef,
      write: object,
      scratch: Scratch,
      appended: readonly PublishedBatch[],
    ): Promise<Told> {
      const step = begunStep(appended)
      if (step === null) return null
      const principal = principalOf<P>(write)
      return (
        (await refresh(book, domain, principal, scratch.snapshot, step)) ??
        stepTell(await prepareTell(book, domain, principal, scratch.snapshot))
      )
    },
    /** The request after a compaction is prepared in the same step: tell it in full right away. */
    async afterCompaction(
      book: B,
      domain: DomainRef,
      write: object,
      scratch: Scratch,
      outcome: JournalCommitResult,
    ): Promise<void> {
      if (!compacts(scratch) || outcome.kind === 'refused') return
      const { snapshot } = scratch
      const principal = principalOf<P>(write)
      if (outcome.kind === 'committed' && snapshot !== null)
        await tellLimit(ports, commit, { book, domain, principal, snapshot })
      if (reminders === undefined) return
      forgetScope(book, snapshot)
      if (outcome.kind !== 'committed') return
      const told = await tellAnew(book, domain, principal)
      // The original compaction remains committed. Resolving the next model view retries the repair.
      if (told?.kind === 'answer')
        ports.fault?.(
          `the runtime context after a compaction is not told yet: ${JSON.stringify(told.value.failure)}`,
        )
    },
  }
}
