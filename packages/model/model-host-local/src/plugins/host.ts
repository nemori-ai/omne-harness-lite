import { randomUUID } from 'node:crypto'
import { Service, symbols, type Context } from '@deepseek-ai/cordis'
import { serveModelLiveCalls } from './live-calls.ts'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { LiveEventPort, ModelLiveness, ModelRuntimeProvider } from '@omne-harness/model'
import {
  drivable,
  thrownWords,
  type ModelInitialExecution,
  type ModelObservationHost,
  type ModelObservationSource,
} from '@omne-harness/model/commands'
import { failureWords } from '@omne-harness/operation-result'
import type {
  CallAccess,
  DurableEvidence,
  ModelCallId,
  ModelFailure,
  ModelHandle,
  ModelRuntime,
  Reply,
} from '@omne-harness/model-contract'
import type {
  ModelBindingFailure,
  ModelClock,
  ModelCommands,
  ModelDriver,
  ModelDriverBinding,
  ModelDriverHost,
  ModelHostAuthority,
  ModelInstanceHost,
  Publication,
} from '@omne-harness/model-contract/provider'
import {
  ModelInstanceHostService,
  modelClockKey,
  modelCommandsKey,
  modelHostAuthorityKey,
} from '@omne-harness/model-cordis-contract/cordis'
import { modelHostConfigSchema, type ModelHostSettings } from './config.ts'
import { whenEmpty } from './idle.ts'
import { delayAfter } from './push-values.ts'
import { createRuntimeStage, reportRuntimeEvent, type ResultPushOptions } from './runtime.ts'
import { createModelStreamLocalPlugin, type ModelStreamsBetween } from './stream-observation.ts'

const DEPENDENCY = 'model-instance-host'
const GENERATION = /^(0|[1-9][0-9]*)$/u

function unavailable(diagnostic: string): { failure: ModelFailure } {
  return { failure: { kind: 'unavailable', dependency: DEPENDENCY, diagnostic } }
}

type Wake = Readonly<{ tenant: TenantId; call: ModelCallId }>

export type HostEvent =
  | Readonly<{ kind: 'blocked' | 'drive-failed'; call: ModelCallId; failure: ModelFailure }>
  | Readonly<{ kind: 'drive-threw'; call: ModelCallId; thrown: unknown }>
  | Readonly<{ kind: 'handed-over'; undispatched: number }>

type HostInput = Readonly<{
  settings: Pick<ModelHostSettings, 'concurrencyLimit' | 'delaysMs'>
  authority: ModelHostAuthority<unknown>
  clock: ModelClock
  qualifyObservation: ModelHostPluginOptions['qualifyObservation']
  observation?: ModelObservationHost<unknown>
  report(event: HostEvent): void
}>

type Phase = 'unbound' | 'bound' | 'closing' | 'closed'

function keyOf(tenant: TenantId, call: ModelCallId): string | undefined {
  const text = tenantCodec.encode(tenant)
  return text.ok ? JSON.stringify([text.value, call]) : undefined
}

type LocalDriverHost = ModelDriverHost<unknown> &
  Readonly<{
    retireRoute(target: Wake): void
    idle(signal: AbortSignal): Promise<number>
    holds(target: Wake): 'drive' | 'timed' | null
  }>

type Turn = 'again' | 'ended'

async function driveOnce(
  { authority, report }: Pick<HostInput, 'authority' | 'report'>,
  signal: AbortSignal,
  driver: ModelDriver<unknown>,
  target: Wake,
): Promise<Turn> {
  const { call } = target
  try {
    const resolved = await authority.resolve(target)
    if ('failure' in resolved) {
      report({ kind: 'blocked', call, failure: resolved.failure })
      if (drivable(resolved.failure)) return 'again'
      await letGo(driver, target)
      return 'ended'
    }
    if (signal.aborted) return 'ended'
    const outcome = await driver.drive(resolved.ok, signal)
    if ('ok' in outcome) return 'ended'
    report({ kind: 'drive-failed', call, failure: outcome.failure })
    return drivable(outcome.failure) ? 'again' : 'ended'
  } catch (thrown) {
    report({ kind: 'drive-threw', call, thrown })
    return 'again'
  }
}

