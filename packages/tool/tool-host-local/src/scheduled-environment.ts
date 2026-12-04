import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { fail, succeed } from '@omne-harness/operation-result'
import { canonicalDigest } from '@omne-harness/tool'
import type { Reply, ToolOperationId } from '@omne-harness/tool-contract'
import {
  type PreparationProgress,
  type ToolEnvironment,
} from '@omne-harness/tool-contract/provider'
import {
  capacity,
  createDrrSelector,
  positive,
  type DrrQueue,
  type EnvironmentPreparationInput,
  type ToolEnvironmentSchedulingPolicy,
} from './environment-policy.ts'

import {
  environmentUnavailable as unavailable,
  fixedPreparationInput,
  matchingEnvironment,
  fixedReleaseInput,
  checkedPreparationProgress,
} from './environment-input.ts'

import {
  environmentDiagnostic,
  type ToolEnvironmentDiagnostics,
} from './environment-diagnostics.ts'

export type LocalScheduledEnvironmentInput<P, E> = Readonly<{
  environment: ToolEnvironment<P, E>
  policy: ToolEnvironmentSchedulingPolicy<P>
  diagnostics: ToolEnvironmentDiagnostics
  qualify(input: EnvironmentPreparationInput<P>): Reply<void>
}>

type Entry<E> = {
  readonly digest: string
  readonly preparation: EnvironmentPreparationInput<unknown>['preparation']
  readonly request: EnvironmentPreparationInput<unknown>['request']
  readonly queue: DrrQueue
  occupied: boolean
  sent: boolean
  retired: boolean
  progress: PreparationProgress<E>
  running: Reply<PreparationProgress<E>> | null
  waiting: { readonly key: string; dispatch(): void; cancel(): void } | null
}

const pending = (diagnostic: string) => succeed({ kind: 'pending' as const, diagnostic })

function tenantKey(tenant: TenantId): string {
  return JSON.stringify([tenant.organization.text, tenant.account.text])
}

function operationKey(tenant: TenantId, call: string, operation: string): string {
  return JSON.stringify([tenantKey(tenant), call, operation])
}

type SessionRotation = {
  readonly sessions: Map<string, string[]>
  readonly order: string[]
  cursor: number
}

