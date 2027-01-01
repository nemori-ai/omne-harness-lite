import { fail, succeed } from '@omne-harness/operation-result'
import { canonicalDigest } from '@omne-harness/tool'
import {
  encodeToolInvocationRef,
  resolveToolInvocationRef,
  type Access,
  type InvocationAccess,
  type Reply,
  type SearchArguments,
  type ToolCatalog,
  type ToolConsumerProfile,
  type ToolDefiniteFailure,
  type ToolFixedReadArguments,
  type ToolForwardIntent,
  type ToolInvocation,
  type ToolInvocationRef,
  type ToolInvokeRequest,
  type ToolResult,
  type ToolResultVersion,
  type ToolRuntime,
  type ToolState,
  type ToolsCapability,
  type ToolsExecuteAnswer,
} from '@omne-harness/tool-contract'
import {
  attachToolsCapability,
  type ToolExecutionScope,
  type ToolForwardOutcome,
  type ToolForwardParent,
  type ToolForwardRuntime,
  type ToolMessageContentBlock,
} from '@omne-harness/tool-contract/provider'
import { invocationSourceIdentities } from './invocation-source.ts'
import {
  FORWARDING_SOURCE,
  forwardIntentOf,
  forwardingIntentDigest,
  OTHER_TARGET,
  TOOL_FORWARDING_OWNER,
} from './invocation-forwarding.ts'
import { createLocalTextResults } from './text-results.ts'

type MessageResult = ToolResult<ToolMessageContentBlock>
type ResultReader<P> = Readonly<{
  present(
    input: Access<P> & Readonly<{ reference: ToolInvocationRef; result: ToolResultVersion }>,
  ): Promise<MessageResult>
  read(input: Access<P> & Readonly<{ arguments: ToolFixedReadArguments }>): Promise<MessageResult>
}>
export type LocalToolForwardingInput<P> = Readonly<{
  runtime():
    | Readonly<{ queries: Pick<ToolRuntime<P, ToolMessageContentBlock>['queries'], 'lookup'> }>
    | undefined
  forwarding(): ToolForwardRuntime<P> | undefined
  catalog(): ToolCatalog<P> | undefined
  consumer(parent: ToolForwardParent<P>): Reply<ToolConsumerProfile>
  prepareTarget(parent: ToolForwardParent<P>, intent: ToolForwardIntent): Reply<ToolInvokeRequest>
  reader(): ResultReader<P> | undefined
  isProgram?(intent: ToolForwardIntent): boolean
  attemptMs: number
}>
export type LocalToolForwarding<P> = Readonly<{
  bind(parent: ToolForwardParent<P>, scope: ToolExecutionScope): ToolExecutionScope
  close(): Promise<Readonly<{ pending: 0; unknown: number }>>
}>
const unavailable = (dependency: string) => ({
  kind: 'unavailable' as const,
  dependency,
  diagnostic: 'The Tools capability or its current provider is unavailable.',
})
export const SUSPENDED_NOTE =
  "The target waits at a checkpoint: for the person's answer on a card in 待你决定, or for work it started elsewhere. Tell the person it waits, and read it again later."

const READ_NOTES: Readonly<Record<string, string>> = {
  suspended: SUSPENDED_NOTE,
  'not-executed': 'The target did not run and never will. Call it again if it is still needed.',
  'association-unknown':
    'Whether the target was taken cannot be told now. Read this slot again before you call it again.',
  'no-record':
    'No record of this call is kept: it was never taken, or it ended long ago and its outcome was already given to this conversation. Look for the outcome in the conversation, or check what the call would have changed. Do not make it again before that.',
}

function readNoteOf(value: object): string | undefined {
  const { kind, reason } = value as Readonly<Record<string, unknown>>
  return READ_NOTES[String(kind === 'pending' ? reason : kind)]
}

