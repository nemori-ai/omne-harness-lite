import { randomBytes } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
  decodeModelOperationId,
  mediaLimitMetric,
  type DispatchRecord,
  type MaterializationReceipt,
  type ModelFailure,
  type ModelFault,
  type ModelOperationId,
  type TransportFailure,
} from '@omne-harness/model-contract'
import {
  MODEL_SEND,
  requestRepresentation,
  type ExecutionRef,
  type LiveDevice,
  type MaterializeFailure,
  type MaterializedLiveTransport,
  type MaterializedTransport,
  type MediaRefusal,
  type ModelCommands,
  type SendDemand,
  type SendResult,
} from '@omne-harness/model-contract/provider'
import { failureWords, type Outcome } from '@omne-harness/operation-result'
import { continuedField, ownPrefixOf, prepareContinuing } from '../cache/continued.ts'
import { verdictOf } from '../commands/execution-write.ts'
import { readInstant } from '../commands/instants.ts'
import { deadlinePassed } from '../job-deadline.ts'
import { offerOf } from '../live/handshake.ts'
import { SendLifetime, ownedFacts } from './lifetime.ts'
import { prepareThrew } from './prepare-throw.ts'
import { passWarmFirst } from './warm-first-entry.ts'
import type {
  CredentialSelection,
  ModelSendBoundaryOptions,
  SendResource,
  SendStart,
} from './types.ts'

const unacceptedOf = (dispatch: DispatchRecord) => dispatch.unaccepted ?? []
type Commands = ModelCommands<unknown>
type Write<A, T> = {
  input: A
  confirmation: 'new' | 'pending' | 'committed'
  run(input: A): Promise<Outcome<T, ModelFailure>>
}
type WriteResult<T> =
  | { kind: 'confirmed'; value: T }
  | { kind: 'rejected'; failure: ModelFailure }
  | { kind: 'unconfirmed' }
type Completion = { kind: 'complete'; result: SendResult | Promise<SendResult> }
type Progress = Completion | { kind: 'continue' }
type Materialization = Parameters<Commands['recordMaterialization']>[0]
type MaterializationResult = Extract<
  Awaited<ReturnType<Commands['recordMaterialization']>>,
  { ok: unknown }
>['ok']
type Window = Parameters<Commands['openReceiveWindow']>[0]
type RecordSend = Parameters<Commands['recordSend']>[0]
type Preserve = Parameters<Commands['preserve']>[0]
type Refusal = Extract<SendStart, { kind: 'refused' }>
type Stage =
  | { kind: 'acquire' }
  | { kind: 'refusal'; result: Refusal }
  | {
      kind: 'materialization'
      write: Write<Materialization, MaterializationResult>
    }
  | { kind: 'window'; write: Write<Window, Window['expected']>; next: Refusal }
  | { kind: 'start'; revision: Window['expected'] }
  | { kind: 'record'; write: Write<RecordSend, RecordSend['expected']>; result: SendStart }
  | { kind: 'terminal'; write: Write<Preserve, unknown>; failure: ModelFailure }
  | { kind: 'handed' }
  | { kind: 'unknown'; diagnostic: string }
