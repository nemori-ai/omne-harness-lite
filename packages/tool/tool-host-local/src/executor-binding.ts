import type { ContentBlock } from '@omne-harness/content-block'
import { judgeJsonValue, writeJsonText } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import { canonicalDigest } from '@omne-harness/tool'
import type {
  DurableEvidence,
  FixedToolRequest,
  ProgramCallFailure,
  Reply,
  ToolCatalog,
  ToolOperationId,
  ToolStartRecord,
  WaitIntent,
} from '@omne-harness/tool-contract'
import type { Outcome } from '@omne-harness/operation-result'
import {
  ToolCallError,
  argumentsRefusedText,
  authorDecision,
  callFailureText,
  CLOSED_RESULT_MAX_BYTES,
  commandArguments,
  describeCommandArgumentsRejection,
  markProgramCall,
  segmentContextOf,
  type AuthorWait,
  type AuthorSegment,
  type CallAccess,
  type CallFailure,
  type PersonText,
  type SuspensionProgress,
  type SuspensionRecord,
  type ToolBindings,
  type ToolChildren,
  type ToolExecutionFact,
  type ToolExecutionContext,
  type ToolExecutionScope,
  type ToolExecutorBinding,
  type ToolSegmentContext,
  type ToolStartAuthority,
} from '@omne-harness/tool-contract/provider'
import { readToolRegistration, type ToolOperationSlot } from '@omne-harness/tool-contract/binding'
import type { LocalToolBindingRegistry, ToolBindingSelection } from './bindings.ts'
import { carryCallFacts, noteCallFacts } from './entry-sources.ts'
import {
  createLiveAuthorExecution,
  localAuthorEvidence,
  type LocalAuthorExecution,
} from './live-author-execution.ts'
import { argumentsFailure, programFailureOf, stopped } from './program-failure.ts'
import { segmentWait } from './segment-operations.ts'

type Start = ToolStartRecord
type StartInput<P, E> = Omit<Parameters<ToolExecutorBinding<P, E>['start']>[0], 'start'> &
  Readonly<{ start: Start }>
type Segment = Outcome<AuthorSegment<Uint8Array, unknown>, CallFailure>
import { directoryVisitsOf } from './directory-visits.ts'
import { fileTouchesOf } from './file-touches.ts'
import { personWaitEnded, personWaitOf } from './program-source.ts'
import type { ToolDirectoryVisit, ToolFileTouches } from '@omne-harness/tool-contract'

type Final = Extract<ToolExecutionFact, { kind: 'final' }>

function closeScope(
  scope: ToolExecutionScope,
  exit: Parameters<ToolExecutionScope['finish']>[0],
): ReturnType<ToolExecutionScope['finish']> {
  const unknown = () =>
    fail({
      kind: 'unknown' as const,
      operation: 'scope.finish',
      reason: 'The execution scope did not confirm its closing responsibility.',
    })
  try {
    return scope.finish(exit).catch(unknown)
  } catch {
    return Promise.resolve(unknown())
  }
}

export type LocalToolBindingsInput<P, E, B extends ContentBlock> = Readonly<{
  registry: LocalToolBindingRegistry<P, E, B>
  catalog: Pick<ToolCatalog<P>, 'inspect'>
  authority: ToolStartAuthority<P>
  scope(
    input: CallAccess<P> &
      Readonly<{ start: Start; request: FixedToolRequest; execution: LocalAuthorExecution }>,
  ): ToolExecutionScope
  children?(): Pick<ToolChildren<P>, 'asking' | 'answered'> | undefined
  /** The call's capabilities: the first segment and every resumed segment of the call get the same. */
  capability?(
    input: CallAccess<P> & Readonly<{ start: Start; request: FixedToolRequest }>,
    scope: ToolExecutionScope,
  ): ToolExecutionScope
  settle(
    input: CallAccess<P> &
      Readonly<{
        start: Start
        request: FixedToolRequest
        operation: ToolOperationSlot
        arguments: unknown
        directoryVisits?: readonly ToolDirectoryVisit[] | undefined
        fileTouches?: ToolFileTouches | undefined
        outcome: Readonly<{ kind: 'returned'; value: unknown }> | FailedOutcome
        closing: ReturnType<ToolExecutionScope['finish']>
        execution: LocalAuthorExecution
      }>,
  ): Reply<Final>
}>

