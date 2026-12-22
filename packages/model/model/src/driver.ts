import { randomUUID } from 'node:crypto'
import {
  decodeDispatchId,
  decodeOutputCursor,
  type DispatchRecord,
  type ModelFailure,
  type Termination,
  type Reply,
  type Settlement,
} from '@omne-harness/model-contract'
import {
  type ModelCommands,
  type ModelDriver,
  type ModelDriveInput,
  type ModelInstanceHost,
  type ModelClock,
  type ModelSendBoundary,
  type ModelRetryPolicy,
  type JobHandle,
  type SendDemand,
  type Publication,
  type ExecutionRef,
  type TransportFact,
} from '@omne-harness/model-contract/provider'
import { createObservation } from './observation.ts'
import { executionFailure, verdictOf } from './commands/execution-write.ts'
import { createReceiver, newOperation, type TerminalCompetition } from './receive.ts'
import { pastDeadline, unasked } from './job-endings.ts'
import { jobOverdue, nextLook, type FollowIntervals } from './job-deadline.ts'
import { createBatchFallback } from './batch-fallback.ts'
import { createRetryStage } from './retry-stage.ts'
import { refreshing, type Refreshes } from './driver-refresh.ts'
import { createWarmth, type KeepAlivePolicy } from './cache/warmth.ts'
import { endLive } from './live/ending.ts'
import { createStopAsk } from './stop-request.ts'
import { createHeldSends } from './held-sends.ts'
import { RUNTIME_LOST, sentLost } from './lost-sends.ts'
import { letGoOf } from './let-go.ts'
import { keyOf, onKeyOf } from './call-key.ts'
import type { DriverLive } from './live/hosting.ts'
import type { LiveEnd, LiveRunner } from './live/runner.ts'

type Prepare = Parameters<ModelCommands<unknown>['prepareDispatch']>[0]
type Settle = Parameters<ModelCommands<unknown>['settle']>[0]
type Receiver<P> = ReturnType<typeof createReceiver<P>>
type Recovery<P> = Extract<
  Awaited<ReturnType<ModelCommands<P>['loadRecovery']>>,
  { ok: unknown }
>['ok']
type LiveFinish = Readonly<{ events: Settlement['events']; runner: LiveRunner | null }>
type SettlementWrite<P> = Extract<Finishing<P>['settlement'], { kind: 'write' }>
type Finishing<P> = {
  kind: 'finish'
  execution: ExecutionRef
  receiver: Receiver<P> | null
  live?: LiveFinish
  termination: Termination | null
  driveFailure: ModelFailure | null
  // False while the retry policy may still decide how the failed dispatch ends.
  resolved: boolean
  settlement:
    | { kind: 'ready' }
    | { kind: 'write'; input: Settle; pending: boolean }
    | { kind: 'confirmed' }
}
type Stage<P> =
  | { kind: 'idle' }
  | { kind: 'prepare'; input: Prepare; pending: boolean }
  | { kind: 'send'; demand: SendDemand<P> }
  | { kind: 'not-sent'; demand: SendDemand<P>; refusal: ModelFailure }
  | { kind: 'unsent'; demand: SendDemand<P> }
  | {
      kind: 'receive'
      receiver: Receiver<P>
      execution: ExecutionRef
      demand: SendDemand<P>
      live?: LiveFinish
    }
  | {
      kind: 'job'
      demand: SendDemand<P>
      execution: ExecutionRef
      job: JobHandle
      nextAt: string
      due?: string
      cancelAsked?: boolean
      cancelPropagation?: 'sent' | 'unavailable'
    }
  | {
      kind: 'live'
      runner: LiveRunner
      ending: Promise<LiveEnd>
      execution: ExecutionRef
      demand: SendDemand<P>
      window: string
    }
  | Finishing<P>
  | { kind: 'done' }
  | { kind: 'failed'; failure: ModelFailure }
type Activity<P> = {
  claim: ModelDriveInput<P>
  view: ReturnType<typeof createObservation<P>>
  publication: Publication
  stage: Stage<P>
  spent: Receiver<P>[]
}