export type SendAttempt<P> = {
  input: SendDemand<P>
  signal: AbortSignal
  lifetime: SendLifetime
  window: string
  receipt: MaterializationReceipt | undefined
  stage: Stage
  busy: boolean
  threw: number
  device?: LiveDevice | undefined
}
export const unavailable = (dependency: string, diagnostic: string): ModelFailure => ({
  kind: 'unavailable',
  dependency,
  diagnostic,
})
export const refused = (failure: ModelFailure): SendResult => ({ kind: 'not-started', failure })
/** Starts the request, or opens the session of a live binding, with the secrets of the credential. */
function begin(
  resource: SendResource,
  materialized: MaterializedTransport | MaterializedLiveTransport,
  secrets: ReadonlyMap<string, string>,
  signal: AbortSignal,
): SendStart {
  return 'open' in materialized
    ? { kind: 'started-live', session: resource.openWithCredential(materialized, secrets, signal) }
    : { kind: 'started', facts: resource.startWithCredential(materialized, secrets, signal) }
}
function handed(
  decision: Extract<SendStart, { kind: 'started' | 'started-live' }>,
  window: string,
  lifetime: SendLifetime,
): SendResult {
  if (decision.kind === 'started')
    return { kind: 'started', window, facts: ownedFacts(decision.facts, lifetime) }
  const { facts, input } = decision.session
  return {
    kind: 'started-live',
    window,
    session: { facts: ownedFacts(facts, lifetime), input },
  }
}
const dispatchOf = (
  record: DispatchRecord,
  device: LiveDevice | undefined,
  { keepAlive, batch }: Readonly<{ keepAlive?: true; batch?: true }>,
) => ({
  unaccepted: unacceptedOf(record),
  ...(record.requestBytes === undefined ? {} : { requestBytes: record.requestBytes }),
  ...(device === undefined ? {} : { device }),
  ...(keepAlive ? { keepAlive } : {}),
  ...(batch ? { batch } : {}),
})
const neverLeft = (fault: ModelFault) => ({
  kind: 'failed' as const,
  fault: { ...fault, unsent: true as const },
})
function credentialFault(diagnostic: string): ModelFault {
  return { cause: 'credential', diagnostic, upstreamStatus: null }
}
type RefusalReason = Readonly<{ failure: ModelFailure; fault?: ModelFault }>
type MediaEnd = Readonly<{
  failure: Extract<ModelFailure, { kind: 'invalid' }>
  fault: ModelFault
}>
const OVER_LIMIT = {
  type: 'media-type-not-taken',
  'over-limit': 'media-over-limit',
  unfit: 'media-unfit',
} as const
/** A medium that could not be sent ends the call with its own cause, and names the medium. */
export function mediaRefusal(refusal: MediaRefusal): MediaEnd {
  const { reason, reference: medium } = refusal
  const failure = { kind: 'invalid', field: 'request.media', reason } as const
  const about = { upstreamStatus: null, medium } as const
  if (refusal.reason === 'material-unavailable')
    return {
      failure,
      fault: { ...about, cause: 'input-rejected', diagnostic: refusal.reason },
    }
  if (refusal.reason === 'not-taken')
    return { failure, fault: { ...about, cause: 'modality', diagnostic: 'media-not-taken' } }
  const reported = {
    metric: mediaLimitMetric(medium.mediaType),
    limit: refusal.limit,
    actual: null,
  }
  const diagnostic = OVER_LIMIT[refusal.reason]
  return { failure, fault: { ...about, cause: 'input-over-limit', diagnostic, reported } }
}
export function materializeRefusal(failure: MaterializeFailure): TransportFailure {
  if (failure.kind === 'media') return mediaRefusal(failure).failure
  if (failure.kind === 'over-limit')
    return { kind: 'invalid', field: 'request.bytes', reason: 'over-limit' }
  return failure
}
const RECORD_REPLACED =
  'the record of this model was replaced, most often by an upgrade, before the request left: it was not sent and is not charged; make the call again'
function transportRefusal(failure: MaterializeFailure): RefusalReason {
  if (failure.kind === 'media') return mediaRefusal(failure)
  if (failure.kind === 'unavailable') return { failure }
  if (failure.kind === 'over-limit')
    return {
      failure: { kind: 'invalid', field: 'request.bytes', reason: 'over-limit' },
      fault: {
        cause: 'input-over-limit',
        diagnostic: 'request-over-limit',
        upstreamStatus: null,
        reported: { metric: failure.metric, limit: failure.limit, actual: failure.actual },
      },
    }
  const causes = { denied: 'excluded', invalid: 'input-rejected', unsupported: 'modality' } as const
  const withdrawn = failure.kind === 'invalid' && failure.field === 'supplier.adoption'
  return {
    failure,
    fault: {
      cause: withdrawn ? 'profile-withdrawn' : causes[failure.kind],
      diagnostic: withdrawn ? RECORD_REPLACED : `transport-${failureWords(failure)}`,
      upstreamStatus: null,
    },
  }
}
const RECORD_TRIES = 8
const SEND_DEADLINE: Refusal = {
  kind: 'refused',
  failure: unavailable('model-send', 'send-deadline'),
  fault: { cause: 'upstream-unavailable', diagnostic: 'send-deadline', upstreamStatus: null },
}
/** Whether a request is held past the instant it had to leave by. An unread clock decides nothing. */
function tooLate<P>(
  { input: { request } }: SendAttempt<P>,
  clock: ModelSendBoundaryOptions<P>['clock'],
): boolean {
  if (request.kind !== 'generation' || clock === undefined) return false
  const now = readInstant(clock)
  return now !== null && deadlinePassed(now, request.sendBy)
}
function refuse<P>(attempt: SendAttempt<P>, result: Refusal): Progress {
  attempt.stage = { kind: 'refusal', result }
  return { kind: 'continue' }
}
function heldBack<P>(
  attempt: SendAttempt<P>,
  clock: ModelSendBoundaryOptions<P>['clock'],
): SendStart | null {
  if (attempt.signal.aborted)
    return { kind: 'refused', failure: unavailable('model-send', 'cancelled-before-start') }
  return tooLate(attempt, clock) ? SEND_DEADLINE : null
}