type FailedOutcome = Readonly<{
  kind: 'failed'
  at?: 'result'
  failure: ProgramCallFailure
  forPerson?: PersonText
}>

type SuspendedSegment = Readonly<{
  payload: DurableEvidence
  state: string
  closedResult: string
  boundary: DurableEvidence
  exclusion: DurableEvidence
  intent: WaitIntent
}>

export function operationOf(
  registration: ReturnType<typeof readToolRegistration>,
  command: string | null,
): ToolOperationSlot | undefined {
  if (registration?.kind === 'function')
    return command === null ? registration.operation : undefined
  return registration?.operations.find(([name]) => name === command)?.[1]
}

/** The arguments of a call as its command's own parser reads them, or why they do not satisfy its contract. */
export function readCallArguments(
  request: Pick<FixedToolRequest, 'availability' | 'command' | 'arguments'>,
  operation: ToolOperationSlot,
): Outcome<unknown, Readonly<{ reason: string }>> {
  const { definition } = request.availability
  const invalid = (reason: string) =>
    fail({
      reason:
        definition.kind === 'commands' && request.command !== null
          ? describeCommandArgumentsRejection(definition, request.command, reason)
          : reason,
    })
  const cut = commandArguments(definition, request.command, request.arguments)
  if ('failure' in cut) return invalid(cut.failure.reason)
  const parsed = operation.author.parameters.parse(cut.ok)
  if ('ok' in parsed) return parsed
  const { kind, reason, problems } = parsed.failure
  if (problems !== undefined)
    return fail({
      reason:
        definition.kind === 'commands' && request.command !== null
          ? argumentsRefusedText(definition, request.command, problems)
          : callFailureText(definition.name, { kind: 'invalid', problems }),
    })
  return kind === 'invalid' ? invalid(reason) : fail({ reason })
}

class ArgumentsRefused extends Error {}

function argumentsOf<P, E>(input: StartInput<P, E>, operation: ToolOperationSlot): unknown {
  const read = readCallArguments(input.request, operation)
  if ('failure' in read) throw new ArgumentsRefused(read.failure.reason)
  return read.ok
}

const FAULT_MAX = 300
function faultOf(error: unknown): CallFailure {
  const [line = ''] = (error instanceof Error ? error.message : String(error)).split('\n')
  return { kind: 'fault', what: line.slice(0, FAULT_MAX) || 'it gave no reason', effect: 'unknown' }
}
/** What the caller reads of a call that ended in a throw: a failure the author named, a stop, or a fault of the tool. */
function failureTold(
  { availability, command }: Pick<FixedToolRequest, 'availability' | 'command'>,
  { signal }: LocalAuthorExecution,
  error: unknown,
): FailedOutcome {
  if (error instanceof ArgumentsRefused)
    return { kind: 'failed', failure: argumentsFailure(error.message) }
  const { name } = availability.definition
  const subject = command === null ? name : `${name} ${command}`
  const thrown = signal.aborted ? stopped(subject) : faultOf(error)
  const failure = error instanceof ToolCallError ? error.failure : thrown
  const text = callFailureText(subject, failure)
  const at = error instanceof ToolCallError && error.failed === 'result' ? { at: error.failed } : {}
  const beside =
    failure.kind === 'reported' && failure.forPerson !== undefined
      ? { forPerson: failure.forPerson }
      : {}
  return { kind: 'failed', ...at, failure: programFailureOf(failure, text), ...beside }
}

function waitSchemasOf(contract: AuthorWait['contract']) {
  return {
    contract: contract.adoption,
    request: contract.request.identity,
    response: contract.response.identity,
    requestMaxBytes: contract.request.maxBytes,
    responseMaxBytes: contract.response.maxBytes,
    expiry: 'forbidden' as const,
    ...(contract.background === undefined ? {} : { background: contract.background }),
  }
}

function declaredWait(operation: ToolOperationSlot, wait: AuthorWait): boolean {
  return (
    wait.kind === 'ask' &&
    operation.author.waits.some(
      declared =>
        declared.kind === 'ask' &&
        canonicalDigest(declared.adoption) === canonicalDigest(wait.contract.adoption),
    )
  )
}