async function letGo(driver: ModelDriver<unknown>, target: Wake): Promise<void> {
  try {
    await driver.letGo?.(target)
  } catch {}
}

type WakeQueue = Readonly<{ wakes: Map<string, Wake>; stop: AbortSignal }>

function createLaterWakes(
  { clock, settings }: Pick<HostInput, 'clock' | 'settings'>,
  { wakes, stop }: WakeQueue,
  pump: () => void,
) {
  const owed = new Map<string, symbol>()
  const asked = new Map<string, AbortController>()
  const runs = new Map<string, number>()
  async function wake(key: string, target: Wake, at: string, taken?: AbortSignal) {
    if (owed.has(key)) return
    const token = Symbol('wake')
    owed.set(key, token)
    const ends = taken === undefined ? stop : AbortSignal.any([stop, taken])
    try {
      if ((await clock.waitUntil(at, ends)) !== 'elapsed') return
      wakes.set(key, target)
    } catch {
    } finally {
      if (owed.get(key) === token) owed.delete(key)
    }
    pump()
  }
  return {
    again(key: string, target: Wake): void {
      const before = runs.get(key) ?? 0
      runs.set(key, before + 1)
      const pause = delayAfter(settings.delaysMs, before)
      void wake(key, target, new Date(Date.parse(clock.now()) + pause).toISOString())
    },
    ended(key: string): void {
      runs.delete(key)
    },
    holds(key: string | undefined): 'drive' | 'timed' | null {
      if (key === undefined || !owed.has(key)) return null
      return asked.has(key) ? 'timed' : 'drive'
    },
    ask(key: string, target: Wake, at: string): void {
      const previous = asked.get(key)
      if (previous !== undefined) {
        previous.abort()
        owed.delete(key)
      }
      if (owed.has(key)) return
      const taken = new AbortController()
      asked.set(key, taken)
      void wake(key, target, at, taken.signal).finally(() => {
        if (asked.get(key) === taken) asked.delete(key)
      })
    },
    forget(key: string | undefined): void {
      if (key === undefined) return
      asked.get(key)?.abort()
      asked.delete(key)
      owed.delete(key)
    },
  }
}