const statusResult = (value: object): MessageResult => {
  const note = readNoteOf(value)
  const shown = note === undefined ? value : { ...value, note }
  const result = createLocalTextResults().text(JSON.stringify(shown))
  if ('failure' in result) throw new Error('Cannot render Tools capability status')
  return result.ok
}

/** TL-75: a search for what a program can call is the catalog's own filter for program calls. */
function searchOf(
  { programmable, ...asked }: SearchArguments,
  kind: ToolInvocation['kind'],
): SearchArguments & Readonly<{ invocation: ToolInvocation['kind'] }> {
  return { ...asked, invocation: programmable === true ? 'programmatic' : kind }
}

function pauseFor(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (signal.aborted) return resolve()
    const timer = setTimeout(done, ms)
    function done() {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    signal.addEventListener('abort', done, { once: true })
  })
}

type Bounded<T> = [work: Promise<T>, fallback: () => T, last?: () => Promise<T> | undefined]

// `last`: at the bound, a work that can still answer at once is waited for instead of the fallback.
function boundedBy<T>(
  attemptMs: number,
  lifetime: AbortSignal,
  ...[work, fallback, last]: Bounded<T>
): Promise<T> {
  return new Promise((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer)
      lifetime.removeEventListener('abort', aborted)
    }
    const aborted = () => {
      finish()
      resolve(fallback())
    }
    const timedOut = () => {
      const looking = lifetime.aborted ? undefined : last?.()
      if (looking === undefined) return aborted()
      finish()
      void looking.then(resolve, reject)
    }
    const timer = setTimeout(timedOut, Math.min(attemptMs, 2_147_483_647))
    lifetime.addEventListener('abort', aborted, { once: true })
    void work.then(
      value => {
        finish()
        resolve(value)
      },
      error => {
        finish()
        reject(error)
      },
    )
    if (lifetime.aborted) aborted()
  })
}

type PendingAnswer = Extract<ToolsExecuteAnswer, { kind: 'pending' }>
type LookedAt = ToolsExecuteAnswer | Readonly<{ kind: 'no-record'; reference: ToolInvocationRef }>

const isDenied = (answer: LookedAt): boolean =>
  answer.kind === 'rejected' && answer.failure.kind === 'denied'

function pendingReasonOf(
  state: Readonly<{ phase: string; foreground?: unknown }>,
  reason: PendingAnswer['reason'],
): PendingAnswer['reason'] {
  const { foreground } = state as Readonly<{ foreground?: { kind?: unknown } | null }>
  if (foreground?.kind === 'background') return 'background'
  return state.phase === 'suspended' ? 'suspended' : reason
}

const isLookedAgain = (answer: ToolsExecuteAnswer): answer is PendingAnswer =>
  answer.kind === 'pending' && (answer.reason === 'waiting' || answer.reason === 'suspended')

// A target that goes on in the foreground is looked at again, backing off, and once more at the bound for a result settled since.
async function settledWithin(
  first: ToolsExecuteAnswer,
  attempt: AbortSignal,
  live: () => boolean,
  look: (pending: PendingAnswer) => Promise<ToolsExecuteAnswer>,
  longestPauseMs: () => number,
): Promise<ToolsExecuteAnswer> {
  let current = first
  for (let pause = 5; isLookedAgain(current); pause = Math.min(pause * 2, longestPauseMs())) {
    await pauseFor(pause, attempt)
    if (!live()) return current
    current = await look(current)
    if (attempt.aborted) return current
  }
  return current
}

function patienceOf(attempt: AbortController, isProgram: boolean) {
  let isBegun = false
  let longest = 80
  return {
    longestPauseMs: () => longest,
    begin: () => void (isBegun = true),
    expire(): boolean {
      longest = 1000
      if (isBegun && !isProgram) attempt.abort()
      return isBegun
    },
  }
}

const isForwardedAgain = (outcome: ToolForwardOutcome): boolean =>
  outcome.kind === 'association-unknown' ||
  (outcome.kind === 'rejected' && isSourceAway(outcome.failure))