// The executor of a source entry reads who calls from the context, in the first segment and in each resumed one.
function segmentOf(full: ToolExecutionContext): ToolSegmentContext {
  const context = segmentContextOf(full)
  carryCallFacts(full, context)
  return context
}

function noted<P>(
  scope: ToolExecutionScope,
  facts: CallAccess<P> & Readonly<{ request: FixedToolRequest }>,
): ToolExecutionScope {
  noteCallFacts(scope.context, facts)
  return facts.request.invocation.kind === 'programmatic' ? markProgramCall(scope) : scope
}

/** What the host saw of a call that is over. A call it made tells of its own. */
const observedOf = (environment: unknown) => ({
  directoryVisits: directoryVisitsOf(environment),
  fileTouches: fileTouchesOf(environment),
})

type Suspended = Extract<AuthorSegment<Uint8Array, unknown>, { kind: 'suspended' }>

const continued = <W>(
  key: string,
  start: Start,
  response: Readonly<{ wait: W; operation: ToolOperationId }>,
) => ({
  kind: 'continued' as const,
  wait: response.wait,
  response: response.operation,
  timing: localAuthorEvidence(`segment-continued/${key}`, [start, response.operation]),
})

// A segment suspends only after its scope confirmed that nothing of it still runs.
async function suspendOnce<P, E, B extends ContentBlock>(
  children: LocalToolBindingsInput<P, E, B>['children'],
  closing: ReturnType<ToolExecutionScope['finish']>,
  at: Readonly<{
    input: CallAccess<P> & Readonly<{ start: Start; request: FixedToolRequest }>
    operation: ToolOperationSlot
    execution: LocalAuthorExecution
    attempt: Parameters<typeof suspendSegment>[3]
  }>,
  suspended: Suspended,
): Promise<CallFailure | null> {
  const closed = await closing
  if ('failure' in closed) return faultOf(new Error(closed.failure.reason))
  const { input, operation, execution, attempt } = at
  const held = suspended.wait.contract.background === 'waits'
  const barred = held ? null : await personWaitOf(children?.(), input)
  if (barred !== null) return barred
  const broken = suspendSegment(input, operation, execution, attempt, suspended)
  return broken === null ? null : faultOf(new Error(broken))
}

function suspendSegment<P>(
  input: CallAccess<P> & Readonly<{ start: Start }>,
  operation: ToolOperationSlot,
  execution: LocalAuthorExecution,
  attempt: { segment: SuspendedSegment | Readonly<{ kind: 'completed' }> | null },
  suspended: Extract<AuthorSegment<Uint8Array, unknown>, { kind: 'suspended' }>,
): string | null {
  const segments = operation.segments
  if (segments === null) return 'the author does not run in segments'
  const { state, wait, closedResult } = suspended
  if (!declaredWait(operation, wait)) return 'the segment waits for an Ask it did not declare'
  if (
    typeof closedResult !== 'string' ||
    closedResult.length === 0 ||
    new TextEncoder().encode(closedResult).byteLength > CLOSED_RESULT_MAX_BYTES
  )
    return 'the segment gives no result for a closed wait within the bound'
  if (!(state instanceof Uint8Array) || state.byteLength > segments.checkpoint.maxBytes)
    return 'the segment state exceeds the declared checkpoint size'
  const { contract } = wait
  const judged = judgeJsonValue(wait.request)
  if (!('ok' in judged)) return 'the request of the segment wait is no JSON value'
  const request = writeJsonText(judged.ok)
  if (Buffer.byteLength(request) > contract.request.maxBytes)
    return 'the request of the segment wait exceeds the declared size'
  const key = canonicalDigest([input.tenant, input.call, input.start.operation])
  const schemas = waitSchemasOf(contract)
  const waitId = segmentWait(input.start.operation)
  if ('failure' in waitId) return 'the start cannot name the wait of its segment'
  const kept = Buffer.from(state).toString('base64')
  const payload = localAuthorEvidence(`checkpoint-state/${key}`, kept)
  const intent: WaitIntent = {
    kind: 'ask',
    wait: waitId.ok,
    resume: payload,
    request: localAuthorEvidence(`wait-request/${key}`, request),
    schemas: { ...schemas, source: localAuthorEvidence(`wait-schemas/${key}`, schemas) },
  }
  attempt.segment = {
    payload,
    state: kept,
    closedResult,
    intent,
    boundary: localAuthorEvidence(`segment-boundary/${key}`, [input.start, intent]),
    exclusion: localAuthorEvidence(`segment-returned/${key}`, [input.start, payload]),
  }
  execution.publish({ kind: 'wait', value: intent, request })
  return null
}