function createLocalDriverHost(input: HostInput): LocalDriverHost {
  const { settings, clock, report } = input
  const wakes = new Map<string, Wake>()
  const running = new Map<string, Promise<void>>()
  const routes = new Map<string, { publication: Publication; handle: ModelHandle<unknown> }>()
  const stopDrives = new AbortController()
  let phase: Phase = 'unbound'
  let bound: { driver: ModelDriver<unknown>; binding: ModelDriverBinding } | undefined
  let closing: Reply<void> | undefined
  const drive = (driver: ModelDriver<unknown>, target: Wake) =>
    driveOnce(input, stopDrives.signal, driver, target)

  const later = createLaterWakes(input, { wakes, stop: stopDrives.signal }, () => pump())

  function start(driver: ModelDriver<unknown>, key: string, target: Wake): void {
    const task = drive(driver, target).then(turn => {
      running.delete(key)
      if (turn === 'again') later.again(key, target)
      else later.ended(key)
      pump()
    })
    running.set(key, task)
  }

  // A running key keeps its bit: the drive that runs now may already have read its state,
  // so the bit makes sure the call is looked at again after it returns.
  function pump(): void {
    if (phase !== 'bound' || bound === undefined) return
    for (const [key, target] of wakes) {
      if (running.size >= settings.concurrencyLimit) return
      if (running.has(key)) continue
      wakes.delete(key)
      start(bound.driver, key, target)
    }
  }

  async function closeNow(): Reply<void> {
    phase = 'closing'
    input.observation?.close()
    const undispatched = wakes.size
    wakes.clear()
    report({ kind: 'handed-over', undispatched })
    stopDrives.abort()
    await Promise.allSettled(running.values())
    routes.clear()
    phase = 'closed'
    return { ok: undefined }
  }

  const binding: ModelDriverBinding = {
    close: () => (closing ??= closeNow()),
  }

  function usable(): { failure: ModelFailure } | undefined {
    if (phase === 'bound') return undefined
    return unavailable(phase === 'unbound' ? 'not-bound' : 'host-closed')
  }

  return {
    idle: signal => whenEmpty(running, signal),
    holds(target) {
      const key = keyOf(target.tenant, target.call)
      return key !== undefined && (running.has(key) || wakes.has(key)) ? 'drive' : later.holds(key)
    },
    retireRoute(target) {
      const key = keyOf(target.tenant, target.call)
      const held = key === undefined ? undefined : routes.get(key)
      if (key === undefined || held === undefined) return
      input.observation?.retire(held.publication)
      routes.delete(key)
    },
    async bind(driver) {
      if (phase === 'closing' || phase === 'closed')
        return {
          failure: { kind: 'unavailable', dependency: DEPENDENCY, diagnostic: 'host-closed' },
        }
      if (typeof driver?.drive !== 'function')
        return { failure: { kind: 'invalid', field: 'driver', reason: 'drive-missing' } }
      if (bound !== undefined) {
        return bound.driver === driver
          ? { ok: bound.binding }
          : ({ failure: { kind: 'conflict' } } satisfies { failure: ModelBindingFailure })
      }
      bound = { driver, binding }
      phase = 'bound'
      return { ok: binding }
    },

    async schedule({ tenant, call, notBefore }) {
      const refused = usable()
      if (refused) return refused
      const key = keyOf(tenant, call)
      if (key === undefined)
        return { failure: { kind: 'invalid', field: 'tenant', reason: 'invalid-identity' } }
      if (notBefore !== undefined && Date.parse(notBefore) > Date.parse(clock.now())) {
        later.ask(key, { tenant, call }, notBefore)
        return { ok: { queued: true } }
      }
      wakes.set(key, { tenant, call })
      pump()
      return { ok: { queued: true } }
    },

    unschedule: ({ tenant, call }) => later.forget(keyOf(tenant, call)),
    async publish(execution, handle) {
      const refused = usable()
      if (refused) return refused
      const key = keyOf(execution.tenant, execution.call)
      if (key === undefined)
        return { failure: { kind: 'invalid', field: 'execution', reason: 'invalid-identity' } }
      if (!GENERATION.test(execution.generation))
        return { failure: { kind: 'invalid', field: 'execution', reason: 'generation' } }
      if (handle.instance !== execution.instance)
        return { failure: { kind: 'invalid', field: 'handle', reason: 'instance' } }
      const held = routes.get(key)
      if (held !== undefined) {
        const same =
          held.handle === handle &&
          held.publication.execution.instance === execution.instance &&
          held.publication.execution.generation === execution.generation
        if (same) return { ok: held.publication }
        if (BigInt(execution.generation) <= BigInt(held.publication.execution.generation))
          return { failure: { kind: 'stale-instance', instance: execution.instance } }
      }
      const publication: Publication = Object.freeze({
        execution: Object.freeze({ ...execution }),
        registration: randomUUID(),
      })
      input.observation?.attach(publication)
      routes.set(key, { publication, handle })
      return { ok: publication }
    },

    async withdraw(publication) {
      if (phase === 'unbound') return unavailable('not-bound')
      const { execution, registration } = publication
      const key = keyOf(execution.tenant, execution.call)
      if (key === undefined)
        return { failure: { kind: 'invalid', field: 'execution', reason: 'invalid-identity' } }
      const held = routes.get(key)
      const removed =
        held !== undefined &&
        held.publication.registration === registration &&
        held.publication.execution.instance === execution.instance &&
        held.publication.execution.generation === execution.generation
      if (removed) {
        input.observation?.retire(held.publication)
        routes.delete(key)
      }
      return { ok: { removed } }
    },

    directory: {
      async connect(access: CallAccess<unknown>) {
        const refused = usable()
        if (refused) return refused
        const key = keyOf(access.tenant, access.call)
        if (key === undefined)
          return { failure: { kind: 'invalid', field: 'tenant', reason: 'invalid-identity' } }
        const qualified = await input.qualifyObservation(access)
        if ('failure' in qualified) return qualified
        const stillRefused = usable()
        if (stillRefused) return stillRefused
        const route = routes.get(key)
        return {
          ok: route ? { kind: 'live', handle: route.handle } : { kind: 'no-live-route' },
        }
      },
    },
  }
}

