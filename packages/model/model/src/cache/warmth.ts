import { randomUUID } from 'node:crypto'
import {
  decodeDispatchId,
  type CallState,
  type DispatchId,
  type DispatchRecord,
  type ModelFailure,
  type Reply,
} from '@omne-harness/model-contract'
import type {
  ActorRef,
  ExecutionRef,
  ModelClock,
  ModelCommands,
  ModelDriveInput,
  ModelInstanceHost,
  ModelSendBoundary,
  SendDemand,
} from '@omne-harness/model-contract/provider'
import { verdictOf } from '../commands/execution-write.ts'
import { createReceiver, newOperation } from '../receive.ts'
import type { KeepAlivePolicy } from './keep-alive.ts'
import { warmthOf } from './warmth-call.ts'

/** What a keep-alive takes of the call it is made for: the state it is written against, and who asked for it. */
export type WarmthRecovery = Readonly<{ state: CallState; initiator: ActorRef }>

export type { KeepAlivePolicy }

export type WarmthPorts<P> = Readonly<{
  commands: ModelCommands<P>
  send: ModelSendBoundary<P>
  clock: ModelClock
  instances: ModelInstanceHost<P>
  /** Absent: this assembly keeps no chain warm, and every standing is left alone. */
  policy: KeepAlivePolicy | null
  batchBytes: number
  batchDelayMs: number
}>

const READ_TRIES = 8

/** What one keep-alive came to: another may follow, none follows, or ending it could not be written. */
type Went = 'again' | 'stop' | Readonly<{ failure: ModelFailure }>

const dispatchId = (): ReturnType<typeof decodeDispatchId> =>
  decodeDispatchId(`mdisp_${randomUUID()}`)

/** One keep-alive of a settled call, by the records it already holds: its own dispatch, sent and read to its end. */
export function createWarmth<P>(ports: WarmthPorts<P>) {
  const { commands, clock, instances, send } = ports
  async function sendOnce(
    input: ModelDriveInput<P>,
    recovery: WarmthRecovery,
    execution: ExecutionRef,
    carries: DispatchRecord,
    signal: AbortSignal,
  ): Promise<Went> {
    const dispatch = dispatchId()
    if ('failure' in dispatch) return 'stop'
    const supplier = structuredClone(carries.supplier)
    const prepared = await commands.prepareDispatch({
      ...execution,
      expected: recovery.state.revision,
      operation: newOperation(),
      dispatch: dispatch.ok,
      supplier,
      policyDecision: null,
      keepAlive: true,
    })
    const giveUp = async (): Promise<Went> => (await leave(execution, dispatch.ok)) ?? 'stop'
    if ('failure' in prepared)
      return verdictOf(prepared.failure) === 'unconfirmed' ? giveUp() : 'stop'
    const request = await commands.loadRequest(input)
    if ('failure' in request) return giveUp()
    const demand: SendDemand<P> = {
      principal: input.principal,
      tenant: input.tenant,
      call: input.call,
      execution,
      dispatch: dispatch.ok,
      request: request.ok,
      supplier,
      consumer: recovery.state.consumer,
      initiator: recovery.initiator,
      keepAlive: true,
    }
    const result = await send.send(demand, signal)
    if (result.kind !== 'started') return giveUp()
    const receiver = createReceiver({
      commands,
      clock,
      demand,
      window: result.window,
      facts: result.facts,
      batchBytes: ports.batchBytes,
      batchDelayMs: ports.batchDelayMs,
      beginContent: () => {},
      rejectContent: () => {},
      confirm: () => {},
      refresh: () => {},
    })
    try {
      if (!(await read(receiver, signal))) {
        const left = await leave(execution, dispatch.ok)
        if (left !== null) return left
      }
    } finally {
      await receiver.release()
    }
    return 'again'
  }
  /** Reads a keep-alive to its end. A write another one outdated is made again against the call as it is now. */
  async function read(
    receiver: ReturnType<typeof createReceiver<P>>,
    signal: AbortSignal,
  ): Promise<boolean> {
    for (let tries = 0; tries < READ_TRIES && !signal.aborted; tries += 1) {
      const ended = await receiver.run(signal, { replaced: false })
      if ('ok' in ended) return ended.ok !== null && ended.ok.failure === null
      if (verdictOf(ended.failure) !== 'outdated') return false
    }
    return false
  }
  /**
   * A keep-alive this execution cannot bring to its end it ends as lost itself. One that is not there, or is no longer
   * this execution's to end, is left as it is: the execution that took the call over ends it.
   */
  async function leave(
    execution: ExecutionRef,
    dispatch: DispatchId,
  ): Promise<Readonly<{ failure: ModelFailure }> | null> {
    const ended = await commands.endKeepAlive({ ...execution, operation: newOperation(), dispatch })
    if ('ok' in ended) return null
    const verdict = verdictOf(ended.failure)
    return verdict === 'superseded' || verdict === 'refused' ? null : ended
  }
  /** Looks at the warmth of one settled call and acts once: waits for its instant, sends one, or leaves it. */
  return async function step(
    input: ModelDriveInput<P>,
    hint: CallState['warmth'],
    signal: AbortSignal,
  ): Reply<void> {
    const { policy } = ports
    if (policy === null || hint === undefined) return { ok: undefined }
    const current = await commands.loadRecovery(input)
    if ('failure' in current) return { ok: undefined }
    const recovery: WarmthRecovery = current.ok
    if (recovery.state.phase !== 'settled' || recovery.state.warmth === undefined)
      return { ok: undefined }
    const claimed = await commands.claim(input)
    if ('failure' in claimed) return { ok: undefined }
    const execution = claimed.ok
    for (let round = 0; round < 2; round += 1) {
      const records = await commands.dispatches(input)
      if ('failure' in records) return { ok: undefined }
      const standing = warmthOf({
        dispatches: records.ok,
        wish: recovery.state.warmth,
        policy,
        now: clock.now(),
      })
      if (standing.kind === 'due') {
        await instances.schedule({ tenant: input.tenant, call: input.call, notBefore: standing.at })
        return { ok: undefined }
      }
      if (standing.kind !== 'send') return { ok: undefined }
      if (signal.aborted) return { ok: undefined }
      const went = await sendOnce(input, recovery, execution, standing.carries, signal)
      if (went === 'stop') return { ok: undefined }
      if (went !== 'again') return went
    }
    return { ok: undefined }
  }
}