export function createLocalScheduledEnvironment<P, E>(
  input: LocalScheduledEnvironmentInput<P, E>,
): ToolEnvironment<P, E> {
  const { environment, policy } = input
  positive(policy.quantum, 'quantum')
  capacity(policy.capacity, 'capacity')
  capacity(policy.inFlight, 'inFlight')
  const queues = new Map<string, DrrQueue>()
  const rotations = new WeakMap<DrrQueue, SessionRotation>()
  const entries = new Map<string, Entry<E>>()
  const admissions = new Map<string, Promise<void>>()
  const select = createDrrSelector(policy.quantum)
  let queued = 0
  let occupied = 0
  let scheduled = false

  const sessionKeyOf = (consumer: Readonly<{ owner: string; work: string }>): string =>
    JSON.stringify([consumer.owner, consumer.work])
  // A tenant's queued work is served a session at a time, in turns: one session's backlog does not
  // stand in front of another's. The tenant queue keeps its own list for the selector's counts.
  const popOf = (queue: DrrQueue): string | undefined => {
    const rotation = rotations.get(queue)
    if (rotation === undefined) return queue.pending.shift()
    for (let scanned = 0; scanned < rotation.order.length; scanned += 1) {
      const at = (rotation.cursor + scanned) % rotation.order.length
      const session = rotation.order[at]
      const list = session === undefined ? undefined : rotation.sessions.get(session)
      if (list === undefined || list.length === 0) continue
      const key = list.shift()
      rotation.cursor = at + 1
      const index = key === undefined ? -1 : queue.pending.indexOf(key)
      if (index >= 0) queue.pending.splice(index, 1)
      return key
    }
    return queue.pending.shift()
  }

  const queueSession = (entry: Entry<E>, request: EnvironmentPreparationInput<P>, key: string) => {
    const rotation = rotations.get(entry.queue)
    if (rotation === undefined) return
    const session = sessionKeyOf(request.request.consumer)
    const list = rotation.sessions.get(session)
    if (list === undefined) {
      rotation.sessions.set(session, [key])
      rotation.order.push(session)
      return
    }
    list.push(key)
  }

  const skipSession = (entry: Entry<E>, key: string) => {
    const rotation = rotations.get(entry.queue)
    if (rotation === undefined) return
    const list = rotation.sessions.get(sessionKeyOf(entry.request.consumer))
    if (list === undefined) return
    const index = list.indexOf(key)
    if (index >= 0) list.splice(index, 1)
  }

  const matches = (adoption: ToolEnvironment<P, E>['adoption']) =>
    matchingEnvironment(environment, adoption)

  const pump = () => {
    scheduled = false
    while (occupied < policy.inFlight) {
      const queue = select([...queues.values()])
      const key = queue === undefined ? undefined : popOf(queue)
      if (queue === undefined || key === undefined) return
      const entry = entries.get(key)
      if (entry?.waiting == null) throw new Error('scheduled preparation missing')
      const waiting = entry.waiting
      entry.waiting = null
      queued -= 1
      occupied += 1
      queue.occupied += 1
      entry.occupied = true
      waiting.dispatch()
    }
  }
  const wake = () => {
    if (scheduled) return
    scheduled = true
    queueMicrotask(pump)
  }
  const vacate = (entry: Entry<E>) => {
    if (!entry.occupied) return
    entry.occupied = false
    occupied -= 1
    entry.queue.occupied -= 1
    wake()
  }
  const retire = (entry: Entry<E>) => {
    entry.retired = true
    const waiting = entry.waiting
    if (waiting !== null) {
      const index = entry.queue.pending.indexOf(waiting.key)
      if (index < 0) throw new Error('queued preparation missing')
      entry.queue.pending.splice(index, 1)
      skipSession(entry, waiting.key)
      queued -= 1
      entry.waiting = null
      entry.running = null
      waiting.cancel()
    }
    vacate(entry)
  }
  const observe = (entry: Entry<E>, progress: PreparationProgress<E>) => {
    if (entry.retired) return
    entry.progress = progress
    if (progress.kind === 'rejected') entry.retired = true
    if (progress.kind === 'excluded') vacate(entry)
  }
  const queueFor = (tenant: TenantId): DrrQueue => {
    const key = tenantKey(tenant)
    const existing = queues.get(key)
    if (existing !== undefined) return existing
    const limits = policy.tenant(tenant)
    positive(limits.weight, 'tenant.weight')
    capacity(limits.inFlight, 'tenant.inFlight')
    const queue = {
      credit: 0,
      weight: limits.weight,
      limit: limits.inFlight,
      occupied: 0,
      pending: [],
    }
    queues.set(key, queue)
    rotations.set(queue, { sessions: new Map(), order: [], cursor: 0 })
    return queue
  }

  const check = async (
    raw: EnvironmentPreparationInput<P>,
    onFailure: () => void = () => {},
    operation?: ToolOperationId,
  ): Reply<EnvironmentPreparationInput<P>> => {
    try {
      const fixed = fixedPreparationInput(raw, environment)
      if ('failure' in fixed) {
        onFailure()
        return fixed
      }
      const allowed = await input.qualify(fixed.ok)
      if ('failure' in allowed) {
        onFailure()
        return allowed
      }
      if (matches(fixed.ok.preparation.adoption)) return fixed
      onFailure()
      return unavailable('the original environment adapter is unavailable')
    } catch (cause) {
      onFailure()
      return unavailable(
        await environmentDiagnostic(input.diagnostics, {
          stage: 'qualify',
          tenant: raw.tenant,
          call: raw.call,
          operation: operation ?? raw.preparation.operation,
          cause,
        }),
      )
    }
  }

  const adoptionGuard = (
    request: EnvironmentPreparationInput<P>,
    onFailure: () => void,
  ): Reply<never> | null => {
    try {
      if (matches(request.preparation.adoption)) return null
    } catch (cause) {
      onFailure()
      return environmentDiagnostic(input.diagnostics, {
        stage: 'qualify',
        tenant: request.tenant,
        call: request.call,
        operation: request.preparation.operation,
        cause,
      }).then(unavailable)
    }
    onFailure()
    return Promise.resolve(unavailable('the original environment adapter is unavailable'))
  }

  const attempt = async (
    entry: Entry<E>,
    work: () => Reply<PreparationProgress<E>>,
  ): Reply<PreparationProgress<E>> => {
    const outcome = await work()
    const checked =
      'failure' in outcome ? outcome : checkedPreparationProgress(outcome.ok, entry.preparation)
    if ('ok' in checked) observe(entry, checked.ok)
    return checked
  }
  const sendPreparation = async (
    entry: Entry<E>,
    request: EnvironmentPreparationInput<P>,
  ): Reply<PreparationProgress<E>> => {
    entry.sent = true
    try {
      return await environment.prepare(request)
    } catch (cause) {
      return succeed({
        kind: 'unknown',
        diagnostic: await environmentDiagnostic(input.diagnostics, {
          stage: 'prepare',
          tenant: request.tenant,
          call: request.call,
          operation: request.preparation.operation,
          cause,
        }),
      })
    }
  }

  const run = (entry: Entry<E>, work: () => Reply<PreparationProgress<E>>) => {
    const running = attempt(entry, work)
    entry.running = running
    void running.then(() => {
      if (entry.running === running) entry.running = null
    })
    return running
  }
  const queryPreparation = async (
    request: EnvironmentPreparationInput<P>,
  ): Reply<PreparationProgress<E>> => {
    try {
      const result = await environment.inspectPreparation(request)
      return 'failure' in result
        ? result
        : checkedPreparationProgress(result.ok, request.preparation)
    } catch (cause) {
      return succeed({
        kind: 'unknown',
        diagnostic: await environmentDiagnostic(input.diagnostics, {
          stage: 'inspect-preparation',
          tenant: request.tenant,
          call: request.call,
          operation: request.preparation.operation,
          cause,
        }),
      })
    }
  }
  const inspectOrRecognize = async (
    entry: Entry<E>,
    request: EnvironmentPreparationInput<P>,
    decision: 'inspect' | 'recognize',
  ): Reply<PreparationProgress<E>> => {
    const inspected = await queryPreparation(request)
    if (entry.retired) return unavailable('the original preparation was retired')
    if (
      'failure' in inspected ||
      decision === 'inspect' ||
      !['allocated', 'prepared'].includes(inspected.ok.kind)
    )
      return inspected
    const checked = await check(request)
    if ('failure' in checked) return checked
    if (entry.retired) return unavailable('the original preparation was retired')
    const refused = adoptionGuard(checked.ok, () => {
      if (!entry.sent) vacate(entry)
    })
    if (refused !== null) return refused
    return sendPreparation(entry, checked.ok)
  }
  const recall = (
    entry: Entry<E>,
    request: EnvironmentPreparationInput<P>,
  ): Reply<PreparationProgress<E>> => {
    if (entry.retired)
      return Promise.resolve(
        entry.progress.kind === 'rejected'
          ? succeed(entry.progress)
          : unavailable('the original preparation was released'),
      )
    if (entry.running !== null) return entry.running
    return run(entry, async () => {
      let decision: Awaited<ReturnType<typeof policy.retry>>
      try {
        decision = await policy.retry(request)
      } catch (cause) {
        return succeed({
          kind: 'unknown',
          diagnostic: await environmentDiagnostic(input.diagnostics, {
            stage: 'retry',
            tenant: request.tenant,
            call: request.call,
            operation: request.preparation.operation,
            cause,
          }),
        })
      }
      if (entry.retired) return unavailable('the original preparation was retired')
      if (decision === 'wait') return pending('the original preparation is retained')
      try {
        if (!matches(request.preparation.adoption))
          return unavailable('the original environment adapter is unavailable')
      } catch (cause) {
        return unavailable(
          await environmentDiagnostic(input.diagnostics, {
            stage: 'qualify',
            tenant: request.tenant,
            call: request.call,
            operation: request.preparation.operation,
            cause,
          }),
        )
      }
      return inspectOrRecognize(entry, request, decision)
    })
  }

  const enqueue = (
    entry: Entry<E>,
    request: EnvironmentPreparationInput<P>,
    key: string,
  ): Reply<PreparationProgress<E>> => {
    if (queued >= policy.capacity)
      return Promise.resolve(unavailable('preparation queue capacity reached'))
    if (entry.progress.kind === 'excluded') entry.sent = false
    const waiting: Reply<PreparationProgress<E>> = new Promise(resolve => {
      entry.waiting = {
        key,
        cancel: () => resolve(unavailable('the original preparation was released')),
        dispatch: () => {
          void run(entry, async () => {
            const unsent = () => {
              if (!entry.sent) vacate(entry)
            }
            const checked = await check(request, unsent)
            if ('failure' in checked) return checked
            if (entry.retired) return unavailable('the original preparation was retired')
            const refused = adoptionGuard(checked.ok, unsent)
            if (refused !== null) return refused
            return sendPreparation(entry, checked.ok)
          }).then(resolve)
        },
      }
    })
    entry.running = waiting
    entry.progress = { kind: 'pending', diagnostic: 'preparation queued' }
    entry.queue.pending.push(key)
    queueSession(entry, request, key)
    queued += 1
    wake()
    return waiting
  }

  const admit = async (
    checking: ReturnType<typeof check>,
  ): Promise<{ reply: Reply<PreparationProgress<E>> }> => {
    const checked = await checking
    if ('failure' in checked) return { reply: Promise.resolve(checked) }
    const request = checked.ok
    const { preparation } = request
    const key = operationKey(request.tenant, request.call, preparation.operation)
    const digest = canonicalDigest(preparation)
    const existing = entries.get(key)
    if (existing !== undefined)
      return {
        reply:
          existing.digest === digest
            ? !existing.retired &&
              (!existing.sent || existing.progress.kind === 'excluded') &&
              existing.running === null
              ? enqueue(existing, request, key)
              : recall(existing, request)
            : Promise.resolve(fail({ kind: 'conflict', operation: preparation.operation })),
      }
    const queue = queueFor(request.tenant)
    if (queued >= policy.capacity)
      return { reply: Promise.resolve(unavailable('preparation queue capacity reached')) }
    const entry: Entry<E> = {
      digest,
      preparation,
      request: request.request,
      queue,
      occupied: false,
      sent: false,
      retired: false,
      progress: { kind: 'pending', diagnostic: 'preparation queued' },
      running: null,
      waiting: null,
    }
    entries.set(key, entry)
    return { reply: enqueue(entry, request, key) }
  }

  const prepare: ToolEnvironment<P, E>['prepare'] = async raw => {
    if (!raw || !tenantCodec.encode(raw.tenant).ok)
      return fail({ kind: 'denied', action: 'prepare' })
    const key = tenantKey(raw.tenant)
    const checking = check(raw)
    const admission = (admissions.get(key) ?? Promise.resolve()).then(() => admit(checking))
    const release = () => {
      if (admissions.get(key) === tail) admissions.delete(key)
    }
    const tail = admission.then(release, release)
    admissions.set(key, tail)
    return (await admission).reply
  }

  const inspectPreparation: ToolEnvironment<P, E>['inspectPreparation'] = async raw => {
    const checked = await check(raw)
    if ('failure' in checked) return checked
    const request = checked.ok
    const entry = entries.get(
      operationKey(request.tenant, request.call, request.preparation.operation),
    )
    if (entry && entry.digest !== canonicalDigest(request.preparation))
      return fail({ kind: 'conflict', operation: request.preparation.operation })
    if (entry && !entry.occupied && entry.running !== null) return pending('preparation queued')
    const refused = adoptionGuard(request, () => {})
    if (refused !== null) return refused
    const result = await queryPreparation(request)
    if (entry && 'ok' in result && !entry.retired) observe(entry, result.ok)
    return result
  }

  const finishRelease = async (
    request: Parameters<ToolEnvironment<P, E>['release']>[0],
    inspect: boolean,
    entry: Entry<E> | undefined,
  ) => {
    let result: Awaited<ReturnType<typeof environment.release>>
    try {
      result = await (inspect ? environment.inspectRelease(request) : environment.release(request))
    } catch (cause) {
      return succeed({
        kind: 'unknown' as const,
        diagnostic: await environmentDiagnostic(input.diagnostics, {
          stage: inspect ? 'inspect-release' : 'release',
          tenant: request.tenant,
          call: request.call,
          operation: request.release.operation,
          cause,
        }),
      })
    }
    if (entry && 'ok' in result && result.ok.kind === 'released') retire(entry)
    return result
  }

  const releaseEntry = async (
    raw: Parameters<ToolEnvironment<P, E>['release']>[0],
    inspect: boolean,
  ) => {
    let fixed: ReturnType<typeof fixedReleaseInput<P>>
    try {
      fixed = fixedReleaseInput(raw, environment)
    } catch (cause) {
      return unavailable(
        await environmentDiagnostic(input.diagnostics, {
          stage: 'qualify',
          tenant: raw.tenant,
          call: raw.call,
          operation: raw.release.operation,
          cause,
        }),
      )
    }
    if ('failure' in fixed) return fixed
    const request = fixed.ok
    const entry = entries.get(
      operationKey(request.tenant, request.call, request.release.preparation),
    )
    if (entry !== undefined) {
      const checked = await check(
        {
          principal: request.principal,
          tenant: request.tenant,
          call: request.call,
          preparation: entry.preparation,
          request: entry.request,
        },
        undefined,
        request.release.operation,
      )
      if ('failure' in checked) return checked
    }
    if (!inspect) {
      try {
        if ((await policy.release(request)) === 'wait') return pending('release deferred by policy')
      } catch (cause) {
        return succeed({
          kind: 'unknown' as const,
          diagnostic: await environmentDiagnostic(input.diagnostics, {
            stage: 'release-policy',
            tenant: request.tenant,
            call: request.call,
            operation: request.release.operation,
            cause,
          }),
        })
      }
    }
    try {
      if (!matches(request.release.adoption))
        return unavailable('the original environment adapter is unavailable')
    } catch (cause) {
      return unavailable(
        await environmentDiagnostic(input.diagnostics, {
          stage: 'qualify',
          tenant: request.tenant,
          call: request.call,
          operation: request.release.operation,
          cause,
        }),
      )
    }
    return finishRelease(request, inspect, entry)
  }

  const scheduledEnvironment: ToolEnvironment<P, E> = {
    get adoption() {
      return environment.adoption
    },
    prepare,
    inspectPreparation,
    release: request => releaseEntry(request, false),
    inspectRelease: request => releaseEntry(request, true),
  }
  return Object.freeze(scheduledEnvironment)
}