const isSourceAway = (failure: ToolDefiniteFailure): boolean =>
  failure.kind === 'unavailable' && failure.dependency === FORWARDING_SOURCE

async function forwardedWithin(
  attempt: AbortSignal,
  forward: () => Promise<ToolForwardOutcome>,
): Promise<ToolForwardOutcome> {
  for (let pause = 25; ; pause = Math.min(pause * 2, 1000)) {
    const outcome = await forward()
    if (!isForwardedAgain(outcome)) return outcome
    await pauseFor(pause, attempt)
    if (attempt.aborted) return outcome
  }
}

type Unfinished = Extract<ToolsExecuteAnswer, { kind: 'pending' | 'association-unknown' }>
const isUnfinished = (answer: ToolsExecuteAnswer): answer is Unfinished =>
  answer.kind === 'pending' || answer.kind === 'association-unknown'

/** A look that could not be made says nothing of a target that was taken: a definite refusal does. */
const seenOr = <T extends ToolsExecuteAnswer>(before: T, looked: ToolsExecuteAnswer) =>
  looked.kind === 'rejected' && looked.failure.kind === 'unavailable' ? before : looked

const isUnconfirmed = (answer: ToolsExecuteAnswer): boolean =>
  answer.kind === 'association-unknown' ||
  (answer.kind === 'pending' && answer.reason === 'commit-unknown')

function heldAnswer(outcome: ToolForwardOutcome, parent: ToolInvocationRef): ToolsExecuteAnswer {
  if (outcome.kind === 'accepted' || outcome.kind === 'commit-unknown') {
    const reason = outcome.kind === 'accepted' ? 'waiting' : 'commit-unknown'
    return { kind: 'pending', reference: outcome.reference, parent, reason }
  }
  if (isForwardedAgain(outcome)) return { kind: 'association-unknown', parent }
  return outcome.kind === 'rejected' ? outcome : { kind: 'not-executed', parent }
}

async function heldBy<P>(
  forwarding: ToolForwardRuntime<P> | undefined,
  parent: InvocationAccess<P>,
): Promise<ToolsExecuteAnswer> {
  const outcome = await forwarding?.resume(parent)
  return heldAnswer(outcome ?? { kind: 'association-unknown' }, parent.reference)
}

type Asking<P> = Readonly<{
  forwarding: ToolForwardRuntime<P> | undefined
  parent: ToolForwardParent<P>
  looks: Readonly<{
    held: () => Promise<ToolsExecuteAnswer>
    present: (pending: PendingAnswer) => Promise<ToolsExecuteAnswer>
  }> | null
}>

async function leaving<P>(
  answer: Unfinished,
  { forwarding, parent, looks }: Asking<P>,
): Promise<ToolsExecuteAnswer> {
  if (looks === null) return answer
  const left = await forwarding?.leave?.(parent)
  if (left === 'not-executed') return { kind: 'not-executed', parent: answer.parent }
  const held = answer.kind === 'pending' ? answer : await looks.held()
  if (held.kind !== 'pending') return seenOr(answer, held)
  if (left === 'told') return { ...held, told: true }
  return left === 'received' ? looks.present(held) : held
}

async function answering<P>(
  answer: ToolsExecuteAnswer,
  asking: Asking<P>,
): Promise<ToolsExecuteAnswer> {
  const { forwarding, parent } = asking
  const result = isUnfinished(answer) ? await leaving(answer, asking) : answer
  if (result.kind === 'completed') forwarding?.presented?.(parent)
  const isTold = result.kind === 'pending' && result.told === true
  if (isUnfinished(result) && !isTold) forwarding?.undecided?.(parent)
  return result
}

type Settled = Extract<ToolState, { phase: 'settled' }>