function lostSend<P>(active: Activity<P>, demand: SendDemand<P>, termination: Termination | null) {
  if (termination === null) return null
  const live: LiveFinish | undefined =
    demand.request.kind === 'live' ? { events: 'unknown', runner: null } : undefined
  const more = live ? { resolved: true, live } : { resolved: true }
  active.stage = finishing(demand.execution, termination, null, more)
  return { ok: undefined }
}
const blocked = (diagnostic: string) => ({
  failure: { kind: 'unavailable', dependency: 'model-runtime', diagnostic } as const,
})
function generated<T>(value: { ok: T } | { failure: unknown }): T {
  if ('ok' in value) return value.ok
  throw new Error('invalid generated Model identity')
}
function requiresOriginalClaim<P>(
  previous: Activity<P> | undefined,
  input: ModelDriveInput<P>,
): boolean {
  return (
    previous !== undefined &&
    previous.stage.kind !== 'idle' &&
    previous.stage.kind !== 'unsent' &&
    previous.stage.kind !== 'done' &&
    previous.stage.kind !== 'failed' &&
    (previous.claim.operation !== input.operation ||
      previous.claim.instance !== input.instance ||
      (['owner', 'record', 'revision', 'digest'] as const).some(
        field => previous.claim.continuity[field] !== input.continuity[field],
      ))
  )
}
function ownsOperation<P>(
  active: Activity<P> | undefined,
  input: ModelDriveInput<P>,
  unresolved: Recovery<P>['unresolved'][number],
): boolean {
  return (
    unresolved === input.operation ||
    (active?.stage.kind === 'prepare' && unresolved === active.stage.input.operation) ||
    active?.stage.kind === 'send' ||
    (active?.stage.kind === 'receive' && unresolved === active.stage.receiver.pendingOperation()) ||
    (active?.stage.kind === 'finish' &&
      active.stage.settlement.kind === 'write' &&
      unresolved === active.stage.settlement.input.operation)
  )
}
function beginActivity<P>(
  active: Activity<P>,
  execution: ExecutionRef,
  recovery: Recovery<P>,
): void {
  if (recovery.state.control.kind === 'requested')
    active.stage = {
      kind: 'finish',
      execution,
      receiver: null,
      termination: { kind: 'interrupted', control: recovery.state.control.operation },
      driveFailure: null,
      resolved: true,
      settlement: { kind: 'ready' },
    }
  else
    active.stage = {
      kind: 'prepare',
      pending: false,
      input: {
        ...execution,
        expected: recovery.state.revision,
        operation: newOperation(),
        dispatch: generated(decodeDispatchId(`mdisp_${randomUUID()}`)),
        supplier: structuredClone(recovery.request.suppliers[0]),
        policyDecision: null,
        ...(recovery.request.kind === 'llm' && recovery.request.batchFirst !== undefined
          ? { batch: true as const }
          : {}),
      },
    }
}
function finishing<P>(
  execution: ExecutionRef,
  termination: Termination | null,
  driveFailure: ModelFailure | null,
  more: Partial<Pick<Finishing<P>, 'receiver' | 'live' | 'resolved'>> = {},
): Finishing<P> {
  const { receiver = null, resolved = driveFailure !== null, live } = more
  const settlement = { kind: 'ready' } as const
  const stage: Finishing<P> = {
    kind: 'finish',
    execution,
    receiver,
    termination,
    driveFailure,
    resolved,
    settlement,
  }
  return live === undefined ? stage : { ...stage, live }
}
const batchOf = (from: Readonly<{ batch?: true }>) =>
  from.batch === true ? { batch: true as const } : {}