const outdatedAfterStart = <T>(
  entry: Readonly<{ result: SendStart }>,
  recorded: WriteResult<T>,
): boolean =>
  entry.result.kind !== 'refused' &&
  recorded.kind === 'rejected' &&
  verdictOf(recorded.failure) === 'outdated'

const holds = (current: ExecutionRef | null, own: ExecutionRef): boolean =>
  current?.instance === own.instance && current.generation === own.generation

type WriteOf<P> = <A extends { operation: ModelOperationId }, T>(
  attempt: SendAttempt<P>,
  entry: Write<A, T>,
) => Promise<WriteResult<T>>

/** A send record no later try can write: a request that may have left is let go, and stays unknown. */
async function unrecordable<P, T>(
  attempt: SendAttempt<P>,
  entry: Extract<Stage, { kind: 'record' }>,
  recorded: WriteResult<T>,
): Promise<WriteResult<T>> {
  if (entry.result.kind === 'refused') return recorded
  await letGo(attempt)
  attempt.stage = { kind: 'unknown', diagnostic: 'send-record-unconfirmed' }
  return recorded
}

async function writeSendRecord<P>(
  write: WriteOf<P>,
  commands: Pick<ModelCommands<P>, 'loadRecovery'>,
  attempt: SendAttempt<P>,
  entry: Extract<Stage, { kind: 'record' }>,
): Promise<WriteResult<RecordSend['expected']>> {
  let recorded = await write(attempt, entry.write)
  for (let tries = 1; tries < RECORD_TRIES && outdatedAfterStart(entry, recorded); tries += 1) {
    const current = await commands.loadRecovery(attempt.input)
    if ('failure' in current) return recorded
    if (!holds(current.ok.execution, attempt.input.execution))
      return unrecordable(attempt, entry, recorded)
    const { input } = entry.write
    entry.write = {
      ...entry.write,
      input: { ...input, operation: operation(), expected: current.ok.state.revision },
      confirmation: 'new',
    }
    recorded = await write(attempt, entry.write)
  }
  return recorded.kind === 'rejected' && verdictOf(recorded.failure) !== 'outdated'
    ? unrecordable(attempt, entry, recorded)
    : recorded
}

/** Done with: nothing of the attempt is left that only it can finish, so a send that comes again is answered from the records. */
export const concluded = <P>(attempt: SendAttempt<P>): boolean =>
  attempt.stage.kind === 'handed' || attempt.stage.kind === 'unknown'

export async function letGo<P>(attempt: SendAttempt<P>): Promise<void> {
  const { stage, lifetime } = attempt
  try {
    if (stage.kind === 'record' && stage.result.kind === 'started')
      await ownedFacts(stage.result.facts, lifetime)[Symbol.asyncIterator]().return?.()
    else await lifetime.close()
  } catch {}
}

function operation(): ModelOperationId {
  const decoded = decodeModelOperationId(`mop_${randomBytes(16).toString('hex')}`)
  if ('ok' in decoded) return decoded.ok
  throw new Error('invalid generated Model operation')
}

async function readyToStart<P>(
  options: ModelSendBoundaryOptions<P>,
  attempt: SendAttempt<P>,
  entry: Materialization,
  written: ReturnType<Commands['recordMaterialization']>,
): ReturnType<Commands['recordMaterialization']> {
  const result = await written
  if ('failure' in result) return result
  await passWarmFirst(options.warmFirst, attempt, entry.receipt)
  await options.beforeStart?.({ tenant: entry.tenant })
  return result
}