/** What came of a target that was not forwarded is nothing the place it was forwarded from would wait for. */
async function isReceived<P>(
  forwarding: ToolForwardRuntime<P> | undefined,
  { state, ...target }: Access<P> & Readonly<{ reference: ToolInvocationRef; state: Settled }>,
): Promise<boolean> {
  const { delivery, result } = state
  if (delivery?.kind !== 'pending' || delivery.consumer.owner !== TOOL_FORWARDING_OWNER) return true
  const { consumer } = delivery
  return (await forwarding?.received({ ...target, result, consumer })) ?? false
}

const lookingAt =
  <P>(input: LocalToolForwardingInput<P>, access: Access<P>) =>
  async (asked: PendingAnswer): Promise<LookedAt> => {
    const { reference } = asked
    const runtime = input.runtime()
    if (runtime === undefined) return asked
    const at = { ...access, reference }
    const current = await runtime.queries.lookup(at)
    if ('failure' in current)
      return current.failure.kind === 'commit-unknown'
        ? { ...asked, reason: 'commit-unknown' }
        : { kind: 'rejected', failure: current.failure }
    if (current.ok.kind !== 'found') return { kind: 'no-record', reference }
    const { state } = current.ok
    if (state.phase !== 'settled') {
      const { note } = state.label
      const seen = { ...asked, reason: pendingReasonOf(state, asked.reason) }
      return note === undefined ? seen : { ...seen, note }
    }
    const reader = input.reader()
    // The target ran: without a reader its result is read later, never answered as refused.
    if (reader === undefined) return asked
    if (!(await isReceived(input.forwarding(), { ...at, state })))
      return { ...asked, reason: 'waiting' }
    const { result } = state
    return { kind: 'completed', reference, result, value: await reader.present({ ...at, result }) }
  }

async function undecidedAtLast<P>(
  forwarding: ToolForwardRuntime<P> | undefined,
  unresolved: ReadonlyMap<ToolInvocationRef, Access<P>['tenant']>,
): Promise<number> {
  const left = await Promise.all(
    [...unresolved].map(async ([reference, tenant]) => {
      const parent = resolveToolInvocationRef(reference, tenant)
      if ('failure' in parent) return 'untold'
      const asked = forwarding?.leave?.({ tenant, call: parent.ok.call })
      return (await asked?.catch(() => 'untold' as const)) ?? 'untold'
    }),
  )
  return left.filter(kind => kind === 'untold').length
}