const batching = (c: { outputBatchBytes: number; outputBatchDelayMs: number }) => ({
  batchBytes: c.outputBatchBytes,
  batchDelayMs: c.outputBatchDelayMs,
})
function receiverFor<P>(
  receiving: Readonly<
    { commands: ModelCommands<P>; clock: ModelClock } & ReturnType<typeof batching>
  >,
  view: Activity<P>['view'],
  sent: Readonly<{ demand: SendDemand<P>; window: string; facts: AsyncIterable<TransportFact> }>,
  refresh: () => void,
): Receiver<P> {
  return createReceiver({
    ...receiving,
    ...sent,
    beginContent: () => view.beginContent(),
    rejectContent: () => view.rejectContent(),
    confirm: snapshot => view.confirm(snapshot),
    refresh,
  })
}
function countsOf(
  open: ReadonlySet<string>,
  running: ReadonlySet<string>,
): Readonly<{ pending: number; running: number }> {
  let pending = 0
  for (const key of open) if (!running.has(key)) pending++
  return { pending, running: running.size }
}
async function retire<P>(active: Activity<P>, receiver: Receiver<P>): Promise<void> {
  active.spent.push(receiver)
  await receiver.release()
}
function tellBody(runner: LiveRunner | null | undefined, result: Awaited<Reply<void>>): void {
  if (!runner) return
  if ('ok' in result) runner.feed({ kind: 'settled' })
  else if (verdictOf(result.failure) === 'superseded') runner.feed({ kind: 'superseded' })
}
function refusePrepare<P>(
  active: Activity<P>,
  execution: ExecutionRef,
  prepared: { failure: ModelFailure },
): Awaited<Reply<void>> {
  switch (verdictOf(prepared.failure)) {
    case 'unconfirmed':
      return prepared
    case 'outdated':
    case 'superseded':
      active.stage = { kind: 'idle' }
      return prepared
    case 'refused':
      active.stage = finishing(execution, executionFailure(prepared.failure), prepared.failure)
      return { ok: undefined }
  }
}
async function recoveryOf<P>(
  commands: ModelCommands<P>,
  open: Set<string>,
  input: ModelDriveInput<P>,
  key: string,
) {
  try {
    const initial = await commands.loadRecovery(input)
    if ('ok' in initial && initial.ok.state.phase === 'settled') open.delete(key)
    else if ('ok' in initial) open.add(key)
    return initial
  } catch {
    return blocked('drive-unconfirmed')
  }
}
// A process that never drove the call takes it up from its last dispatch: one the store holds
// ended is concluded; one that may have gone out lost its transport; one never materialized is sent.
async function resumedStage<P>(
  commands: ModelCommands<P>,
  input: ModelDriveInput<P>,
  execution: ExecutionRef,
  recovery: Recovery<P>,
  latest: DispatchRecord,
): Reply<Stage<P>> {
  const ending = recovery.logicalTerminal
  if (ending === null && latest.job !== undefined && latest.terminal === null) {
    const request = await commands.loadRequest(input)
    if ('failure' in request) return request
    return {
      ok: {
        kind: 'job',
        execution,
        job: latest.job,
        nextAt: '1970-01-01T00:00:00Z',
        demand: {
          principal: input.principal,
          tenant: input.tenant,
          call: input.call,
          execution,
          dispatch: latest.dispatch,
          request: request.ok,
          supplier: latest.supplier,
          consumer: recovery.state.consumer,
          initiator: recovery.initiator,
          ...batchOf(latest),
        },
      },
    }
  }
  if (ending !== null || latest.materialization !== null) {
    const live: LiveFinish | undefined =
      recovery.request.kind === 'live' ? { events: 'unknown', runner: null } : undefined
    const resolved = ending === null
    return {
      ok: finishing(
        execution,
        ending ?? RUNTIME_LOST,
        null,
        live ? { resolved, live } : { resolved },
      ),
    }
  }
  const request = await commands.loadRequest(input)
  if ('failure' in request) return request
  return {
    ok: {
      kind: 'send',
      demand: {
        principal: input.principal,
        tenant: input.tenant,
        call: input.call,
        execution,
        dispatch: latest.dispatch,
        request: request.ok,
        supplier: latest.supplier,
        consumer: recovery.state.consumer,
        initiator: recovery.initiator,
        ...batchOf(latest),
      },
    },
  }
}
async function notSentTerminal<P>(
  commands: ModelCommands<P>,
  demand: SendDemand<P>,
): Reply<Termination | null> {
  try {
    const records = await commands.dispatches(demand)
    if ('failure' in records) return records
    const record = records.ok.find(item => item.dispatch === demand.dispatch)
    return {
      ok:
        record?.send === 'not-sent' && record.terminal?.kind === 'failed' ? record.terminal : null,
    }
  } catch {
    return blocked('dispatch-record-unconfirmed')
  }
}
function createSettlement<P>(deps: {
  commands: ModelCommands<P>
  refreshProjection(input: Pick<ModelDriveInput<P>, 'tenant' | 'call'>): void
  ended(input: Pick<ModelDriveInput<P>, 'tenant' | 'call'>): void
}) {
  const { commands, refreshProjection, ended } = deps
  async function prepareSettlement(
    active: Activity<P>,
    entry: Finishing<P>,
    termination: Termination,
  ): Reply<void> {
    const current = await commands.loadRecovery(active.claim)
    if ('failure' in current) return current
    if (current.ok.state.phase === 'settled') {
      entry.settlement = { kind: 'confirmed' }
      return { ok: undefined }
    }
    if (
      current.ok.execution?.instance !== entry.execution.instance ||
      current.ok.execution.generation !== entry.execution.generation
    )
      return blocked('pending-settle-generation-changed')
    entry.settlement = {
      kind: 'write',
      pending: false,
      input: {
        ...entry.execution,
        operation: newOperation(),
        expected: current.ok.state.revision,
        termination,
        ...(entry.live === undefined ? {} : { events: entry.live.events }),
      },
    }
    return { ok: undefined }
  }
  async function replaceSettlement(
    active: Activity<P>,
    entry: Finishing<P>,
    write: SettlementWrite<P>,
    result: { failure: ModelFailure },
    competition: TerminalCompetition,
  ): Reply<void> {
    const known = await commands.query({ ...active.claim, operation: write.input.operation })
    if ('failure' in known) return known
    if (known.ok.kind === 'unknown')
      return { failure: { kind: 'commit-unknown', operation: write.input.operation } }
    if (known.ok.kind === 'committed') return result
    const current = await commands.loadRecovery(active.claim)
    if ('failure' in current) return current
    if (current.ok.state.phase === 'settled') {
      entry.settlement = { kind: 'confirmed' }
      refreshProjection(active.claim)
      return { ok: undefined }
    }
    if (
      competition.replaced ||
      current.ok.execution?.instance !== write.input.instance ||
      current.ok.execution.generation !== write.input.generation
    )
      return result
    competition.replaced = true
    entry.settlement = {
      kind: 'write',
      pending: false,
      input: { ...write.input, operation: newOperation(), expected: current.ok.state.revision },
    }
    return { ok: undefined }
  }
  async function writeSettlement(
    active: Activity<P>,
    entry: Finishing<P>,
    write: SettlementWrite<P>,
    competition: TerminalCompetition,
  ): Reply<void> {
    let committed = false
    if (write.pending) {
      const known = await commands.query({ ...active.claim, operation: write.input.operation })
      if ('failure' in known) return known
      if (known.ok.kind === 'unknown')
        return { failure: { kind: 'commit-unknown', operation: write.input.operation } }
      committed = known.ok.kind === 'committed'
    }
    write.pending = true
    const result = await commands.settle(write.input)
    if ('ok' in result) {
      // Fix the confirmed phase before an optional projection read can fail.
      entry.settlement = { kind: 'confirmed' }
      refreshProjection(active.claim)
      return { ok: undefined }
    }
    if (
      committed ||
      result.failure.kind !== 'conflict' ||
      result.failure.operation !== write.input.operation ||
      result.failure.revision === write.input.expected
    )
      return result
    return replaceSettlement(active, entry, write, result, competition)
  }
  async function settle(
    active: Activity<P>,
    entry: Finishing<P>,
    competition: TerminalCompetition,
  ): Reply<void> {
    if (!entry.termination) return blocked('original-terminal-control-unavailable')
    while (entry.settlement.kind !== 'confirmed') {
      const result =
        entry.settlement.kind === 'ready'
          ? await prepareSettlement(active, entry, entry.termination)
          : await writeSettlement(active, entry, entry.settlement, competition)
      if ('failure' in result) return result
    }
    ended(active.claim)
    return { ok: undefined }
  }
  return { settle }
}
export function createModelDriver<P>(
  commands: ModelCommands<P>,
  instances: ModelInstanceHost<P>,
  clock: ModelClock,
  configuration: {
    observerBufferBytes: number
    observerCheckIntervalMs: number
    outputBatchBytes: number
    outputBatchDelayMs: number
    keepAlive?: KeepAlivePolicy
  } & FollowIntervals,
  send: ModelSendBoundary<P>,
  retry: ModelRetryPolicy<P>,
  live: DriverLive<P>,
) {
  const activities = new Map<string, Activity<P>>()
  const running = new Set<string>()
  const open = new Set<string>()
  const refreshes: Refreshes = new Map()
  const retryStep = createRetryStage({ commands, retry, clock, instances })
  const normalDispatch = createBatchFallback(commands)
  const warm = { policy: configuration.keepAlive ?? null, ...batching(configuration) }
  const warmthStep = createWarmth({ commands, send, clock, instances, ...warm })
  const admitted = onKeyOf(key => open.add(key))
  const ended = onKeyOf(key => open.delete(key))
  const counts = () => countsOf(open, running)
  async function refresh(input: Pick<ModelDriveInput<P>, 'tenant' | 'call'>) {
    const key = keyOf(input)
    const active = key && activities.get(key)
    if (!active) return
    const epoch = active.view.epoch()
    const current = await commands.loadRecovery(active.claim)
    if ('ok' in current) active.view.refresh(current.ok.state, epoch)
  }
  const refreshProjection = (input: Pick<ModelDriveInput<P>, 'tenant' | 'call'>) =>
    requestRefresh(input, 'receive')
  const requestRefresh = refreshing<P>(refreshes, refresh)
  const askStop = createStopAsk({ send, commands, refresh: requestRefresh })
  const held = createHeldSends(send)
  const { settle } = createSettlement({ commands, refreshProjection, ended })
  async function finish(
    active: Activity<P>,
    entry: Finishing<P>,
    competition: TerminalCompetition,
  ): Reply<void> {
    const releasing = Promise.all(
      [...active.spent, entry.receiver].map(receiver => receiver?.release() ?? { ok: undefined }),
    )
    let result: Awaited<Reply<void>>
    try {
      result = await settle(active, entry, competition)
    } catch {
      result = blocked('settle-unconfirmed')
    }
    const unreleased = (await releasing).find(released => 'failure' in released)
    tellBody(entry.live?.runner, result)
    if ('failure' in result) return result
    if (unreleased !== undefined) return unreleased
    active.stage = entry.driveFailure
      ? { kind: 'failed', failure: entry.driveFailure }
      : { kind: 'done' }
    return entry.driveFailure ? { failure: entry.driveFailure } : { ok: undefined }
  }
  async function recoverUnowned(
    active: Activity<P> | undefined,
    input: ModelDriveInput<P>,
    operations: Recovery<P>['unresolved'],
  ): Reply<void> {
    // Each owner replays its own fixed write. Sender-private operations must reach sender.
    for (const unresolved of operations) {
      if (ownsOperation(active, input, unresolved)) continue
      const known = await commands.query({ ...input, operation: unresolved })
      if ('failure' in known) return known
      if (known.ok.kind === 'unknown')
        return { failure: { kind: 'commit-unknown', operation: unresolved } }
      return blocked('unresolved-operation-without-original-input')
    }
    return { ok: undefined }
  }
  async function publishActivity(
    key: string,
    input: ModelDriveInput<P>,
    execution: ExecutionRef,
    recovery: Recovery<P>,
    records: readonly DispatchRecord[],
  ): Reply<Activity<P>> {
    const view = createObservation({
      access: input,
      instance: input.instance,
      directory: instances.directory,
      clock,
      bufferBytes: configuration.observerBufferBytes,
      checkIntervalMs: configuration.observerCheckIntervalMs,
      initial:
        records.length === 0 && !recovery.unresolved.length
          ? {
              call: input.call,
              cursor: generated(decodeOutputCursor('0')),
              blocks: [],
              state: recovery.state,
            }
          : null,
    })
    const published = await instances.publish(execution, view.handle)
    if ('failure' in published) return published
    const active: Activity<P> = {
      claim: input,
      view,
      publication: published.ok,
      stage: records.length > 0 ? { kind: 'done' } : { kind: 'idle' },
      spent: [],
    }
    activities.set(key, active)
    const latest = records.at(-1)
    if (latest !== undefined && recovery.state.phase !== 'settled') {
      const resumed = await resumedStage(commands, input, execution, recovery, latest)
      if ('failure' in resumed) return resumed
      active.stage = resumed.ok
    }
    return { ok: active }
  }
  async function restoreActivity(
    input: ModelDriveInput<P>,
    execution: ExecutionRef,
    key: string,
    active: Activity<P> | undefined,
  ): Reply<{ active: Activity<P>; recovery: Recovery<P> } | null> {
    const recovery = await commands.loadRecovery(input)
    if ('failure' in recovery) return recovery
    if (!active && recovery.ok.state.phase === 'settled') return { ok: null }
    const records = await commands.dispatches(input)
    if ('failure' in records) return records
    if (!active || active.view.handle.instance !== input.instance) {
      const published = await publishActivity(key, input, execution, recovery.ok, records.ok)
      if ('failure' in published) return published
      active = published.ok
    }
    if (recovery.ok.state.phase === 'settled') ended(input)
    if (active.stage.kind === 'idle') {
      if (records.ok.length || recovery.ok.state.phase === 'settled') return { ok: null }
      beginActivity(active, execution, recovery.ok)
    }
    return { ok: { active, recovery: recovery.ok } }
  }
  async function prepareDispatch(
    active: Activity<P>,
    entry: Extract<Stage<P>, { kind: 'prepare' }>,
    input: ModelDriveInput<P>,
    execution: ExecutionRef,
    recovery: Recovery<P>,
  ): Reply<void> {
    if (execution.generation !== entry.input.generation)
      return blocked('pending-prepare-generation-changed')
    let committed = false
    if (entry.pending) {
      const known = await commands.query({ ...input, operation: entry.input.operation })
      if ('failure' in known) return known
      committed = known.ok.kind === 'committed'
      if (known.ok.kind === 'unknown')
        return { failure: { kind: 'commit-unknown', operation: entry.input.operation } }
    }
    entry.pending = true
    const prepared = await commands.prepareDispatch(entry.input)
    if ('failure' in prepared)
      return committed ? prepared : refusePrepare(active, execution, prepared)
    const request = await commands.loadRequest(input)
    if ('failure' in request) return request
    active.stage = {
      kind: 'send',
      demand: {
        principal: input.principal,
        tenant: input.tenant,
        call: input.call,
        execution,
        dispatch: entry.input.dispatch,
        request: request.ok,
        supplier: entry.input.supplier,
        consumer: recovery.state.consumer,
        initiator: recovery.initiator,
        ...batchOf(entry.input),
      },
    }
    refreshProjection(input)
    return { ok: undefined }
  }
  async function settleNotSent(
    active: Activity<P>,
    entry: Extract<Stage<P>, { kind: 'not-sent' }>,
    input: ModelDriveInput<P>,
  ): Reply<void> {
    const terminal = await notSentTerminal(commands, entry.demand)
    if ('failure' in terminal) return terminal
    const ending = (termination: Termination, driveFailure: ModelFailure | null) =>
      finishing<P>(entry.demand.execution, termination, driveFailure)
    refreshProjection(input)
    if (terminal.ok !== null) {
      active.stage = ending(terminal.ok, null)
      return { ok: undefined }
    }
    switch (verdictOf(entry.refusal)) {
      case 'refused':
        active.stage = ending(executionFailure(entry.refusal), entry.refusal)
        return { ok: undefined }
      case 'unconfirmed':
      case 'outdated':
        active.stage = { kind: 'unsent', demand: entry.demand }
        return { failure: entry.refusal }
      case 'superseded':
        active.stage = { kind: 'failed', failure: entry.refusal }
        return { failure: entry.refusal }
    }
  }
  async function sendDispatch(
    active: Activity<P>,
    demand: SendDemand<P>,
    input: ModelDriveInput<P>,
    signal: AbortSignal,
  ): Reply<void> {
    const sent = await held.send(demand, signal)
    if (sent.kind === 'unknown') {
      refreshProjection(input)
      return lostSend(active, demand, await sentLost(commands, demand)) ?? blocked(sent.diagnostic)
    }
    if (sent.kind === 'not-started') {
      active.stage = { kind: 'not-sent', demand, refusal: sent.failure }
      return settleNotSent(active, active.stage, input)
    }
    if (sent.kind === 'started-live') {
      const runner = live.run(demand, sent.session)
      const { execution } = demand
      const { window } = sent
      active.stage = { kind: 'live', execution, runner, ending: runner.start(), demand, window }
      refreshProjection(input)
      return { ok: undefined }
    }
    active.stage = {
      kind: 'receive',
      execution: demand.execution,
      demand,
      receiver: receiverOf(active, demand, sent.window, sent.facts, input),
    }
    refreshProjection(input)
    return { ok: undefined }
  }
  const receiving = { commands, clock, ...batching(configuration) }
  const receiverOf = (
    active: Activity<P>,
    demand: SendDemand<P>,
    window: string,
    facts: AsyncIterable<TransportFact>,
    input: ModelDriveInput<P>,
  ) =>
    receiverFor(receiving, active.view, { demand, window, facts }, () => refreshProjection(input))
  async function followJob(
    active: Activity<P>,
    entry: Extract<Stage<P>, { kind: 'job' }>,
    input: ModelDriveInput<P>,
    signal: AbortSignal,
  ): Reply<void> {
    const waited = await clock.waitUntil(entry.nextAt, signal)
    if (waited === 'cancelled') return { ok: undefined }
    const current = await commands.loadRecovery(entry.demand)
    if ('failure' in current) return current
    const overdue = await jobOverdue({ commands, clock }, entry, current.ok.request)
    const asked = await askStop(entry, current.ok.state, input, signal, false)
    if ('failure' in asked) return asked
    const follow = send.follow
    if (follow === undefined)
      return { failure: { kind: 'invalid', field: 'follow', reason: 'not-provided' } }
    // Past the deadline the upstream is still asked once: products it finished are taken, not thrown away.
    const answer = await follow(entry.demand, signal)
    if (answer.kind === 'finished') {
      const stopping = current.ok.state.control.kind !== 'none'
      return receiveJobEnd(active, entry, input, stopping ? answer.facts : unasked(answer.facts))
    }
    if (!overdue) {
      entry.nextAt = nextLook(clock.now(), configuration, entry)
      return { ok: undefined }
    }
    const stopped = await askStop(entry, current.ok.state, input, signal, true)
    if ('failure' in stopped) return stopped
    return receiveJobEnd(active, entry, input, pastDeadline())
  }
  async function receiveJobEnd(
    active: Activity<P>,
    entry: Extract<Stage<P>, { kind: 'job' }>,
    input: ModelDriveInput<P>,
    facts: AsyncIterable<TransportFact>,
  ): Reply<void> {
    const current = await commands.loadRecovery(entry.demand)
    if ('failure' in current) return current
    const window = randomUUID()
    const opened = await commands.openReceiveWindow({
      ...entry.execution,
      operation: newOperation(),
      expected: current.ok.state.revision,
      dispatch: entry.demand.dispatch,
      window,
    })
    if ('failure' in opened) return { failure: opened.failure }
    active.stage = {
      kind: 'receive',
      execution: entry.execution,
      demand: entry.demand,
      receiver: receiverOf(active, entry.demand, window, facts, input),
    }
    return { ok: undefined }
  }
  async function receiveDispatch(
    active: Activity<P>,
    entry: Extract<Stage<P>, { kind: 'receive' }>,
    signal: AbortSignal,
    competition: TerminalCompetition,
  ): Reply<boolean> {
    // A live ending is decided already: writing it goes on while the process stops.
    const until = entry.live === undefined ? signal : new AbortController().signal
    const received = await entry.receiver.run(until, competition)
    if ('failure' in received) {
      if (verdictOf(received.failure) === 'superseded')
        entry.live?.runner?.feed({ kind: 'superseded' })
      return received
    }
    if (!received.ok) return { ok: false }
    const { receiver, live } = entry
    const { termination, failure, job } = received.ok
    if (job !== undefined && termination === null) {
      await retire(active, receiver)
      active.stage = {
        kind: 'job',
        demand: entry.demand,
        execution: entry.execution,
        job,
        nextAt: nextLook(clock.now(), configuration, entry),
      }
      return { ok: true }
    }
    active.stage = finishing(
      entry.execution,
      termination,
      failure,
      live ? { receiver, live } : { receiver },
    )
    return { ok: true }
  }
  async function liveDispatch(
    active: Activity<P>,
    entry: Extract<Stage<P>, { kind: 'live' }>,
    input: ModelDriveInput<P>,
    signal: AbortSignal,
  ): Promise<void> {
    const { runner, demand, window } = entry
    const ended = await endLive(commands, active.claim, runner, entry.ending, signal)
    const receiver = receiverOf(active, demand, window, ended.facts, input)
    const live = { runner, events: { last: ended.last } }
    active.stage = {
      kind: 'receive',
      execution: entry.execution,
      demand: entry.demand,
      receiver,
      live,
    }
  }
  async function sendOrSettle(
    active: Activity<P>,
    input: ModelDriveInput<P>,
    signal: AbortSignal,
  ): Reply<void> {
    if (active.stage.kind === 'send' || active.stage.kind === 'unsent')
      return sendDispatch(active, active.stage.demand, input, signal)
    if (active.stage.kind === 'not-sent') return settleNotSent(active, active.stage, input)
    return { ok: undefined }
  }
  async function redispatch(
    active: Activity<P>,
    entry: Finishing<P>,
    input: ModelDriveInput<P>,
    prepare: Prepare,
  ): Reply<boolean> {
    if (entry.receiver !== null) await retire(active, entry.receiver)
    active.stage = { kind: 'prepare', pending: false, input: prepare }
    refreshProjection(input)
    return { ok: true }
  }
  // True: the retry policy decided another dispatch, and its prepare stage is set.
  async function conclude(
    active: Activity<P>,
    entry: Finishing<P>,
    input: ModelDriveInput<P>,
    execution: ExecutionRef,
    competition: TerminalCompetition,
  ): Reply<boolean> {
    if (entry.termination !== null && entry.driveFailure === null) {
      const { termination } = entry
      const normal = await normalDispatch({ claim: input, execution, termination })
      if ('failure' in normal) return normal
      if (normal.ok !== null) return redispatch(active, entry, input, normal.ok)
    }
    if (!entry.resolved && entry.termination !== null) {
      const next = await retryStep({ claim: input, execution, termination: entry.termination })
      if ('failure' in next) return next
      if (next.ok.kind === 'waiting') return { ok: false }
      if (next.ok.kind === 'again') return redispatch(active, entry, input, next.ok.prepare)
      entry.termination = next.ok.termination
      entry.resolved = true
    }
    const finished = await finish(active, entry, competition)
    return 'failure' in finished ? finished : { ok: false }
  }
  // The stage after one dispatch is 'finish' when the dispatch ended; anything else ends the drive.
  async function runDispatch(
    active: Activity<P>,
    input: ModelDriveInput<P>,
    execution: ExecutionRef,
    recovery: Recovery<P>,
    signal: AbortSignal,
    competition: TerminalCompetition,
  ): Reply<Finishing<P> | null> {
    if (active.stage.kind === 'prepare') {
      const prepared = await prepareDispatch(active, active.stage, input, execution, recovery)
      if ('failure' in prepared) return prepared
    }
    const sent = await sendOrSettle(active, input, signal)
    if ('failure' in sent) return sent
    for (;;) {
      if (active.stage.kind === 'live') await liveDispatch(active, active.stage, input, signal)
      if (active.stage.kind === 'receive') {
        const received = await receiveDispatch(active, active.stage, signal, competition)
        if ('failure' in received) return received
      }
      if (active.stage.kind === 'job') {
        const followed = await followJob(active, active.stage, input, signal)
        if ('failure' in followed) return followed
        if (signal.aborted) break
        continue
      }
      break
    }
    if (active.stage.kind === 'failed') return { failure: active.stage.failure }
    return { ok: active.stage.kind === 'finish' ? active.stage : null }
  }
  async function runStages(
    active: Activity<P>,
    input: ModelDriveInput<P>,
    execution: ExecutionRef,
    recovery: Recovery<P>,
    signal: AbortSignal,
    competition: TerminalCompetition,
  ): Reply<void> {
    for (;;) {
      const ended = await runDispatch(active, input, execution, recovery, signal, competition)
      if ('failure' in ended) return ended
      if (ended.ok === null) return { ok: undefined }
      const again = await conclude(active, ended.ok, input, execution, competition)
      if ('failure' in again) return again
      if (!again.ok) return { ok: undefined }
    }
  }
  async function resume(
    input: ModelDriveInput<P>,
    initial: Recovery<P>,
    key: string,
    signal: AbortSignal,
    competition: TerminalCompetition,
  ): Reply<void> {
    const previous = activities.get(key)
    if (requiresOriginalClaim(previous, input))
      return blocked('pending-work-requires-original-claim')
    const recovered = await recoverUnowned(previous, input, initial.unresolved)
    if ('failure' in recovered) return recovered
    const execution = await commands.claim(input)
    if ('failure' in execution) return execution
    if (signal.aborted) return { ok: undefined }
    const restored = await restoreActivity(input, execution.ok, key, previous)
    if ('failure' in restored) return restored
    if (!restored.ok) return { ok: undefined }
    return runStages(
      restored.ok.active,
      input,
      execution.ok,
      restored.ok.recovery,
      signal,
      competition,
    )
  }
  const released = onKeyOf(key => activities.delete(key))
  const driver: ModelDriver<P> = {
    async drive(original, signal) {
      const { principal, tenant, call, instance, operation, continuity } = original
      const input = {
        principal,
        tenant,
        ...structuredClone({ call, instance, operation, continuity }),
      }
      if (signal.aborted) return { ok: undefined }
      const key = keyOf(input)
      if (!key) return { failure: { kind: 'denied', action: 'tenant' } }
      const initial = await recoveryOf(commands, open, input, key)
      if ('ok' in initial && signal.aborted) return { ok: undefined }
      if (running.has(key)) return 'failure' in initial ? initial : blocked('drive-already-running')
      running.add(key)
      let ran: Awaited<Reply<void>> = 'failure' in initial ? initial : blocked('drive-unconfirmed')
      try {
        if ('ok' in initial) ran = await driveOnce(input, key, initial.ok, signal)
      } catch {
      } finally {
        await held.settle(input, activities.get(key)?.stage, ran)
        running.delete(key)
      }
      return ran
    },
    letGo: target => letGoOf({ held, activities, instances }, target),
  }
  async function driveOnce(
    input: ModelDriveInput<P>,
    key: string,
    initial: Recovery<P>,
    signal: AbortSignal,
  ) {
    const ran = await resume(input, initial, key, signal, { replaced: false })
    return 'failure' in ran ? ran : await warmthStep(input, initial.state.warmth, signal)
  }
  return { driver, requestRefresh, admitted, counts, released }
}
