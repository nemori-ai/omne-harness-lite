import { randomUUID } from 'node:crypto'
import {
  decodeDispatchId,
  type CallState,
  type DispatchRecord,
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
  ): Promise<'again' | 'stop'> {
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
    if ('failure' in prepared) return 'stop'
    const request = await commands.loadRequest(input)
    if ('failure' in request) {
      await leave(input)
      return 'stop'
    }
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
    if (result.kind !== 'started') {
      await leave(input)
      return 'stop'
    }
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
      if (!(await read(receiver, signal))) await leave(input)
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
  /** A keep-alive this execution could not bring to its end is given up with it: the next execution ends it as lost. */
  async function leave(input: ModelDriveInput<P>): Promise<void> {
    await commands.claim({ ...input, operation: newOperation() })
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
      if ((await sendOnce(input, recovery, execution, standing.carries, signal)) === 'stop')
        return { ok: undefined }
    }
    return { ok: undefined }
  }
}