class HostContribution extends ModelInstanceHostService<unknown> {
  readonly schedule: ModelInstanceHost<unknown>['schedule']
  declare readonly unschedule: NonNullable<ModelInstanceHost<unknown>['unschedule']>
  readonly publish: ModelInstanceHost<unknown>['publish']
  readonly withdraw: ModelInstanceHost<unknown>['withdraw']
  readonly directory: ModelInstanceHost<unknown>['directory']

  constructor(ctx: Context, host: ModelInstanceHost<unknown>) {
    super(ctx)
    this.schedule = input => host.schedule(input)
    this.unschedule = input => host.unschedule?.(input)
    this.publish = (execution, handle) => host.publish(execution, handle)
    this.withdraw = publication => host.withdraw(publication)
    this.directory = { connect: access => host.directory.connect(access) }
  }
}

export type ModelHostPluginOptions = Readonly<{
  executionChannel?(): ReturnType<ModelInitialExecution<unknown>['openHost']>
  releaseExecution?(): Promise<void>
  observation?: Readonly<{
    commands: ModelCommands<unknown>
    source: ModelObservationSource<unknown>
  }>
  provider(
    input: Readonly<{
      host: ModelInstanceHost<unknown>
      commands: ModelCommands<unknown>
      clock: ModelClock
      liveness: ModelLiveness
      liveEvents: LiveEventPort
    }>,
  ): Pick<ModelRuntimeProvider<unknown>, 'driver' | 'quiesce'> &
    Partial<Pick<ModelRuntimeProvider<unknown>, 'released' | 'holdsLiveBody' | 'live'>> &
    Readonly<{ runtime?: ModelRuntime<unknown> }>
  results?: ResultPushOptions
  qualifyObservation(access: CallAccess<unknown>): Reply<void>
  lostContact?(call: string): DurableEvidence | null
  streams?: ModelStreamsBetween
}>

export type ModelRuntimeLocalPluginInstance = Readonly<{
  [Service.init]: () => Promise<void>
  drain(signal: AbortSignal): Promise<ModelHostDrain>
}>

export type ModelHostDrain = Readonly<{ quiesced: boolean; inFlight: number }>

export type ModelRuntimeLocalPluginClass = {
  new (ctx: Context, settings: ModelHostSettings): ModelRuntimeLocalPluginInstance
  readonly inject: string[]
  readonly Config: typeof modelHostConfigSchema
}

type ExecutionChannel = Exclude<
  ReturnType<ModelInitialExecution<unknown>['openHost']>,
  { failure: unknown }
>['ok']

function assertStartOptions(ctx: Context, options: ModelHostPluginOptions): void {
  if (
    options.observation !== undefined &&
    options.observation.commands !== Reflect.get(ctx.modelCommands, symbols.original)
  )
    throw new TypeError('model host: observation commands do not match the injected service')
  if (options.executionChannel !== undefined && options.releaseExecution === undefined)
    throw new TypeError('model host: execution channel requires an entry release owner')
}

function captureExecutionChannel(options: ModelHostPluginOptions): ExecutionChannel | undefined {
  const captured = options.executionChannel?.()
  if (captured !== undefined && 'failure' in captured)
    throw new Error(`model host: execution channel unavailable (${captured.failure.kind})`)
  return captured?.ok
}