const DEFINITE = new Set(['denied', 'invalid', 'conflict', 'unsupported'])
const unavailable = (diagnostic: string) =>
  fail({ kind: 'unavailable' as const, dependency: 'toolBindings', diagnostic })
const replays = (attempt: Readonly<{ entered: boolean; answered: boolean }>) =>
  attempt.entered || !attempt.answered
const releasePin = (attempt: { pin: Readonly<{ release(): void }> | null }) => {
  attempt.pin?.release()
  attempt.pin = null
}

const ANOTHER_REQUEST = fail({
  kind: 'invalid',
  field: 'request',
  reason: 'call already has a fixed request',
} as const)

/** What a call is bound to stays so, until its author left while it waited: then the next segment looks for one again. */
function hasLeft<P>(
  bound: Readonly<{
    attempts: ReadonlyMap<string, Readonly<{ segment: object | null }>>
    repin: ToolBindingSelection<P, unknown, never>['repin']
  }>,
  input: CallAccess<P> & Readonly<{ isResuming?: true }>,
): boolean {
  const last = [...bound.attempts.values()].at(-1)?.segment
  if (input.isResuming !== true || last == null || 'kind' in last) return false
  const still = bound.repin(input, input.call)
  if ('ok' in still) still.ok.release()
  return 'failure' in still
}

