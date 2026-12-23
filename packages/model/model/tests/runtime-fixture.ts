import { fail, succeed } from '@omne-harness/operation-result'
import {
  createModelRuntime,
  type ModelConfiguration,
  type ModelLiveness,
  type SendResources,
} from '@omne-harness/model'
import { createTestModelDependencies, type MemoryModelEvidence } from '@omne-harness/model/testing'
import { requestRepresentation } from '@omne-harness/model-contract/provider'
import { createScriptedTransport } from '@omne-harness/model-contract/testing'
import {
  type LlmModelRequest,
  type MaterializationReceipt,
  type ModelCallId,
  type ModelInstanceId,
} from '@omne-harness/model-contract'
import {
  type JobAnswer,
  type JobCancelAnswer,
  type ModelCommands,
  type ModelRetryPolicy,
  type Publication,
  type TransportFact,
} from '@omne-harness/model-contract/provider'
import { fixture, instance, op, proof } from './memory-fixture.ts'

type Refusal =
  | NonNullable<Parameters<typeof createScriptedTransport>[0]['rejection']>['failure']
  | null

export const configuration: ModelConfiguration = {
  outputBatchBytes: 1024,
  outputBatchDelayMs: 0,
  observerBufferBytes: 1024,
  observerCheckIntervalMs: 25,
  resultPageTargetBytes: 128,
  readIdleMs: 1000,
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => {
    resolve = done
  })
  return { promise, resolve }
}
export async function eventually(predicate: () => boolean) {
  for (let i = 0; i < 3000; i++) {
    if (predicate()) return
    await Promise.resolve()
  }
  throw new Error('controlled runtime did not reach the expected boundary')
}
export function runtimeFixture(
  config: Partial<ModelConfiguration> = {},
  wrap?: (
    commands: ModelCommands<ReturnType<typeof fixture>['principal']>,
  ) => ModelCommands<ReturnType<typeof fixture>['principal']>,
  handoff?: MemoryModelEvidence['handoff'],
  liveness?: ModelLiveness,
  retry?: ModelRetryPolicy<ReturnType<typeof fixture>['principal']>,
  fallbacks: readonly LlmModelRequest['suppliers'][number][] = [],
  share?: number,
) {
  const f = fixture()
  if (share !== undefined) Object.assign(f.options.limits, { unacknowledgedResults: share })
  const assembly = createTestModelDependencies({
    ...f.options,
    evidence: f.options.evidence.map(adapter => (handoff ? { ...adapter, handoff } : adapter)),
    start: '2026-10-19T00:00:00Z',
    maxWaiters: 100,
    maxQueued: 100,
    sends: [],
    sending: {
      credentials: {
        layerOf: () => fail({ kind: 'unavailable' }),
        resolve: () => succeed(new Map([['apiKey', 'synthetic']])),
      },
      sources: [f.admit.request.suppliers[0], ...fallbacks].map(supplier => ({
        profile: f.admit.request.profile,
        supplier: supplier.adoption,
        provider: supplier.provider,
        model: supplier.model,
        official: true,
        current: () => ({ ok: { authorized: true } }),
      })),
    },
  })
  type Channel = {
    ready: ReturnType<typeof deferred<void>>
    reads: number
    starts: number
    /** What each prepared transport was told to leave out. */
    unaccepted: (readonly string[])[]
    returns: number
    closes: number
    suppliers: string[]
    /** Whether each start was asked to go through the batch interface. */
    readonly batches: boolean[]
    /** A stream of its own for each start; without it every start reads the one that is pushed to. */
    streams?: readonly AsyncIterable<TransportFact>[]
    releaseFails: boolean
    /** A start that throws, so the send cannot tell whether the request left; off by default. */
    startThrows: boolean
    /** A refusal every prepare of this call answers; none by default. */
    refusal: Refusal
    beforeRelease(): Promise<void>
    finish(): void
    fail(): void
    push(facts: readonly TransportFact[]): void
    iterable: AsyncIterable<TransportFact>
  }
  let disposing = false
  let wire: MaterializationReceipt['wire']
  const channels = new Map<ModelCallId, Channel>()
  function channel(call: ModelCallId): Channel {
    let value = channels.get(call)
    if (!value) {
      const ready = deferred<void>()
      let waiter = deferred<void>()
      let done = false
      let failure = false
      const queue: TransportFact[] = []
      const made: Channel = {
        ready,
        reads: 0,
        starts: 0,
        unaccepted: [],
        returns: 0,
        closes: 0,
        suppliers: [],
        batches: [],
        releaseFails: false,
        startThrows: false,
        refusal: null,
        beforeRelease: async () => {},
        finish() {
          done = true
          waiter.resolve()
        },
        fail() {
          failure = true
          done = true
          waiter.resolve()
        },
        push(facts) {
          queue.push(...structuredClone(facts))
          waiter.resolve()
        },
        iterable: {
          [Symbol.asyncIterator]() {
            return {
              async next() {
                made.reads++
                while (!done && !queue.length) await waiter.promise
                if (failure) throw new Error('synthetic-transport-failure')
                const fact = queue.shift()
                if (!queue.length) waiter = deferred<void>()
                return fact
                  ? { done: false as const, value: fact }
                  : { done: true as const, value: undefined }
              },
              async return() {
                made.returns++
                done = true
                waiter.resolve()
                return { done: true as const, value: undefined }
              },
            }
          },
        },
      }
      if (disposing) {
        made.ready.resolve()
        made.push([{ kind: 'ended', termination: { kind: 'completed', reason: 'stop' } }])
      }
      value = made
      channels.set(call, value)
    }
    return value
  }
  const preserveInputs: Parameters<typeof assembly.dependencies.commands.preserve>[0][] = []
  const openInputs: Parameters<typeof assembly.dependencies.commands.openReceiveWindow>[0][] = []
  const base = assembly.dependencies.commands
  const commands = wrap?.(base) ?? base
  const recorded = {
    ...commands,
    async preserve(input: Parameters<typeof commands.preserve>[0]) {
      preserveInputs.push(input)
      return commands.preserve(input)
    },
    async openReceiveWindow(input: Parameters<typeof commands.openReceiveWindow>[0]) {
      openInputs.push(input)
      return commands.openReceiveWindow(input)
    },
    async recordMaterialization(input: Parameters<typeof commands.recordMaterialization>[0]) {
      openInputs.push(input)
      return commands.recordMaterialization(input)
    },
  }
  /** Answers the driver gets for its looks at a job, in order; an exhausted script keeps saying running. */
  const jobAnswers: JobAnswer[] = []
  const jobAsks: { readonly call: ModelCallId; readonly dispatch: string }[] = []
  const cancels: string[] = []
  let cancelAnswer: JobCancelAnswer = 'requested'
  const resources: SendResources<typeof f.principal> = {
    async follow({ job }, _signal) {
      jobAsks.push({ call: f.admit.call, dispatch: job.id })
      return jobAnswers.shift() ?? { kind: 'running' }
    },
    async cancelJob({ job }) {
      cancels.push(job.id)
      return cancelAnswer
    },
    async acquire(demand) {
      const stream = channel(demand.call)
      await stream.ready.promise
      const script = createScriptedTransport({
        receipt: {
          supplier: demand.supplier.adoption,
          representation: requestRepresentation(demand.request),
          payloadDigest: 'a'.repeat(64),
          ...(wire === undefined ? {} : { wire }),
        },
        facts: [],
        ending: { kind: 'terminated', termination: { kind: 'completed', reason: 'stop' } },
        rejection: stream.refusal && { at: 'prepare', failure: stream.refusal },
      })
      return {
        ok: {
          transport: {
            ...script.transport,
            prepare(request, supplier, dispatch) {
              stream.unaccepted.push([...dispatch.unaccepted])
              stream.batches.push(dispatch.batch === true)
              return script.transport.prepare(request, supplier, dispatch)
            },
          },
          openWithCredential() {
            throw new Error('this fixture has no live binding')
          },
          startWithCredential() {
            stream.starts++
            stream.suppliers.push(demand.supplier.adoption.name)
            if (stream.startThrows) throw new Error('synthetic-start-unknown')
            return stream.streams?.[stream.starts - 1] ?? stream.iterable
          },
          async release() {
            await stream.beforeRelease()
            stream.closes++
            if (stream.releaseFails) throw new Error('synthetic-release-failure')
          },
        },
      }
    },
  }
  const send = assembly.controls.send.createSender({ resources, commands: recorded })
  const publications = new Map<ModelCallId, Publication>()
  const published = new Map<ModelCallId, ReturnType<typeof deferred<void>>>()
  const drives: Promise<unknown>[] = []
  const scheduled: Parameters<typeof assembly.dependencies.instances.schedule>[0][] = []
  const results = new Map<ModelCallId, unknown>()
  const unscheduled: ModelCallId[] = []
  const instances = {
    ...assembly.dependencies.instances,
    unschedule(input: Readonly<{ call: ModelCallId }>) {
      unscheduled.push(input.call)
    },
    async publish(...args: Parameters<typeof assembly.dependencies.instances.publish>) {
      const result = await assembly.dependencies.instances.publish(...args)
      if ('ok' in result) {
        publications.set(args[0].call, result.ok)
        published.get(args[0].call)?.resolve()
      }
      return result
    },
    async schedule(input: Parameters<typeof assembly.dependencies.instances.schedule>[0]) {
      scheduled.push(input)
      const result = await assembly.dependencies.instances.schedule(input)
      if ('failure' in result || published.has(input.call)) return result
      const ready = deferred<void>()
      published.set(input.call, ready)
      const running = provider.driver
        .drive(
          {
            ...input,
            principal: f.principal,
            operation: op(`claim-${input.call}`),
            instance: instance(input.call),
            continuity: proof(input.call),
          },
          new AbortController().signal,
        )
        .then(value => {
          results.set(input.call, value)
          ready.resolve()
          return value
        })
      drives.push(running)
      await ready.promise
      return result
    },
  }
  const dependencies = {
    ...assembly.dependencies,
    commands: recorded,
    send,
    instances,
    ...(retry === undefined ? {} : { retry }),
  }
  const provider = createModelRuntime(
    liveness === undefined ? dependencies : { ...dependencies, liveness },
    { ...configuration, ...config },
  )
  /** Drives the call from a new process: a new runtime and a new sender over the same store. */
  function restart(call: ModelCallId, next: ModelInstanceId) {
    const sender = assembly.controls.send.createSender({ resources, commands: recorded })
    const successor = createModelRuntime(
      { ...dependencies, send: sender },
      { ...configuration, ...config },
    )
    return successor.driver.drive(
      {
        principal: f.principal,
        tenant: f.tenant,
        call,
        operation: op(`restart-${next}`),
        instance: next,
        continuity: proof(call),
      },
      new AbortController().signal,
    )
  }
  return {
    ...f,
    ...assembly,
    provider,
    dependencies,
    channel,
    jobAnswers,
    jobAsks,
    cancels,
    /** What the send boundary answers when the driver asks an upstream to stop. */
    setCancelAnswer(answer: JobCancelAnswer) {
      cancelAnswer = answer
    },
    /** What the fixture's transport reports it wrote upstream; absent by default. */
    setWire(value: MaterializationReceipt['wire']) {
      wire = value
    },
    preserveInputs,
    openInputs,
    publications,
    results,
    scheduled,
    unscheduled,
    drive(call: ModelCallId = f.admit.call, signal: AbortSignal = new AbortController().signal) {
      return provider.driver.drive(
        {
          principal: f.principal,
          tenant: f.tenant,
          call,
          operation: op(`claim-${call}`),
          instance: instance(call),
          continuity: proof(call),
        },
        signal,
      )
    },
    async start(call: ModelCallId) {
      channel(call).ready.resolve()
      await eventually(() => channel(call).starts === 1)
    },
    async show(call: ModelCallId, facts: readonly TransportFact[]) {
      const before = preserveInputs.length
      channel(call).push(facts)
      await eventually(() => preserveInputs.length >= before + facts.length || results.has(call))
      for (let i = 0; i < 100; i++) await Promise.resolve()
    },
    /** Hands the call to a new process and returns once that process published its instance. */
    async replace(call: ModelCallId, next: ModelInstanceId) {
      drives.push(restart(call, next))
      await eventually(() => publications.get(call)?.execution.instance === next)
      return { ok: undefined }
    },
    restart,
    async dispose() {
      disposing = true
      for (const stream of channels.values()) {
        stream.ready.resolve()
        stream.push([{ kind: 'ended', termination: { kind: 'completed', reason: 'stop' } }])
      }
      await Promise.all(drives)
    },
  }
}