function createExecutionRelease(
  ctx: Context,
  options: ModelHostPluginOptions,
  channel: ExecutionChannel | undefined,
): () => Promise<void> {
  let releasing: Promise<void> | undefined
  return () => (releasing ??= releaseChannel())
  async function releaseChannel(): Promise<void> {
    if (channel === undefined) return
    try {
      await options.releaseExecution?.()
    } catch {
      ctx.logger.warn('model host: execution release failed')
    } finally {
      channel.close()
    }
  }
}

function openObservationHost(
  options: ModelHostPluginOptions,
): ModelObservationHost<unknown> | undefined {
  const lease = options.observation?.source.openHost()
  if (lease !== undefined && 'failure' in lease)
    throw new Error(`model host: observation lease unavailable (${lease.failure.kind})`)
  return lease?.ok
}

type BoundHostParts = Readonly<{
  host: ModelDriverHost<unknown>
  stage: ReturnType<typeof createRuntimeStage>
  provider: ReturnType<ModelHostPluginOptions['provider']>
  binding: ModelDriverBinding
  observation: ModelObservationHost<unknown> | undefined
  releaseExecution: () => Promise<void>
  streams: ModelStreamsBetween | undefined
}>

async function publishBoundHost(ctx: Context, parts: BoundHostParts): Promise<void> {
  const { host, stage, provider, binding, observation, releaseExecution, streams } = parts
  try {
    const contribution = ctx.plugin({
      name: 'model-runtime-local-contribution',
      apply: (child: Context) => {
        new HostContribution(child, host)
        stage.contribute(child, provider.runtime)
        if (provider.live !== undefined) serveModelLiveCalls(child, provider.live)
        if (observation !== undefined)
          createModelStreamLocalPlugin({
            source: observation,
            ...(streams === undefined ? {} : { streams }),
          })(child)
      },
    })
    // The entry owns the send child on another fiber: await its release after drives and push
    // return, while the commands parent is still alive.
    ctx.effect(() => [
      contribution.dispose,
      async () => {
        try {
          await orderedShutdown(ctx, provider, binding, observation)()
          await stage.stop()
        } catch {
          ctx.logger.warn('model host: shutdown did not complete cleanly')
        } finally {
          await releaseExecution()
        }
      },
    ])
    await contribution
  } catch (error) {
    await binding.close()
    await stage.stop()
    throw error
  }
}