export function createLocalToolForwarding<P>(
  input: LocalToolForwardingInput<P>,
): LocalToolForwarding<P> {
  if (!Number.isSafeInteger(input.attemptMs) || input.attemptMs <= 0)
    throw new TypeError('attemptMs: range')
  let closed = false
  const unresolved = new Map<ToolInvocationRef, Access<P>['tenant']>()
  const pending = new Set<Promise<unknown>>()
  const scopes = new Set<() => void>()
  let closing: ReturnType<LocalToolForwarding<P>['close']> | undefined
  const track = <T>(promise: Promise<T>): Promise<T> => {
    const ended = () => pending.delete(promise)
    pending.add(promise)
    void promise.then(ended, ended)
    return promise
  }
  return {
    bind(parent, scope) {
      const admission = invocationSourceIdentities(parent.tenant, parent.request.consumer).admission
      const encoded = encodeToolInvocationRef({
        tenant: parent.tenant,
        call: parent.call,
        admission,
      })
      if ('failure' in encoded) throw new TypeError('Invalid parent invocation identity')
      const reference = encoded.ok
      const lifetime = new AbortController()
      const stop = () => {
        lifetime.abort()
        scopes.delete(stop)
        scope.context.signal.removeEventListener('abort', stop)
      }
      scopes.add(stop)
      scope.context.signal.addEventListener('abort', stop, { once: true })
      if (closed || scope.context.signal.aborted) stop()
      const live = () => !closed && !lifetime.signal.aborted
      const rejected = (): ToolsExecuteAnswer => ({
        kind: 'rejected',
        failure: unavailable('tools-capability'),
      })
      const bounded = <T>(...work: Bounded<T>) =>
        boundedBy(input.attemptMs, lifetime.signal, ...work)
      const access = { principal: parent.principal, tenant: parent.tenant }
      const look = lookingAt(input, access)
      const present = async (asked: PendingAnswer): Promise<ToolsExecuteAnswer> => {
        const looked = await look(asked)
        return looked.kind === 'no-record' ? { ...asked, reason: 'commit-unknown' } : looked
      }
      const awaited = async (asked: PendingAnswer) => seenOr(asked, await present(asked))
      const looks: NonNullable<Asking<P>['looks']> = {
        present: pending => awaited({ ...pending, reason: 'waiting' }),
        held: () => heldBy(input.forwarding(), { ...access, reference }),
      }
      const answer = (
        outcome: ToolForwardOutcome,
        recoveryParent: ToolInvocationRef,
        shown: typeof present,
      ): Promise<ToolsExecuteAnswer> => {
        if (outcome.kind === 'rejected') return Promise.resolve(outcome)
        if (outcome.kind === 'not-executed') unresolved.delete(recoveryParent)
        if (outcome.kind !== 'accepted' && outcome.kind !== 'commit-unknown')
          return Promise.resolve({ kind: outcome.kind, parent: recoveryParent })
        if (outcome.kind === 'commit-unknown') unresolved.set(recoveryParent, parent.tenant)
        else unresolved.delete(recoveryParent)
        const reason = outcome.kind === 'commit-unknown' ? 'commit-unknown' : 'waiting'
        return shown({
          kind: 'pending',
          reference: outcome.reference,
          parent: recoveryParent,
          reason,
        })
      }
      const value: ToolsCapability = {
        async search(argumentsValue) {
          if (!live()) return fail(unavailable('tools-capability'))
          const catalog = input.catalog(),
            consumer = await input.consumer(parent)
          if (!live()) return fail(unavailable('tools-capability'))
          if ('failure' in consumer) return consumer
          if (catalog === undefined) return fail(unavailable('toolCatalog'))
          const kind = parent.request.invocation.kind
          const result = await catalog.search({
            ...access,
            ...searchOf(argumentsValue, kind),
            consumer: consumer.ok,
          })
          return live() ? result : fail(unavailable('tools-capability'))
        },
        async inspect(argumentsValue) {
          if (!live()) return fail(unavailable('tools-capability'))
          const catalog = input.catalog(),
            consumer = await input.consumer(parent)
          if (!live()) return fail(unavailable('tools-capability'))
          if ('failure' in consumer) return consumer
          if (catalog === undefined) return fail(unavailable('toolCatalog'))
          const request = { ...access, ...argumentsValue, consumer: consumer.ok }
          const availability = await catalog.inspect(request)
          if ('failure' in availability) return availability
          const known = availability.ok
          if (known.kind === 'known-unavailable')
            return live()
              ? succeed({ ...known, usage: null })
              : fail(unavailable('tools-capability'))
          const usage =
            known.definition.kind === 'commands' && argumentsValue.command === null
              ? succeed(null)
              : await catalog.usage({ ...request, adoption: known.definition.adoption })
          if ('failure' in usage) return usage
          const current = await catalog.inspect(request)
          if (!live()) return fail(unavailable('tools-capability'))
          if ('failure' in current) return current
          if (canonicalDigest(current.ok) !== canonicalDigest(known))
            return fail(unavailable('toolCatalog'))
          return succeed({ ...known, usage: usage.ok })
        },
        async execute(intent) {
          if (!live()) return rejected()
          const originalIntent = forwardIntentOf(parent.request)
          if (
            originalIntent === null ||
            forwardingIntentDigest(intent) !== forwardingIntentDigest(originalIntent)
          )
            return { kind: 'rejected', failure: OTHER_TARGET }
          let progress: ToolsExecuteAnswer = { kind: 'association-unknown', parent: reference }
          const attempt = new AbortController()
          const patience = patienceOf(attempt, input.isProgram?.(originalIntent) === true)
          const handOver = async (
            forward: ToolForwardRuntime<P>,
            target: ToolInvokeRequest,
          ): Promise<ToolForwardOutcome> => {
            const isKnownUnresolved = unresolved.has(reference)
            unresolved.set(reference, parent.tenant)
            const outcome = await forward.invoke({ ...parent, intent: originalIntent, target })
            const isDefinite = outcome.kind === 'rejected' && !isKnownUnresolved
            if (isDefinite || outcome.kind === 'not-executed') unresolved.delete(reference)
            return outcome
          }
          const work = track(
            (async (): Promise<ToolsExecuteAnswer> => {
              const forward = input.forwarding()
              if (forward === undefined)
                return { kind: 'rejected', failure: unavailable('tool-forwarding') }
              let target: ToolInvokeRequest | undefined
              const outcome = await forwardedWithin(attempt.signal, async () => {
                if (target !== undefined) return handOver(forward, target)
                const resumed = await forward.resume({ ...access, reference })
                if (resumed.kind !== 'association-unknown') return resumed
                const prepared = await input.prepareTarget(parent, originalIntent)
                if ('failure' in prepared)
                  return prepared.failure.kind === 'commit-unknown'
                    ? { kind: 'association-unknown' }
                    : { kind: 'rejected', failure: prepared.failure }
                target = prepared.ok
                return handOver(forward, target)
              })
              progress = heldAnswer(outcome, reference)
              const first = await answer(outcome, reference, awaited)
              patience.begin()
              if (input.reader() === undefined) return first
              return settledWithin(first, attempt.signal, live, awaited, patience.longestPauseMs)
            })(),
          )
          const result = await bounded(
            work,
            () => progress,
            () => (patience.expire() ? work : undefined),
          )
          attempt.abort()
          const said = await answering(result, {
            forwarding: input.forwarding(),
            parent,
            looks: live() ? looks : null,
          })
          if (!isUnconfirmed(said)) unresolved.delete(reference)
          return said
        },
        async readResult(argumentsValue) {
          if (!live()) return statusResult(rejected())
          if (
            argumentsValue.kind === 'result' ||
            argumentsValue.kind === 'body' ||
            argumentsValue.kind === 'attachment'
          ) {
            const reader = input.reader()
            return reader === undefined
              ? statusResult(unavailable('tool-result-reader'))
              : reader.read({ ...access, arguments: argumentsValue })
          }
          if (argumentsValue.kind !== 'invocation' && argumentsValue.kind !== 'forwarding')
            return statusResult(unavailable('tools-reference'))
          const { kind, reference: asked } = argumentsValue
          const waiting: PendingAnswer = {
            kind: 'pending',
            reference: asked,
            parent: reference,
            reason: 'waiting',
          }
          const resume = async (): Promise<LookedAt> => {
            const forward = input.forwarding()
            if (forward === undefined) return rejected()
            return answer(await forward.resume({ ...access, reference: asked }), asked, present)
          }
          const isTarget = kind === 'invocation'
          const work = track(isTarget ? look(waiting) : resume())
          const fallback: LookedAt = isTarget
            ? waiting
            : { kind: 'association-unknown', parent: asked }
          const result = await bounded(work, () => fallback)
          if (isDenied(result)) return statusResult({ kind: 'no-record', reference: asked })
          if (result.kind === 'completed') return result.value
          if (isTarget && result.kind === 'pending')
            return statusResult({
              kind: result.kind,
              reference: result.reference,
              reason: result.reason,
            })
          return statusResult(result)
        },
      }
      return attachToolsCapability(scope, {
        value,
        close: async () => {
          stop()
        },
      })
    },
    close() {
      if (closing !== undefined) return closing
      closed = true
      for (const stop of scopes) stop()
      closing = (async () => {
        await Promise.allSettled(pending)
        return {
          pending: 0 as const,
          unknown: await undecidedAtLast(input.forwarding(), unresolved),
        }
      })()
      return closing
    },
  }
}