export function createLocalToolBindings<P, E, B extends ContentBlock>(
  dependencies: LocalToolBindingsInput<P, E, B>,
): ToolBindings<P, E> {
  type Bound = ToolBindingSelection<P, E, B> & {
    requestDigest: string
    accessKey: string
    operation: ToolOperationSlot | undefined
    binding: ToolExecutorBinding<P, E>
    attempts: Map<string, Attempt>
  }
  type Attempt = {
    digest: string
    start: Start
    execution: LocalAuthorExecution
    answer: ReturnType<ToolExecutorBinding<P, E>['start']>
    answered: boolean
    entered: boolean
    enter(): void
    pin: Pin | null
    segment: SuspendedSegment | Readonly<{ kind: 'completed' }> | null
    consumed: readonly ToolOperationId[]
  }
  type Pin = Bound['pin']
  const bindings = new Map<string, Bound>()
  type Started = ReturnType<ToolExecutorBinding<P, E>['start']>
  type Lookup = ReturnType<ToolExecutorBinding<P, E>['inspectStart']>

  const consumeFor = async (input: StartInput<P, E>, key: string, attempt: Attempt): Started => {
    const operation = input.start.operation
    try {
      const consumed = await dependencies.authority.consume({
        ...input,
        executorReceipt: localAuthorEvidence(`start/${key}`, [input.start, input.request]),
      })
      if ('failure' in consumed) {
        if (DEFINITE.has(consumed.failure.kind)) releasePin(attempt)
        return consumed
      }
      if (consumed.ok.kind === 'started') {
        attempt.enter()
        return succeed(attempt.execution.live)
      }
      if (consumed.ok.kind === 'unknown') return fail({ kind: 'commit-unknown', operation })
      releasePin(attempt)
      return fail({ kind: 'denied', action: 'start-author' })
    } catch {
      return fail({ kind: 'commit-unknown', operation })
    } finally {
      attempt.answered = true
    }
  }

  const askFence = async (
    input: CallAccess<P> & Readonly<{ start: Start }>,
    attempt: Attempt | undefined,
  ): Lookup => {
    const decided = await dependencies.authority.inspect({
      principal: input.principal,
      tenant: input.tenant,
      call: input.call,
      start: input.start,
    })
    if ('failure' in decided) return decided
    const progress = decided.ok
    if (progress.kind === 'not-started' || progress.kind === 'rejected')
      return succeed({ kind: 'not-started', exclusion: progress.exclusion })
    if (progress.kind === 'unknown')
      return succeed({ kind: 'unknown', diagnostic: progress.diagnostic })
    if (attempt === undefined)
      return succeed({
        kind: 'unknown',
        diagnostic: 'the fence accepted the start, and this process holds no attempt of it',
      })
    attempt.enter()
    return succeed(attempt.execution.inspect())
  }
  type Place = Pick<CallAccess<P>, 'tenant' | 'call'>
  const callKey = (access: Place) => canonicalDigest([access.tenant, access.call])
  const startKey = (access: Place, start: ToolStartRecord) =>
    canonicalDigest([access.tenant, access.call, start.operation])

  const withCapability = (input: StartInput<P, E>, scope: ToolExecutionScope) =>
    noted(dependencies.capability?.(input, scope) ?? scope, input)

  const launch = async (
    input: StartInput<P, E>,
    environment: E,
    operation: ToolOperationSlot,
    execution: LocalAuthorExecution,
  ): Promise<void> => {
    let parsed: unknown
    let outcome: Parameters<typeof dependencies.settle>[0]['outcome']
    let scope: ToolExecutionScope | undefined
    let closing: ReturnType<ToolExecutionScope['finish']> = Promise.resolve(succeed(undefined))
    try {
      parsed = argumentsOf(input, operation)
      scope = dependencies.scope({ ...input, execution })
      scope = withCapability(input, scope)
      const value = await operation.author.executor.execute(parsed, environment, scope.context)
      outcome = { kind: 'returned', value }
      closing = closeScope(scope, 'returned')
    } catch (error) {
      outcome = failureTold(input.request, execution, error)
      if (scope !== undefined) closing = closeScope(scope, 'failed')
    }
    const settled = await dependencies.settle({
      ...input,
      operation,
      arguments: parsed,
      ...observedOf(environment),
      outcome,
      closing,
      execution,
    })
    if ('ok' in settled) execution.publish(settled.ok)
  }

  const launchSegment = async (
    input: StartInput<P, E>,
    environment: E,
    operation: ToolOperationSlot,
    execution: LocalAuthorExecution,
    attempt: Attempt,
    enter: (
      segments: NonNullable<ToolOperationSlot['segments']>,
      parsed: unknown,
      context: ToolSegmentContext,
    ) => Promise<Segment>,
  ): Promise<void> => {
    let parsed: unknown
    let outcome: Parameters<typeof dependencies.settle>[0]['outcome']
    let scope: ToolExecutionScope | undefined
    let closing: ReturnType<ToolExecutionScope['finish']> | null = null
    try {
      const segments = operation.segments
      if (segments === null) throw new Error('the author does not run in segments')
      parsed = argumentsOf(input, operation)
      scope = dependencies.scope({ ...input, execution })
      scope = withCapability(input, scope)
      const { context: full } = scope
      const context = segmentOf(full)
      const segment = await enter(segments, parsed, context)
      closing = closeScope(scope, 'failure' in segment ? 'failed' : 'returned')
      if ('failure' in segment) throw new ToolCallError(segment.failure)
      if (segment.ok.kind === 'suspended') {
        const at = { input, operation, execution, attempt }
        const refused = await suspendOnce(dependencies.children, closing, at, segment.ok)
        if (refused === null) return
        throw new ToolCallError(refused)
      }
      outcome = { kind: 'returned', value: segment.ok.value }
    } catch (error) {
      if (scope !== undefined) closing ??= closeScope(scope, 'failed')
      outcome = failureTold(input.request, execution, error)
    }
    attempt.segment = { kind: 'completed' }
    const settled = await dependencies.settle({
      ...input,
      operation,
      arguments: parsed,
      ...observedOf(environment),
      outcome,
      closing: closing ?? Promise.resolve(succeed(undefined)),
      execution,
    })
    if ('ok' in settled) execution.publish(settled.ok)
  }

  const suspensionOf = (
    bound: Omit<Bound, 'binding'>,
    suspension: SuspensionRecord,
  ): SuspensionProgress | 'denied' => {
    const access = { tenant: suspension.tenant, call: suspension.call }
    if (
      suspension.call !== suspension.start.execution.call ||
      canonicalDigest(suspension.tenant) !== canonicalDigest(suspension.start.execution.tenant) ||
      callKey(access) !== bound.accessKey
    )
      return 'denied'
    const attempt = bound.attempts.get(startKey(access, suspension.start))
    if (
      attempt === undefined ||
      canonicalDigest(attempt.start) !== canonicalDigest(suspension.start)
    )
      return { kind: 'unknown', diagnostic: 'no retained segment of this start' }
    if (
      canonicalDigest(suspension.schema) !==
      canonicalDigest(bound.operation?.segments?.checkpoint.codec)
    )
      return { kind: 'rejected', diagnostic: 'the suspension names another checkpoint schema' }
    const ended = attempt.segment
    if (ended === null) return { kind: 'unknown', diagnostic: 'the segment has not returned' }
    if (!('intent' in ended))
      return {
        kind: 'not-suspended',
        evidence: localAuthorEvidence(
          `segment-completed/${startKey(access, suspension.start)}`,
          suspension.start,
        ),
      }
    return {
      kind: 'suspended',
      state: ended.state,
      checkpoint: {
        schema: suspension.schema,
        payload: ended.payload,
        closedResult: ended.closedResult,
        start: attempt.start,
        consumedResponses: attempt.consumed,
        effectBoundary: ended.boundary,
        exclusion: ended.exclusion,
      },
    }
  }

  const makeBinding = (bound: Omit<Bound, 'binding'>): Bound['binding'] => {
    let assigned = false
    type Enter = Parameters<typeof launchSegment>[5]
    const takePin = (input: StartInput<P, E>, old: Attempt | undefined) => {
      if (old?.pin != null) {
        const kept = old.pin
        old.pin = null
        return succeed(kept)
      }
      if (assigned || callKey(input) !== bound.accessKey) {
        const retained = bound.repin(input, input.call)
        return 'failure' in retained
          ? unavailable(retained.failure.diagnostic)
          : succeed(retained.ok)
      }
      assigned = true
      return succeed(bound.pin)
    }
    const begin = (
      input: StartInput<P, E>,
      environment: E,
      enter: Enter,
      consumedResponses: readonly ToolOperationId[],
    ): ReturnType<ToolExecutorBinding<P, E>['start']> => {
      const invalid = (field: string, reason: string) => {
        if (!assigned && callKey(input) === bound.accessKey) {
          bound.pin.release()
          assigned = true
        }
        return Promise.resolve(fail({ kind: 'invalid' as const, field, reason }))
      }
      if (canonicalDigest(input.request) !== bound.requestDigest)
        return invalid('request', 'resolved request mismatch')
      if (canonicalDigest(input.start.executor) !== canonicalDigest(bound.loaded.executor))
        return invalid('executor', 'original executor mismatch')
      if (
        canonicalDigest(input.tenant) !== canonicalDigest(input.start.execution.tenant) ||
        input.call !== input.start.execution.call ||
        input.permit.call !== input.call ||
        canonicalDigest(input.permit.tenant) !== canonicalDigest(input.tenant) ||
        canonicalDigest(input.permit.start) !== canonicalDigest(input.start)
      )
        return invalid('permit', 'start identity mismatch')
      const key = startKey(input, input.start)
      const digest = canonicalDigest([input.start, input.request])
      const old = bound.attempts.get(key)
      if (old !== undefined) {
        if (old.digest !== digest)
          return Promise.resolve(fail({ kind: 'conflict', operation: input.start.operation }))
        if (replays(old)) return old.answer
      }
      const operation = bound.operation
      if (operation === undefined) return invalid('command', 'original author has no operation')
      const taken = takePin(input, old)
      if ('failure' in taken) return Promise.resolve(taken)
      const pin = taken.ok
      const execution = createLiveAuthorExecution({
        start: input.start,
        release: pin.release,
      })
      const answer = Promise.resolve().then(() => consumeFor(input, key, attempt))
      const attempt: Attempt = {
        digest,
        start: input.start,
        execution,
        answer,
        answered: false,
        entered: false,
        pin,
        enter: () => {
          if (attempt.entered) return
          attempt.entered = true
          attempt.pin = null
          attempt.answer = Promise.resolve(succeed(execution.live))
          const launched =
            operation.segments === null
              ? launch(input, environment, operation, execution)
              : launchSegment(input, environment, operation, execution, attempt, enter)
          void launched.catch(() => undefined)
        },
        segment: null,
        consumed: consumedResponses,
      }
      bound.attempts.set(key, attempt)
      return answer
    }
    const live: Extract<ToolExecutorBinding<P, E>, { kind: 'live-only' }> = {
      kind: 'live-only',
      start: (input, environment) =>
        begin(
          input,
          environment,
          (segments, parsed, context) => segments.initial(parsed, environment, context),
          [],
        ),
      async inspectStart(input) {
        if (
          input.call !== input.start.execution.call ||
          canonicalDigest(input.tenant) !== canonicalDigest(input.start.execution.tenant)
        )
          return fail({ kind: 'denied', action: 'inspect-author-start' })
        const key = startKey(input, input.start)
        const known = bound.attempts.get(key)
        if (known !== undefined && canonicalDigest(known.start) !== canonicalDigest(input.start))
          return fail({ kind: 'conflict', operation: input.start.operation })
        if (known !== undefined && !known.answered) await known.answer
        const attempt = bound.attempts.get(key)
        return attempt?.entered === true
          ? succeed(attempt.execution.inspect())
          : askFence(input, attempt)
      },
    }
    const segments = bound.operation?.segments ?? null
    if (segments === null) return live
    const prove = (suspension: SuspensionRecord) => {
      const progress = suspensionOf(bound, suspension)
      return Promise.resolve(
        progress === 'denied'
          ? fail({ kind: 'denied' as const, action: 'suspend-author' })
          : succeed(progress),
      )
    }
    return {
      ...live,
      kind: 'checkpointed',
      checkpointSchema: segments.checkpoint.codec,
      suspend: prove,
      inspectSuspension: prove,
      resume: ({ state, response, ...input }, environment) => {
        if (
          response.response.kind !== 'decision' ||
          response.call !== input.call ||
          canonicalDigest(response.tenant) !== canonicalDigest(input.tenant)
        )
          return Promise.resolve(
            fail({ kind: 'invalid', field: 'response', reason: 'not-a-decision-of-this-call' }),
          )
        const decision = authorDecision(response.response.value)
        const checkpoint = new Uint8Array(Buffer.from(state, 'base64'))
        const key = startKey(input, input.start)
        return begin(
          input,
          environment,
          async (segments, _parsed, context) => {
            await personWaitEnded(dependencies.children?.(), input)
            bound.attempts.get(key)?.execution.publish(continued(key, input.start, response))
            return segments.resume({ checkpoint, response: decision }, environment, context)
          },
          [response.operation],
        )
      },
    }
  }
  return {
    inspect: input => dependencies.catalog.inspect(input),
    forget(input) {
      const bound = bindings.get(callKey(input))
      bound?.attempts.forEach(releasePin)
      bound?.pin.release()
      bindings.delete(callKey(input))
    },
    async resolve(input) {
      const key = callKey(input)
      const previous = bindings.get(key)
      if (previous !== undefined && canonicalDigest(input.request) !== previous.requestDigest)
        return ANOTHER_REQUEST
      const { request, call, isResuming } = input
      if (previous !== undefined && !hasLeft(previous, input)) return succeed(previous.binding)
      const selected = dependencies.registry.selectAndPin(input, request, call, isResuming)
      if ('failure' in selected) return unavailable(selected.failure.diagnostic)
      const operation = operationOf(
        readToolRegistration(selected.ok.loaded.implementation),
        input.request.command,
      )
      const fixed = {
        ...selected.ok,
        requestDigest: canonicalDigest(input.request),
        accessKey: key,
        operation,
        attempts: previous?.attempts ?? new Map<string, Attempt>(),
      }
      const bound = { ...fixed, binding: makeBinding(fixed) }
      bindings.set(key, bound)
      return succeed(bound.binding)
    },
    async recover(input) {
      const bound = bindings.get(callKey(input))
      const attempt = bound?.attempts.get(startKey(input, input.start))
      if (bound === undefined || attempt === undefined)
        return unavailable('original author execution is absent')
      return succeed({
        acknowledge: attempt.execution.live.acknowledge,
        inspectStart: start => bound.binding.inspectStart({ ...input, start }),
        inspectSuspension: async suspension => {
          if (bound.binding.kind !== 'checkpointed')
            return unavailable('live-only author has no checkpoint')
          return bound.binding.inspectSuspension(suspension)
        },
        stop: attempt.execution.live.stop,
        inspectControl: attempt.execution.live.inspectControl,
      })
    },
  }
}
