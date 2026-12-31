import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { FixedModelRequest, ModelFailure } from '@omne-harness/model-contract'
import {
  judgeFixedModelRequest,
  type ModelSendBoundary,
  type SendDemand,
} from '@omne-harness/model-contract/provider'
import type { Outcome } from '@omne-harness/operation-result'
import { positiveLimit } from './commands/value.ts'
import { SendLifetime } from './send/lifetime.ts'
import {
  concluded,
  createAttemptRunner,
  letGo,
  refused,
  unavailable,
  type SendAttempt,
} from './send/attempt.ts'
import type { ModelSendBoundaryOptions } from './send/types.ts'
export { createWarmFirstGate } from './send/warm-first.ts'
export type { WarmFirstGate, WarmFirstGateOptions } from './send/warm-first.ts'
import { createCostLookup } from './send/cost-lookup.ts'
import { createJobPorts } from './send/job.ts'
export type {
  CredentialSelection,
  ModelSendBoundaryOptions,
  SendCoordinator,
  SendResource,
  SendResources,
  SendStart,
} from './send/types.ts'
function held(request: FixedModelRequest): FixedModelRequest {
  const judged = judgeFixedModelRequest(request)
  return 'ok' in judged ? judged.ok : structuredClone(request)
}
function snapshot<P>(input: SendDemand<P>): SendDemand<P> {
  return {
    principal: input.principal,
    tenant: input.tenant,
    call: input.call,
    dispatch: input.dispatch,
    execution: {
      tenant: input.execution.tenant,
      call: input.execution.call,
      instance: input.execution.instance,
      generation: input.execution.generation,
    },
    request: held(input.request),
    ...structuredClone({
      supplier: input.supplier,
      consumer: input.consumer,
      initiator: input.initiator,
    }),
    ...(input.keepAlive === true ? { keepAlive: true as const } : {}),
    ...(input.batch === true ? { batch: true as const } : {}),
  }
}
function sameDemand<P>(left: SendDemand<P>, right: SendDemand<P>): boolean {
  const data = (input: SendDemand<P>) => ({
    execution: {
      call: input.execution.call,
      instance: input.execution.instance,
      generation: input.execution.generation,
    },
    request: input.request,
    supplier: input.supplier,
    consumer: input.consumer,
    initiator: input.initiator,
    keepAlive: input.keepAlive === true,
    batch: input.batch === true,
  })
  return isDeepStrictEqual(data(left), data(right))
}

const newAttempt = <P>(
  input: SendDemand<P>,
  signal: AbortSignal,
  threw: number,
): SendAttempt<P> => ({
  input,
  signal,
  lifetime: new SendLifetime(),
  window: `receive_${randomUUID()}`,
  receipt: undefined,
  stage: { kind: 'acquire' },
  busy: false,
  threw,
})

export function createModelSendBoundary<P>(
  options: ModelSendBoundaryOptions<P>,
): ModelSendBoundary<P> {
  const { coordinator } = options
  positiveLimit(options.prepareAttempts, 'prepareAttempts')
  const attempts = new Map<string, SendAttempt<P>>()
  const perform = createAttemptRunner(options, attempts)
  const unknown = (attempt: SendAttempt<P>, diagnostic: string) => ({
    kind: 'unknown' as const,
    dispatch: attempt.input.dispatch,
    diagnostic,
  })
  return {
    lookupCost: createCostLookup(options),
    ...createJobPorts(options),
    async send(demand, signal) {
      let input: SendDemand<P>
      try {
        input = snapshot(demand)
      } catch {
        return refused({ kind: 'invalid', field: 'send', reason: 'snapshot' })
      }
      let access: Outcome<void, ModelFailure>
      try {
        access = coordinator.check(input, 'access')
      } catch {
        return refused(unavailable('model-send', 'qualification-unavailable'))
      }
      if ('failure' in access) return refused(access.failure)
      const tenant = tenantCodec.encode(input.tenant)
      if (!tenant.ok) return refused({ kind: 'denied', action: 'tenant' })
      const id = JSON.stringify([tenant.value, input.call, input.dispatch])
      let attempt = attempts.get(id)
      if (attempt) {
        if (!sameDemand(attempt.input, input))
          return refused({ kind: 'invalid', field: 'dispatch', reason: 'send-input-conflict' })
        if (attempt.busy) return unknown(attempt, 'original-send-busy')
      }
      // Still at its first stage: preparing it threw and gave everything back, so it starts over.
      if (attempt === undefined || attempt.stage.kind === 'acquire') {
        attempt = newAttempt(input, signal, attempt?.threw ?? 0)
        attempts.set(id, attempt)
      }
      attempt.busy = true
      const result = await perform(id, attempt)
      if (concluded(attempt) && attempts.get(id) === attempt) attempts.delete(id)
      if (result.kind === 'unknown' && input.keepAlive === true) {
        attempts.delete(id)
        await letGo(attempt)
      }
      if (result.kind === 'not-started') attempt.device?.notOpened('unreachable')
      return result
    },
    async letGo(demand) {
      const tenant = tenantCodec.encode(demand.tenant)
      if (!tenant.ok) return
      const id = JSON.stringify([tenant.value, demand.call, demand.dispatch])
      const attempt = attempts.get(id)
      if (attempt === undefined || attempt.busy || !sameDemand(attempt.input, demand)) return
      attempts.delete(id)
      await letGo(attempt)
    },
  }
}