async function acquireResources<P>(
  options: ModelSendBoundaryOptions<P>,
  attempt: SendAttempt<P>,
  dispatches: readonly DispatchRecord[],
  dispatch: DispatchRecord,
): Promise<{ ok: MaterializedTransport | MaterializedLiveTransport } | RefusalReason> {
  const input = attempt.input
  const device = await offerOf(input, options.handshake, { for: options.handshakeWait, dispatches })
  if ('failure' in device) return device
  attempt.device = device.ok
  const acquired = await options.resources.acquire(input)
  if ('failure' in acquired) return acquired
  attempt.lifetime.resource = acquired.ok
  const sent = dispatchOf(dispatch, device.ok, input)
  const own = input.keepAlive === true ? ownPrefixOf(dispatches, dispatch) : undefined
  const prepared = await prepareContinuing(acquired.ok, attempt.lifetime, input, sent, own)
  if ('failure' in prepared) return transportRefusal(prepared.failure)
  attempt.lifetime.prepared = prepared.ok
  const materialized = await prepared.ok.materialize(attempt.signal)
  if ('failure' in materialized) return transportRefusal(materialized.failure)
  attempt.lifetime.materialized = materialized.ok
  return materialized
}

function receiptMatches<P>(
  receipt: MaterializationReceipt,
  original: MaterializationReceipt,
  input: SendDemand<P>,
): boolean {
  return (
    isDeepStrictEqual(receipt, original) &&
    isDeepStrictEqual(receipt.supplier, input.supplier.adoption) &&
    isDeepStrictEqual(receipt.representation, requestRepresentation(input.request)) &&
    /^[0-9a-f]{64}$/u.test(receipt.payloadDigest)
  )
}

