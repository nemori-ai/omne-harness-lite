import { judgeAdmit } from '@omne-harness/model-contract/provider'
import { resolveModelInvocationRef } from '@omne-harness/model-contract'
import { referenceFailure } from './reference.ts'
import { contactOf, type ModelLiveness } from './contact.ts'
import { createModelDriver } from './driver.ts'
import { createSendInterruption } from './send/interruption.ts'
import { liveStarter, validLive, type LiveHosting } from './live/hosting.ts'
import { LiveBodies, createLiveCalls } from './live/registry.ts'
import { newOperation } from './receive.ts'
import type {
  ControlState,
  ModelCallId,
  ModelLiveCalls,
  ModelRuntime,
  Mutation,
  Reply,
} from '@omne-harness/model-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type {
  ModelCommands,
  ModelSendBoundary,
  ModelRetryPolicy,
  ModelInstanceHost,
  ModelClock,
  ModelProvider,
  ModelDriver,
} from '@omne-harness/model-contract/provider'
import type { KeepAlivePolicy } from './cache/keep-alive.ts'

export type ModelConfiguration = Readonly<{
  outputBatchBytes: number
  outputBatchDelayMs: number
  observerBufferBytes: number
  observerCheckIntervalMs: number
  /** How long a submitted job is left alone before the next look at it; absent: one second. */
  jobFollowIntervalMs?: number
  /** The same for a batch, which takes minutes; absent: fifteen seconds. */
  batchFollowIntervalMs?: number
  /** How a chain is kept warm; absent: this assembly keeps none. */
  keepAlive?: KeepAlivePolicy
  readIdleMs: number
  resultPageTargetBytes: number
}>
export type ModelDependencies<P> = Readonly<{
  commands: ModelCommands<P>
  send: ModelSendBoundary<P>
  retry: ModelRetryPolicy<P>
  instances: ModelInstanceHost<P>
  clock: ModelClock
  liveness?: ModelLiveness
  live: LiveHosting
}>
export type ModelRuntimeProvider<P> = ModelProvider<P> &
  Readonly<{
    driver: ModelDriver<P>
    released(target: Readonly<{ tenant: TenantId; call: ModelCallId }>): void
    /** The three entries of the live calls this process runs. */
    live: ModelLiveCalls<P>
    /** Whether this process still holds the body of the call: its result is pushed only once it is gone. */
    holdsLiveBody(target: Readonly<{ tenant: TenantId; call: ModelCallId }>): boolean
  }>
const METHODS = {
  commands: [
    'admit',
    'recall',
    'scanPending',
    'loadRecovery',
    'loadControl',
    'loadOrigin',
    'loadRequest',
    'claim',
    'prepareDispatch',
    'recordMaterialization',
    'recordSend',
    'openReceiveWindow',
    'preserve',
    'recordLateFact',
    'prepareRetry',
    'decideRetry',
    'settle',
    'control',
    'recordPropagation',
    'acquireRead',
    'nextRead',
    'endRead',
    'handoff',
    'abandon',
    'confirmAccount',
    'advanceCleanup',
    'keepWarm',
    'releaseWarmth',
    'endKeepAlive',
    'query',
    'dispatches',
  ],
  send: ['send'],
  retry: ['decide', 'inspect'],
  instances: ['schedule', 'publish', 'withdraw'],
  clock: ['now', 'waitUntil'],
} as const
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
function validate(dependencies: unknown, configuration: unknown): void {
  if (!record(dependencies)) throw new TypeError('Model dependencies must be an object')
  for (const [name, methods] of Object.entries(METHODS)) {
    const port = dependencies[name]
    if (!record(port) || methods.some(method => typeof port[method] !== 'function'))
      throw new TypeError(`invalid Model dependency ${name}`)
    if (
      name === 'instances' &&
      (!record(port.directory) || typeof port.directory.connect !== 'function')
    )
      throw new TypeError('invalid Model instance directory')
  }
  if (!validLive(dependencies.live)) throw new TypeError('invalid Model dependency live')
  validateConfiguration(configuration)
}
function validateConfiguration(configuration: unknown): void {
  if (!record(configuration)) throw new TypeError('Model configuration must be an object')
  const fields = {
    outputBatchBytes: 1,
    observerBufferBytes: 1,
    observerCheckIntervalMs: 1,
    resultPageTargetBytes: 1,
    readIdleMs: 1,
    outputBatchDelayMs: 0,
  }
  for (const [field, lower] of Object.entries(fields)) {
    const value = configuration[field]
    if (typeof value !== 'number')
      throw new TypeError(`missing or invalid Model configuration ${field}`)
    if (
      !Number.isFinite(value) ||
      !(field === 'observerCheckIntervalMs'
        ? Number.isSafeInteger(value)
        : Number.isInteger(value)) ||
      value < lower
    )
      throw new RangeError(`Model configuration ${field} is out of range`)
  }
}
const reserved = (operation: string) =>
  operation.startsWith('mop_--')
    ? Promise.resolve({
        failure: { kind: 'invalid', field: 'operation', reason: 'reserved' },
      } as const)
    : null
