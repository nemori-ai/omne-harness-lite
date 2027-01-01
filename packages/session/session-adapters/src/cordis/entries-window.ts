import { createHash } from 'node:crypto'
import type {
  AgentExecutionId,
  AgentJournalEntries,
  Failure,
  JournalEntryItem,
} from '@omne-harness/agent-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import { fail, failureWords, succeed, type Outcome } from '@omne-harness/operation-result'
import type {
  DurableEvidence,
  RunId,
  SessionEntriesChannel,
  SessionEntriesItem,
  SessionEntriesObservation,
  SessionEntriesProgress,
  SessionEntriesStart,
  SessionFailure,
  SessionId,
  SessionOperationId,
  WorkSnapshot,
} from '@omne-harness/session-contract'
import { canonical } from '../testing/canonical.ts'
import { lasting, type Answered, type Retry } from './interpretation-retry.ts'
import type { PublishedTarget } from './published-queue.ts'

const ENTRY_PAGE = 256

type WindowItem<E> = Readonly<{ sequence: string; entry: E }>

export async function entriesAfter<P>(
  read: AgentJournalEntries<P>['read'],
  input: Readonly<{ principal: P; tenant: TenantId; execution: AgentExecutionId }>,
  position: string | null,
): Promise<Outcome<readonly JournalEntryItem[], Failure>> {
  const found: JournalEntryItem[] = []
  let after = position
  for (;;) {
    const page = await read({ ...input, after, limit: ENTRY_PAGE })
    if ('failure' in page) return page
    found.push(...page.ok.items)
    if (page.ok.caughtUp) return succeed(found)
    after = page.ok.next
  }
}

export function savedProgress(
  work: WorkSnapshot,
  run: RunId,
  execution: string,
  channel: SessionEntriesChannel,
): SessionEntriesProgress | undefined {
  return work.entriesProgress?.find(
    item => item.run === run && item.execution === execution && item.channel === channel,
  )
}

export const progressOf = (saved: SessionEntriesProgress | undefined) =>
  saved === undefined ? null : { through: saved.through, interpreted: saved.interpreted }

export type EntriesBatch<E> = Readonly<{
  owner: string
  tag: string
  tenant: TenantId
  tenantText: string
  session: SessionId
  run: RunId
  execution: string
  channel: SessionEntriesChannel
  revision: string
  saved: SessionEntriesProgress | undefined
  window: readonly WindowItem<E>[]
  items: readonly SessionEntriesItem[]
}>

// The head a round read is the revision it was taken at and the channel entries after the saved
// position; the entries before that position were attested by the commits that saved it.
export function entriesBatch<E>(
  batch: EntriesBatch<E>,
): Readonly<{ observation: SessionEntriesObservation; start: SessionEntriesStart }> {
  const { tenantText, execution, revision, saved, window, items } = batch
  const after = BigInt(saved?.through ?? '0')
  const from = saved?.position ?? null
  const digest = createHash('sha256')
    .update(canonical([tenantText, execution, revision, from, window.map(item => item.entry)]))
    .digest('hex')
  const executionEvidence: DurableEvidence = {
    owner: batch.owner,
    record: execution,
    revision,
    digest,
  }
  const range = {
    session: batch.session,
    run: batch.run,
    execution,
    channel: batch.channel,
    after: after.toString(),
    through: (after + BigInt(items.length)).toString(),
    position: window[items.length - 1]!.sequence,
    boundary: {
      execution,
      channel: batch.channel,
      revision,
      executionEvidence,
      count: (after + BigInt(window.length)).toString(),
    },
    items,
  } satisfies Omit<SessionEntriesObservation, 'operation' | 'tenant'>
  const operation = createHash('sha256')
    .update(canonical([`${batch.tag}/1`, tenantText, range]))
    .digest('hex')
  return {
    observation: {
      ...range,
      tenant: batch.tenant,
      operation: `${batch.tag}_${operation}` as SessionOperationId,
    },
    start: saved === undefined ? { kind: 'initial' } : { kind: 'saved', progress: saved },
  }
}

// Agent alone knows which of its failures a wait can change; Session has one kind for them all, so the others are marked.
export function agentFailure(read: string, failure: Failure): Answered<never> {
  switch (failure.kind) {
    case 'denied':
      return fail({ kind: 'denied', action: failure.action })
    case 'unavailable':
      return fail({ kind: 'unavailable', owner: failure.owner, diagnostic: failure.diagnostic })
    case 'not-ready':
    case 'busy':
    case 'changed':
    case 'stale-advance':
    case 'commit-unknown':
      return fail(answered(read, failure))
    case 'invalid':
    case 'unsupported':
    case 'conflict':
    case 'terminal':
    case 'reclaimed':
      return lasting(answered(read, failure))
  }
}

/** A record that is settled holds nothing the Session has not received. */
export const loadFailure = (failure: Failure, saved: SessionEntriesProgress | undefined) =>
  failure.kind === 'terminal'
    ? succeed({ progress: progressOf(saved), committed: false, waiting: 0 })
    : agentFailure('load', failure)

const answered = (read: string, failure: Failure): SessionFailure => ({
  kind: 'unavailable',
  owner: 'agent-journal',
  diagnostic: `${read} answered ${failureWords(failure)}`,
})

function failureText(failure: SessionFailure): string {
  const detail =
    'diagnostic' in failure
      ? failure.diagnostic
      : 'field' in failure
        ? `${failure.field}: ${failure.reason}`
        : null
  return detail === null ? failure.kind : `${failure.kind}: ${detail}`
}

export function consumptionReport(warn: (line: string) => void) {
  const failing = new Map<string, string>()
  const say = (execution: string, said: string): void =>
    warn(`the consumption of ${execution} answered ${said}`)
  return {
    ended({ execution }: PublishedTarget, answer: Answered<unknown>): void {
      failing.delete(execution)
      if ('failure' in answer) say(execution, failureText(answer.failure))
    },
    waits({ execution }: PublishedTarget, failure: SessionFailure, _next: Retry): void {
      const said = failureText(failure)
      if (failing.get(execution) !== said) say(execution, said)
      failing.set(execution, said)
    },
  }
}