export function createAttemptRunner<P>(
  options: ModelSendBoundaryOptions<P>,
  attempts: Map<string, SendAttempt<P>>,
) {
  const { commands, coordinator, credentials } = options
  const unknown = (attempt: SendAttempt<P>, diagnostic: string): SendResult => ({
    kind: 'unknown',
    dispatch: attempt.input.dispatch,
    diagnostic,
  })
  async function write<A extends { operation: ModelOperationId }, T>(
    attempt: SendAttempt<P>,
    entry: Write<A, T>,
  ): Promise<WriteResult<T>> {
    try {
      if (entry.confirmation === 'pending') {
        const query = await commands.query({ ...attempt.input, operation: entry.input.operation })
        if ('failure' in query || query.ok.kind === 'unknown') return { kind: 'unconfirmed' }
        entry.confirmation = query.ok.kind === 'committed' ? 'committed' : 'new'
      }
      // Mark before entering a provider: a thrown or disconnected write can have committed.
      const committed = entry.confirmation === 'committed'
      if (!committed) entry.confirmation = 'pending'
      const result = await entry.run(entry.input)
      if ('ok' in result) {
        entry.confirmation = 'committed'
        return { kind: 'confirmed', value: result.ok }
      }
      if (
        committed ||
        result.failure.kind === 'commit-unknown' ||
        result.failure.kind === 'unavailable'
      )
        return { kind: 'unconfirmed' }
      entry.confirmation = 'new'
      return { kind: 'rejected', failure: result.failure }
    } catch {
      return { kind: 'unconfirmed' }
    }
  }
  async function stop(
    id: string,
    attempt: SendAttempt<P>,
    failure: ModelFailure,
    unreleased: ModelFailure = unavailable('model-send', 'resource-release-failed'),
  ): Promise<SendResult> {
    const released = await attempt.lifetime.close().then(
      () => true,
      () => false,
    )
    const countsOn = attempt.stage.kind === 'acquire' && attempt.threw > 0
    if (!countsOn) attempts.delete(id)
    return refused(released ? failure : unreleased)
  }
  function resolveCredential(
    attempt: SendAttempt<P>,
    selection: CredentialSelection,
  ): Readonly<{ ok: ReadonlyMap<string, string> }> | RefusalReason {
    const resolved = credentials.resolve({
      provider: selection.provider,
      layer: selection.layer,
      purpose: MODEL_SEND,
      access: { principal: attempt.input.principal, tenant: attempt.input.tenant },
    })
    if ('ok' in resolved) return resolved
    const { kind } = resolved.failure
    if (kind === 'denied') return { failure: { kind: 'denied', action: 'model-credential' } }
    if (kind === 'unavailable')
      return { failure: unavailable('model-credential', 'credential-unavailable') }
    const diagnostic = `credential-${kind}`
    return {
      failure: unavailable('model-credential', diagnostic),
      fault: credentialFault(diagnostic),
    }
  }
  function start(attempt: SendAttempt<P>, selection: CredentialSelection): SendStart {
    try {
      const held = heldBack(attempt, options.clock)
      if (held !== null) return held
      const { materialized, resource } = attempt.lifetime
      if (!materialized || !resource) throw new Error('missing send resource')
      if (!isDeepStrictEqual(attempt.receipt, materialized.receipt))
        return {
          kind: 'refused',
          failure: { kind: 'invalid', field: 'receipt', reason: 'changed-after-commit' },
        }
      const credential = resolveCredential(attempt, selection)
      if ('failure' in credential) return { kind: 'refused', ...credential }
      try {
        return begin(resource, materialized, credential.ok, attempt.signal)
      } catch {
        return { kind: 'unknown', diagnostic: 'transport-start-unknown' }
      }
    } catch {
      return { kind: 'refused', failure: unavailable('model-credential', 'credential-unavailable') }
    }
  }
  async function acquire(id: string, attempt: SendAttempt<P>): Promise<Progress> {
    const input = attempt.input
    const records = await commands.dispatches(input)
    if ('failure' in records)
      return { kind: 'complete', result: stop(id, attempt, records.failure) }
    const dispatch = records.ok.find(record => record.dispatch === input.dispatch)
    if (!dispatch || dispatch.send !== 'prepared' || dispatch.materialization !== null) {
      attempts.delete(id)
      return { kind: 'complete', result: unknown(attempt, 'original-send-already-attempted') }
    }
    if (!attempt.signal.aborted && tooLate(attempt, options.clock))
      return refuse(attempt, SEND_DEADLINE)
    const eligible = coordinator.check(input, 'prepare')
    if ('failure' in eligible)
      return { kind: 'complete', result: stop(id, attempt, eligible.failure) }
    if (attempt.signal.aborted)
      return {
        kind: 'complete',
        result: stop(id, attempt, unavailable('model-send', 'cancelled-before-prepare')),
      }
    const materialized = await acquireResources(options, attempt, records.ok, dispatch)
    if ('failure' in materialized) {
      if (materialized.fault !== undefined)
        return refuse(attempt, { kind: 'refused', ...materialized })
      return { kind: 'complete', result: stop(id, attempt, materialized.failure) }
    }
    const receipt = structuredClone(materialized.ok.receipt)
    if (!receiptMatches(receipt, materialized.ok.receipt, input))
      return {
        kind: 'complete',
        result: stop(id, attempt, { kind: 'invalid', field: 'receipt', reason: 'binding' }),
      }
    attempt.receipt = receipt
    const current = await commands.loadRecovery(input)
    if ('failure' in current)
      return { kind: 'complete', result: stop(id, attempt, current.failure) }
    attempt.stage = {
      kind: 'materialization',
      write: {
        input: {
          ...input.execution,
          operation: operation(),
          expected: current.ok.state.revision,
          dispatch: input.dispatch,
          receipt,
          window: attempt.window,
          ...continuedField(attempt.lifetime),
        },
        confirmation: 'new',
        run: entry => readyToStart(options, attempt, entry, commands.recordMaterialization(entry)),
      },
    }
    return { kind: 'continue' }
  }
  async function prepareRefusalWindow(
    attempt: SendAttempt<P>,
    entry: Extract<Stage, { kind: 'refusal' }>,
  ): Promise<Progress> {
    const current = await commands.loadRecovery(attempt.input)
    if ('failure' in current)
      return { kind: 'complete', result: unknown(attempt, 'refusal-revision-unconfirmed') }
    attempt.stage = {
      kind: 'window',
      next: entry.result,
      write: {
        input: {
          ...attempt.input.execution,
          operation: operation(),
          expected: current.ok.state.revision,
          dispatch: attempt.input.dispatch,
          window: attempt.window,
        },
        confirmation: 'new',
        run: input => commands.openReceiveWindow(input),
      },
    }
    return { kind: 'continue' }
  }
  async function recordMaterialization(
    id: string,
    attempt: SendAttempt<P>,
    entry: Extract<Stage, { kind: 'materialization' }>,
  ): Promise<Progress> {
    const result = await write(attempt, entry.write)
    if (result.kind === 'unconfirmed')
      return { kind: 'complete', result: unknown(attempt, 'materialization-commit-unknown') }
    if (result.kind === 'rejected') {
      attempt.stage = { kind: 'acquire' }
      return { kind: 'complete', result: stop(id, attempt, result.failure) }
    }
    attempt.stage = { kind: 'start', revision: result.value.revision }
    return { kind: 'continue' }
  }
  async function recordWindow(
    id: string,
    attempt: SendAttempt<P>,
    entry: Extract<Stage, { kind: 'window' }>,
  ): Promise<Completion> {
    const result = await write(attempt, entry.write)
    if (result.kind === 'unconfirmed')
      return { kind: 'complete', result: unknown(attempt, 'receive-window-commit-unknown') }
    if (result.kind === 'rejected')
      return { kind: 'complete', result: stop(id, attempt, result.failure) }
    return recordStarted(id, attempt, buildRecord(attempt, result.value, operation(), entry.next))
  }
  function startQualified(attempt: SendAttempt<P>, receipt: MaterializationReceipt): SendStart {
    const input = attempt.input
    let original: SendStart | undefined
    let entered = false
    let decision: SendStart
    try {
      const coordinated = coordinator.withinCurrent(input, receipt, attempt.window, selection => {
        if (entered) return original ?? { kind: 'unknown', diagnostic: 'send-start-in-progress' }
        entered = true
        original = start(attempt, selection)
        return original
      })
      decision = original ?? coordinated
    } catch {
      decision = original ?? {
        kind: 'refused',
        failure: unavailable('model-send', 'qualification-unavailable'),
      }
    }
    return decision
  }
  function startAndBuildRecord(
    attempt: SendAttempt<P>,
    entry: Extract<Stage, { kind: 'start' }>,
  ): Extract<Stage, { kind: 'record' }> {
    if (!attempt.receipt) throw new Error('missing receipt')
    const sendOperation = operation()
    const decision = startQualified(attempt, attempt.receipt)
    return buildRecord(attempt, entry.revision, sendOperation, decision)
  }
  function buildRecord(
    attempt: SendAttempt<P>,
    revision: Window['expected'],
    sendOperation: ModelOperationId,
    decision: SendStart,
  ): Extract<Stage, { kind: 'record' }> {
    const input = attempt.input
    const recording: Extract<Stage, { kind: 'record' }> = {
      kind: 'record',
      result: decision,
      write: {
        input: {
          ...input.execution,
          operation: sendOperation,
          expected: revision,
          dispatch: input.dispatch,
          state:
            decision.kind === 'refused'
              ? 'not-sent'
              : decision.kind === 'started' || decision.kind === 'started-live'
                ? 'started'
                : 'unknown',
        },
        confirmation: 'new',
        run: entry => commands.recordSend(entry),
      },
    }
    attempt.stage = recording
    return recording
  }
  async function rejectedRefusal(
    id: string,
    attempt: SendAttempt<P>,
    decision: Extract<SendStart, { kind: 'refused' }>,
    rejection: ModelFailure,
  ): Promise<Completion> {
    if (decision.fault !== undefined)
      return { kind: 'complete', result: await stop(id, attempt, rejection, rejection) }
    if (verdictOf(rejection) === 'outdated')
      return { kind: 'complete', result: await stop(id, attempt, rejection) }
    return {
      kind: 'complete',
      result: await attempt.lifetime.close().then(
        () => refused(decision.failure),
        () => refused(unavailable('model-send', 'resource-release-failed')),
      ),
    }
  }
  async function recordStarted(
    id: string,
    attempt: SendAttempt<P>,
    entry: Extract<Stage, { kind: 'record' }>,
  ): Promise<Completion> {
    const { result: decision } = entry
    const recorded = await writeSendRecord(write, commands, attempt, entry)
    if (recorded.kind === 'rejected' && decision.kind === 'refused')
      return rejectedRefusal(id, attempt, decision, recorded.failure)
    if (recorded.kind !== 'confirmed')
      return { kind: 'complete', result: unknown(attempt, 'send-record-unconfirmed') }
    if (decision.kind === 'refused' && decision.fault !== undefined) {
      attempt.stage = terminalStage(attempt, recorded.value, decision.failure, decision.fault)
      return recordTerminal(id, attempt, attempt.stage)
    }
    if (decision.kind === 'refused')
      return { kind: 'complete', result: stop(id, attempt, decision.failure) }
    if (decision.kind === 'unknown') {
      attempt.stage = { kind: 'unknown', diagnostic: decision.diagnostic }
      try {
        await attempt.lifetime.close()
      } catch {
        return { kind: 'complete', result: unknown(attempt, 'resource-release-failed') }
      }
      return { kind: 'complete', result: unknown(attempt, decision.diagnostic) }
    }
    attempt.stage = { kind: 'handed' }
    return { kind: 'complete', result: handed(decision, attempt.window, attempt.lifetime) }
  }
  function terminalStage(
    attempt: SendAttempt<P>,
    revision: RecordSend['expected'],
    failure: ModelFailure,
    fault: ModelFault,
  ): Extract<Stage, { kind: 'terminal' }> {
    const input = attempt.input
    return {
      kind: 'terminal',
      failure,
      write: {
        input: {
          ...input.execution,
          operation: operation(),
          expected: revision,
          dispatch: input.dispatch,
          window: attempt.window,
          facts: [{ kind: 'ended', termination: neverLeft(fault) }],
        },
        confirmation: 'new',
        run: entry => commands.preserve(entry),
      },
    }
  }
  async function recordTerminal(
    id: string,
    attempt: SendAttempt<P>,
    entry: Extract<Stage, { kind: 'terminal' }>,
  ): Promise<Completion> {
    const written = await write(attempt, entry.write)
    if (written.kind === 'unconfirmed')
      return { kind: 'complete', result: unknown(attempt, 'credential-terminal-unconfirmed') }
    const failure = written.kind === 'rejected' ? written.failure : entry.failure
    return { kind: 'complete', result: stop(id, attempt, failure, failure) }
  }
  async function threw(id: string, attempt: SendAttempt<P>, thrown: unknown): Promise<Progress> {
    const { failure, fault } = prepareThrew(attempt, thrown, options.prepareAttempts)
    if (fault !== undefined) return refuse(attempt, { kind: 'refused', failure, fault })
    return { kind: 'complete', result: await stop(id, attempt, failure) }
  }
  async function failed(id: string, attempt: SendAttempt<P>): Promise<Completion> {
    // A coordinator exception can occur after calling start. Never retry that stage.
    if (attempt.stage.kind === 'start') {
      attempt.stage = { kind: 'unknown', diagnostic: 'coordinator-start-unconfirmed' }
      try {
        await attempt.lifetime.close()
      } catch {
        return { kind: 'complete', result: unknown(attempt, 'resource-release-failed') }
      }
      return { kind: 'complete', result: unknown(attempt, 'coordinator-start-unconfirmed') }
    }
    if (attempt.stage.kind === 'record')
      return { kind: 'complete', result: unknown(attempt, 'send-record-unconfirmed') }
    if (attempt.stage.kind === 'refusal')
      return { kind: 'complete', result: unknown(attempt, 'refusal-revision-unconfirmed') }
    return {
      kind: 'complete',
      result: stop(id, attempt, unavailable('model-send', 'transport-prepare-failed')),
    }
  }
  async function perform(id: string, attempt: SendAttempt<P>): Promise<SendResult> {
    try {
      if (attempt.stage.kind === 'acquire') {
        const result = await acquire(id, attempt).catch((thrown: unknown) =>
          threw(id, attempt, thrown),
        )
        if (result.kind !== 'continue') return result.result
      }
      if (attempt.stage.kind === 'refusal') {
        const result = await prepareRefusalWindow(attempt, attempt.stage)
        if (result.kind !== 'continue') return result.result
      }
      if (attempt.stage.kind === 'materialization') {
        const result = await recordMaterialization(id, attempt, attempt.stage)
        if (result.kind !== 'continue') return result.result
      }
      if (attempt.stage.kind === 'window')
        return (await recordWindow(id, attempt, attempt.stage)).result
      if (attempt.stage.kind === 'start') startAndBuildRecord(attempt, attempt.stage)
      if (attempt.stage.kind === 'record')
        return (await recordStarted(id, attempt, attempt.stage)).result
      if (attempt.stage.kind === 'terminal')
        return (await recordTerminal(id, attempt, attempt.stage)).result
      return unknown(
        attempt,
        attempt.stage.kind === 'unknown'
          ? attempt.stage.diagnostic
          : 'original-send-already-attempted',
      )
    } catch {
      return (await failed(id, attempt)).result
    } finally {
      attempt.busy = false
    }
  }
  return perform
}