/** Asks the host to drive the call. A bound host takes every wake; a closed one leaves the call to the start scan of the next. */
async function wake<P>(instances: ModelInstanceHost<P>, target: Mutation<P>): Promise<void> {
  try {
    await instances.schedule({ tenant: target.tenant, call: target.call })
  } catch {}
}
function unavailable(operation: string, stage: string): Reply<never> {
  return Promise.resolve({
    failure: {
      kind: 'unavailable',
      dependency: 'model-runtime',
      diagnostic: `managed-runtime-not-implemented operation=${operation} stage=${stage}`,
    },
  })
}
/** A wish let go takes its wake with it: a call nobody wants warm is not woken to be looked at. */
const warmthOver = <P>(
  commands: ModelCommands<P>,
  instances: Pick<ModelInstanceHost<P>, 'unschedule'>,
): NonNullable<ModelRuntime<P>['warmth']> => ({
  keep: input => commands.keepWarm({ ...input, operation: newOperation() }),
  release: async input => {
    const released = await commands.releaseWarmth({ ...input, operation: newOperation() })
    if ('ok' in released) instances.unschedule?.({ tenant: input.tenant, call: input.call })
    return released
  },
})

export function createModelRuntime<P>(
  dependencies: ModelDependencies<P>,
  configuration: ModelConfiguration,
): ModelRuntimeProvider<P> {
  validate(dependencies, configuration)
  const { commands, instances } = dependencies
  const interruption = createSendInterruption(dependencies.send)
  const bodies = new LiveBodies()
  const live = liveStarter<P>(dependencies.live, dependencies.clock, bodies, async demand => {
    await cancel({ ...demand, operation: newOperation() })
  })
  const activity = createModelDriver(
    commands,
    instances,
    dependencies.clock,
    {
      ...configuration,
      jobFollowIntervalMs: configuration.jobFollowIntervalMs ?? 1000,
      batchFollowIntervalMs: configuration.batchFollowIntervalMs ?? 15_000,
    },
    interruption.send,
    dependencies.retry,
    live,
  )
  let quiesced = false
  const admitting = new Set<Promise<unknown>>()
  async function admitNew(input: Parameters<typeof commands.admit>[0]) {
    const result = await commands.admit(input)
    if ('ok' in result) {
      if (!result.ok.recovered) activity.admitted(input)
      await wake(instances, input)
    }
    return result
  }
  async function admitQuiesced(input: Parameters<typeof commands.admit>[0]) {
    const { principal, tenant, call, operation } = input
    const found = await commands.recall({ principal, tenant, call, admission: operation })
    if ('failure' in found) return found
    if (found.ok.kind !== 'found')
      return {
        failure: { kind: 'unavailable', dependency: 'model-runtime', diagnostic: 'quiesced' },
      } as const
    return admitNew(input)
  }
  async function cancel(input: Mutation<P>): Reply<ControlState> {
    const result = await commands.control({ ...input, intent: 'cancel' })
    if ('ok' in result) {
      interruption.interrupt(input)
      bodies.cancelled(input, result.ok)
      activity.requestRefresh(input)
      await wake(instances, input)
    }
    return result
  }
  return {
    runtime: {
      calls: {
        admit: async raw => {
          const checked = judgeAdmit(raw)
          if ('failure' in checked)
            return checked.failure.field === '/tenant' && checked.failure.reason === 'identity'
              ? { failure: { kind: 'denied', action: 'tenant' } }
              : { failure: { kind: 'invalid', ...checked.failure } }
          const input = checked.ok
          if (quiesced) return admitQuiesced(input)
          const pending = admitNew(input)
          admitting.add(pending)
          try {
            return await pending
          } finally {
            admitting.delete(pending)
          }
        },
        inspect: async ({ principal, tenant, reference }) => {
          const resolved = resolveModelInvocationRef(reference, tenant)
          if ('failure' in resolved) return referenceFailure(resolved.failure)
          return commands.recall({ principal, ...resolved.ok })
        },
        contact: input => contactOf(commands, dependencies.liveness, input),
        dispatches: ({ principal, tenant, call }) =>
          commands.dispatches({ principal, tenant, call }),
        cancel,
      },
      consumption: {
        beginRead: async ({ principal, tenant, reference, operation, result }) => {
          const resolved = resolveModelInvocationRef(reference, tenant)
          if ('failure' in resolved) return referenceFailure(resolved.failure)
          return (
            reserved(operation) ??
            commands.acquireRead({
              principal,
              tenant: resolved.ok.tenant,
              call: resolved.ok.call,
              operation,
              result,
            })
          )
        },
        readNext: async ({ principal, tenant, call, read, after }) =>
          commands.nextRead({ principal, tenant, call, read, after }),
        closeRead: async ({ principal, tenant, call, read }) =>
          commands.endRead({ principal, tenant, call, read }),
        acknowledge: async ({ principal, tenant, call, operation, result, evidence }) => {
          const refused = reserved(operation)
          if (refused) return refused
          if (evidence.kind === 'retained') return unavailable('consumption.acknowledge', '6.1')
          const { owner, record, revision, digest } = evidence.completion
          const input = {
            principal,
            tenant,
            call,
            operation,
            result,
            evidence: {
              kind: 'processed',
              completion: { owner, record, revision, digest },
            } as const,
          }
          const outcome = await commands.handoff(input)
          if ('ok' in outcome) {
            try {
              activity.requestRefresh(input)
            } catch {}
          }
          return outcome
        },
      },
      warmth: warmthOver(commands, instances),
      instances: {
        connect: async ({ principal, tenant, reference }) => {
          const resolved = resolveModelInvocationRef(reference, tenant)
          if ('failure' in resolved) return referenceFailure(resolved.failure)
          return instances.directory.connect({
            principal,
            tenant: resolved.ok.tenant,
            call: resolved.ok.call,
          })
        },
      },
    },
    quiesce: async () => {
      quiesced = true
      await Promise.allSettled(admitting)
      const { pending, running } = activity.counts()
      return { ok: { pending: String(pending), running: String(running) } }
    },
    driver: activity.driver,
    released: activity.released,
    live: createLiveCalls(commands, bodies),
    holdsLiveBody: target => bodies.holds(target),
  }
}