export function createModelRuntimeLocalPlugin(
  options: ModelHostPluginOptions,
): ModelRuntimeLocalPluginClass {
  async function start(
    ctx: Context,
    settings: ModelHostSettings,
    bound: (drain: ModelRuntimeLocalPluginInstance['drain']) => void,
  ): Promise<void> {
    assertStartOptions(ctx, options)
    const channel = captureExecutionChannel(options)
    const releaseExecution = createExecutionRelease(ctx, options, channel)
    let observation: ModelObservationHost<unknown> | undefined
    try {
      observation = openObservationHost(options)
      const host = createLocalDriverHost({
        settings,
        authority: ctx.modelHostAuthority,
        clock: ctx.modelClock,
        qualifyObservation: access => options.qualifyObservation(access),
        report: event => reportOf(ctx, event),
        ...(observation !== undefined && { observation }),
      })
      const stage = createRuntimeStage(
        {
          commands: channel?.commands ?? ctx.modelCommands,
          authority: ctx.modelHostAuthority,
          scanBatchSize: settings.scanBatchSize,
          clock: ctx.modelClock,
          report: event => reportRuntimeEvent(ctx, event),
          released: target => {
            host.retireRoute(target)
            provider.released?.(target)
          },
          schedule: target => void host.schedule(target),
          holdsLiveBody: target => provider.holdsLiveBody?.(target) ?? false,
        },
        options.results,
      )
      const provider = options.provider({
        host,
        commands: stage.commands,
        clock: ctx.modelClock,
        liveness: {
          holds(target) {
            const held = host.holds(target)
            return [
              ...(held === null ? [] : [held]),
              ...(stage.delivering(target) ? (['push'] as const) : []),
            ]
          },
          lostContact: call => (stage.scanned(call) ? (options.lostContact?.(call) ?? null) : null),
        },
        liveEvents: stage.liveEvents,
      })
      // The order is the guarantee: the host binds first, and only after the bind returns is the
      // contribution that publishes it created.
      const binding = await host.bind(provider.driver)
      if ('failure' in binding)
        throw new Error(`the model host could not bind: ${binding.failure.kind}`)
      bound(async signal => {
        const quiesced = await quiesceForDrain(ctx, provider)
        const drives = await host.idle(signal)
        const pushes = await stage.idle(signal)
        return { quiesced, inFlight: drives + pushes }
      })

      await publishBoundHost(ctx, {
        host,
        stage,
        provider,
        binding: binding.ok,
        observation,
        releaseExecution,
        streams: options.streams,
      })
    } catch (error) {
      observation?.close()
      await releaseExecution()
      throw error
    }
  }

  return class ModelRuntimeLocalPlugin {
    static readonly inject = [modelCommandsKey, modelClockKey, modelHostAuthorityKey]
    static readonly Config = modelHostConfigSchema

    declare readonly [Service.init]: () => Promise<void>

    declare readonly drain: ModelRuntimeLocalPluginInstance['drain']

    constructor(ctx: Context, settings: ModelHostSettings) {
      let drain: ModelRuntimeLocalPluginInstance['drain'] | undefined
      Object.defineProperty(this, Service.init, {
        value: () => start(ctx, settings, bound => (drain = bound)),
      })
      Object.defineProperty(this, 'drain', {
        value: (signal: AbortSignal) =>
          drain?.(signal) ?? Promise.resolve({ quiesced: true, inFlight: 0 }),
      })
    }
  }
}

async function quiesceForDrain(
  ctx: Context,
  provider: Pick<ModelRuntimeProvider<unknown>, 'quiesce'>,
): Promise<boolean> {
  try {
    const quiesced = await provider.quiesce()
    if ('ok' in quiesced) return true
    ctx.logger.warn(`model host: quiesce was refused (${quiesced.failure.kind})`)
  } catch {
    ctx.logger.warn('model host: quiesce threw')
  }
  return false
}

function orderedShutdown(
  ctx: Context,
  provider: Pick<ModelRuntimeProvider<unknown>, 'quiesce'>,
  binding: ModelDriverBinding,
  observation: ModelObservationHost<unknown> | undefined,
): () => Promise<void> {
  return async () => {
    observation?.close()
    try {
      const quiesced = await provider.quiesce()
      if ('failure' in quiesced)
        ctx.logger.warn(`model host: quiesce was refused (${quiesced.failure.kind})`)
    } catch {
      ctx.logger.warn('model host: quiesce threw')
    }
    try {
      const closed = await binding.close()
      if ('failure' in closed)
        ctx.logger.warn(`model host: the binding did not close (${closed.failure.kind})`)
    } catch {
      ctx.logger.warn('model host: closing the binding threw')
    }
  }
}

function reportOf(ctx: Context, event: HostEvent): void {
  switch (event.kind) {
    case 'blocked':
      ctx.logger.warn(
        `model host: a call was not driven, no trusted input: ${failureWords(event.failure)} (call ${event.call})`,
      )
      return
    case 'drive-failed':
      ctx.logger.warn(
        `model host: a drive ended with ${failureWords(event.failure)} (call ${event.call})`,
      )
      return
    case 'drive-threw':
      ctx.logger.warn(`model host: a drive threw ${thrownWords(event.thrown)} (call ${event.call})`)
      return
    case 'handed-over':
      if (event.undispatched > 0)
        ctx.logger.info(
          `model host: ${event.undispatched} woken calls were not dispatched and stay with the successor`,
        )
      return
  }
}
