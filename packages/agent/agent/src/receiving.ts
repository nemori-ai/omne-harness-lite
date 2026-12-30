import { createHash } from 'node:crypto'
import type {
  Access,
  AgentExecutionId,
  AgentOperationId,
  AgentReceivedCommits,
  ReceptionSettled,
  Reply,
} from '@omne-harness/agent-contract'
import { decodeAgentOperationId } from '@omne-harness/agent-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import {
  askedDispatches,
  judgeModelDelivery,
  resolveModelInvocationRef,
  type DispatchRecord,
  type ModelDelivery,
  type ModelDeliveryFailure,
  type ModelResultReceiver,
  type ModelSavedReceipt,
} from '@omne-harness/model-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { canonical } from './canonical.ts'
import { AGENT_OWNER, positionExecution } from './identities.ts'
import {
  modelDeliveryMaterial,
  modelReceivedDraft,
  readModelDeliveryMaterial,
  type ReceivedModelDelivery,
} from './receiving-material.ts'
import type {
  ModelReceiverDependencies,
  ModelReceptionCapacity,
  ModelReceptionTarget,
} from './receiving-types.ts'

import { createReceptionMaintenance } from './receiving-maintenance.ts'
import { saveDelivery, type SavingPort } from './reception-operations.ts'
import { settledSaved } from './settled-receipt.ts'
import {
  bindingKey,
  diagnose as recordDiagnostic,
  receptionReport,
  retainTask,
  tenantKey,
  type Reception,
  type ModelReceiverState,
  type ModelReceiverReport,
} from './receiving-state.ts'
export { createModelReceiverState, ModelReceiverState } from './receiving-state.ts'
export type { ModelReceptionDiagnostic, ModelReceiverReport } from './receiving-state.ts'
export const AGENT_CONSUMER_OWNER: string = AGENT_OWNER

export interface AgentModelReceiver<P> extends ModelResultReceiver<P> {
  recover(input: {
    access: Access<P>
    execution: AgentExecutionId
    signal: AbortSignal
  }): Reply<ModelReceiverReport>
  retry(input: {
    access: Access<P>
    execution: AgentExecutionId
    signal: AbortSignal
  }): Reply<ModelReceiverReport>
  inspect(): ModelReceiverReport
}
const unavailable = (dependency: string) =>
  fail<ModelDeliveryFailure>({ kind: 'unavailable', dependency })
const unknown = () => fail<ModelDeliveryFailure>({ kind: 'outcome-unknown' })
const invalid = (field: string, reason: string) =>
  fail<ModelDeliveryFailure>({ kind: 'invalid', field, reason })
function freeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) freeze(child)
    Object.freeze(value)
  }
  return value
}
function targetQuery<P>(access: Access<P>, delivery: ModelDelivery) {
  const route = positionExecution(delivery.consumer)
  return {
    access,
    reference: delivery.key.reference,
    consumer: delivery.consumer,
    ...(route === null ? {} : { execution: route }),
  }
}
const NO_GENERATION = invalid('kind', 'an Agent call makes no generation')
function misaddressedTo(
  tenant: Access<unknown>['tenant'],
  delivery: ModelDelivery,
): Outcome<never, ModelDeliveryFailure> | null {
  const ref = resolveModelInvocationRef(delivery.key.reference, tenant)
  if (!('failure' in ref)) return null
  return ref.failure.kind === 'malformed'
    ? invalid('key.reference', 'reference-malformed')
    : fail({ kind: 'denied' })
}
const receptionKey = <P>(access: Access<P>, delivery: ModelDelivery) =>
  canonical([tenantKey(access), delivery.key])

export function receptionOperation<P>(
  access: Access<P>,
  key: ModelDelivery['key'],
): AgentOperationId {
  const operation = decodeAgentOperationId(
    `received-${createHash('sha256')
      .update(canonical([tenantKey(access), key]))
      .digest('hex')}`,
  )
  if ('failure' in operation) throw new Error('invalid derived reception operation')
  return operation.ok
}

const admissionFailure =
  <P>(state: ModelReceiverState<P>, access: Access<P>, key: string) =>
  (dependency: string, error: unknown, target?: ModelReceptionTarget) => {
    recordDiagnostic(
      state,
      `admission:${dependency}:${key}`,
      String(error),
      target ? bindingKey(access, target) : null,
    )
    return unavailable(dependency)
  }

function receptionLoad<P>(
  state: ModelReceiverState<P>,
  tenant: string,
  delivery: ReceivedModelDelivery,
  capacity: ModelReceptionCapacity,
): Outcome<Readonly<{ bytes: number; attachments: number }>, ModelDeliveryFailure> {
  const bytes = Buffer.byteLength(canonical(delivery))
  const references = new Set<string>()
  const visit = (value: unknown): void => {
    if (typeof value !== 'object' || value === null) return
    if ('storage' in value && 'key' in value) references.add(canonical(value))
    for (const child of Object.values(value)) visit(child)
  }
  visit(delivery)
  const attachments = references.size
  const sameTenant = [...state.receptions.values()].filter(
    item => tenantKey(item.access) === tenant,
  )
  if (sameTenant.length >= capacity.records)
    return fail({ kind: 'backpressured', resource: 'records' })
  if (sameTenant.reduce((sum, item) => sum + item.bytes, bytes) > capacity.bytes)
    return fail({ kind: 'backpressured', resource: 'bytes' })
  if (sameTenant.reduce((sum, item) => sum + item.attachments, attachments) > capacity.attachments)
    return fail({ kind: 'backpressured', resource: 'attachments' })
  return succeed({ bytes, attachments })
}

/** A result accounts for the dispatches this call asked for; a keep-alive is Model's own and comes on its own. */
function accountable(made: readonly DispatchRecord[], delivery: ModelDelivery) {
  const ids = new Set(made.map(value => value.dispatch))
  const asked = askedDispatches(made).length
  if (
    delivery.kind === 'result' &&
    (delivery.accounts.length !== asked || delivery.accounts.some(item => !ids.has(item.dispatch)))
  )
    return invalid('accounts', 'dispatch-set-mismatch')
  return delivery.kind === 'account' && !ids.has(delivery.key.dispatch)
    ? invalid('key.dispatch', 'not-original')
    : null
}

const savingPort = <P>(
  received: AgentReceivedCommits<P, ContentBlock>,
  { access, target, delivery }: Reception<P>,
): SavingPort => {
  const at = { ...access, execution: target.execution }
  return {
    query: operation => received.query({ ...at, operation }),
    commit: operation =>
      received.commit({
        ...at,
        operation,
        entry: modelReceivedDraft(delivery, target.pending.consumption),
        material: modelDeliveryMaterial(access, delivery),
      }),
  }
}

export function createAgentModelReceiver<P>(
  dependencies: ModelReceiverDependencies<P>,
  state: ModelReceiverState<P>,
): Outcome<AgentModelReceiver<P>, { kind: 'unsupported' }> {
  const receivedPort = dependencies.provider.received
  if (receivedPort === null) return fail({ kind: 'unsupported' })
  const received = receivedPort
  const diagnose = (operation: string, reason: unknown, reception?: Reception<P>) =>
    recordDiagnostic(
      state,
      operation,
      reason,
      reception ? bindingKey(reception.access, reception.target) : null,
    )
  async function finish(
    reception: Reception<P>,
    query: boolean,
    stopped?: AbortSignal,
  ): Promise<Outcome<ModelSavedReceipt, ModelDeliveryFailure>> {
    let saving
    try {
      const port = savingPort(received, reception)
      saving = await saveDelivery(reception, query, port, () => stopped?.aborted === true)
    } catch (error) {
      reception.commit = { kind: 'unknown' }
      diagnose(reception.operation, String(error), reception)
      return unknown()
    }
    return conclude(reception, saving.answer, saving.asked, stopped)
  }
  async function conclude(
    reception: Reception<P>,
    result: Awaited<ReturnType<typeof received.query>>,
    query: boolean,
    stopped?: AbortSignal,
  ): Promise<Outcome<ModelSavedReceipt, ModelDeliveryFailure>> {
    if ('failure' in result) {
      diagnose(reception.operation, result.failure, reception)
      if (result.failure.kind === 'denied') return fail({ kind: 'denied' })
      if (result.failure.kind === 'conflict') return fail({ kind: 'conflict' })
      if (
        result.failure.kind === 'commit-unknown' ||
        (query && result.failure.kind === 'unavailable')
      ) {
        reception.commit = { kind: 'unknown' }
        return unknown()
      }
      return unavailable('responsibility')
    }
    if (result.ok.kind === 'unknown') {
      reception.commit = { kind: 'unknown' }
      return unknown()
    }
    if (result.ok.kind === 'excluded') {
      reception.commit = { kind: 'excluded' }
      return unavailable('responsibility')
    }
    const value = result.ok.value
    if (stopped?.aborted) {
      if (reception.commit.kind !== 'saved') reception.commit = { kind: 'unknown' }
      return unknown()
    }
    const material = await dependencies.provider.materials.read({
      ...reception.access,
      source: value.entry.material,
    })
    const expected = modelReceivedDraft(reception.delivery, reception.target.pending.consumption)
    if (
      'failure' in material ||
      !readModelDeliveryMaterial(reception.access, material.ok, expected) ||
      canonical(value.entry) !== canonical({ ...expected, material: value.entry.material }) ||
      value.saved.owner !== reception.delivery.consumer.owner
    ) {
      reception.commit = { kind: 'unknown' }
      diagnose(reception.operation, 'committed material or responsibility unavailable', reception)
      return unknown()
    }
    reception.commit = { kind: 'saved', value }
    state.diagnostics.delete(reception.operation)
    return succeed(structuredClone({ key: reception.delivery.key, evidence: value.saved }))
  }
  async function recognise(
    access: Access<P>,
    target: ModelReceptionTarget,
    delivery: ReceivedModelDelivery,
  ): Promise<Outcome<ModelSavedReceipt, ModelDeliveryFailure>> {
    const probe: Reception<P> = {
      access,
      target,
      binding: bindingKey(access, target),
      delivery,
      operation: receptionOperation(access, delivery.key),
      excluded: 0,
      bytes: 0,
      attachments: 0,
      commit: { kind: 'unknown' },
    }
    let found
    try {
      found = await received.query({
        ...access,
        execution: target.execution,
        operation: probe.operation,
      })
    } catch {
      return unknown()
    }
    if ('ok' in found && found.ok.kind === 'unknown')
      return fail({ kind: 'cancelled-before-accept' })
    return conclude(probe, found, true)
  }
  async function admit(
    access: Access<P>,
    delivery: ReceivedModelDelivery,
    stopped?: AbortSignal,
  ): Promise<Outcome<ModelReceptionTarget | ReceptionSettled, ModelDeliveryFailure>> {
    const failed = admissionFailure(state, access, receptionKey(access, delivery))
    if (stopped?.aborted) return fail({ kind: 'cancelled-before-accept' })
    let resolved
    try {
      resolved = await dependencies.targets.resolve(targetQuery(access, delivery))
    } catch (error) {
      return failed('targets', error)
    }
    if ('failure' in resolved)
      return resolved.failure.kind === 'denied' ? fail({ kind: 'denied' }) : unavailable('targets')
    if ('kind' in resolved.ok) return succeed(resolved.ok)
    const target = resolved.ok
    if (stopped?.aborted) return fail({ kind: 'cancelled-before-accept' })
    let allowed
    try {
      allowed = await dependencies.access.check({
        access,
        operation: 'receive-result',
        target: { kind: 'execution', execution: target.execution },
      })
    } catch (error) {
      return failed('access', error)
    }
    if (allowed.kind !== 'allowed')
      return allowed.kind === 'denied' ? fail({ kind: 'denied' }) : unavailable('access')
    if (stopped?.aborted) return fail({ kind: 'cancelled-before-accept' })
    let inspected
    try {
      inspected = await dependencies.models.inspect({
        ...access,
        reference: target.pending.reference,
      })
    } catch (error) {
      return failed('inspect', error, target)
    }
    if ('failure' in inspected)
      return inspected.failure.kind === 'denied' ? fail({ kind: 'denied' }) : unavailable('inspect')
    if (inspected.ok.kind !== 'found') return invalid('key.reference', 'not-accepted')
    const original = resolveModelInvocationRef(target.pending.reference, access.tenant)
    const ref = resolveModelInvocationRef(delivery.key.reference, access.tenant)
    if ('failure' in original || 'failure' in ref || original.ok.admission !== ref.ok.admission)
      return invalid('key.reference', 'not-original')
    if (
      canonical(inspected.ok.state.consumer) !== canonical(delivery.consumer) ||
      canonical(target.pending.position) !== canonical(delivery.consumer)
    )
      return invalid('consumer', 'not-original')
    const judged = judgeModelDelivery({ tenant: access.tenant, delivery })
    if ('failure' in judged) return invalid(judged.failure.field, judged.failure.reason)
    if (stopped?.aborted) return fail({ kind: 'cancelled-before-accept' })
    let dispatches
    try {
      dispatches = await dependencies.models.dispatches({ ...access, call: ref.ok.call })
    } catch (error) {
      return failed('dispatches', error, target)
    }
    if ('failure' in dispatches) return unavailable('dispatches')
    const held = accountable(dispatches.ok, delivery)
    return held === null ? succeed(structuredClone(target)) : held
  }
  async function push(
    original: Parameters<ModelResultReceiver<P>['push']>[0],
    maintenance = false,
  ): ReturnType<ModelResultReceiver<P>['push']> {
    const input = { ...original, access: { ...original.access } }
    if (input.delivery.kind === 'products') return NO_GENERATION
    const delivery = freeze(structuredClone(input.delivery))
    const misaddressed = misaddressedTo(input.access.tenant, delivery)
    if (misaddressed !== null) return misaddressed
    const before = await admit(input.access, delivery, maintenance ? input.signal : undefined)
    if ('failure' in before) return before
    if ('kind' in before.ok) return settledSaved(delivery, before.ok.evidence)
    if (maintenance && input.signal.aborted) return unknown()
    const target = before.ok
    const key = receptionKey(input.access, delivery),
      tenant = tenantKey(input.access)
    let reception = state.receptions.get(key)
    if (reception && canonical(reception.delivery) !== canonical(delivery))
      return fail({ kind: 'conflict' })
    if (!reception && input.signal.aborted) return recognise(input.access, target, delivery)
    const capacity = dependencies.capacity(input.access.tenant)
    if (Object.values(capacity).some(value => !Number.isSafeInteger(value) || value < 0))
      return unavailable('capacity')
    const active = state.active.get(tenant) ?? 0
    if (active >= capacity.inFlight) return fail({ kind: 'backpressured', resource: 'in-flight' })
    if (state.writing.has(key)) return unknown()
    if (!reception) {
      const load = receptionLoad(state, tenant, delivery, capacity)
      if ('failure' in load) return load
      reception = {
        access: input.access,
        target,
        binding: bindingKey(input.access, target),
        delivery,
        operation: receptionOperation(input.access, delivery.key),
        excluded: 0,
        ...load.ok,
        commit: { kind: 'new' },
      }
      state.receptions.set(key, reception)
    }
    reception.access = input.access
    state.active.set(tenant, active + 1)
    state.writing.add(key)
    const current = reception
    const work = (async () => {
      try {
        const outcome = await finish(
          current,
          maintenance || current.commit.kind === 'unknown',
          maintenance ? input.signal : undefined,
        )
        return outcome
      } catch (error) {
        current.commit = { kind: 'unknown' }
        diagnose(current.operation, String(error), current)
        return unknown()
      } finally {
        state.active.set(tenant, (state.active.get(tenant) ?? 1) - 1)
        state.writing.delete(key)
        if (current.commit.kind !== 'unknown') state.receptions.delete(key)
      }
    })()
    retainTask(state, work)
    if (input.signal.aborted)
      return current.commit.kind === 'saved'
        ? succeed(
            structuredClone({ key: current.delivery.key, evidence: current.commit.value.saved }),
          )
        : unknown()
    const abort = Promise.withResolvers<Outcome<ModelSavedReceipt, ModelDeliveryFailure>>()
    const onAbort = () =>
      abort.resolve(
        current.commit.kind === 'saved'
          ? succeed(
              structuredClone({
                key: current.delivery.key,
                evidence: current.commit.value.saved,
              }),
            )
          : unknown(),
      )
    input.signal.addEventListener('abort', onAbort, { once: true })
    try {
      return await Promise.race([work, abort.promise])
    } finally {
      input.signal.removeEventListener('abort', onAbort)
    }
  }
  const receiver: AgentModelReceiver<P> = {
    inspect: () => receptionReport(state),
    push,
    retry: input => maintenance.retry(input),
    recover: input => maintenance.recover(input),
  }
  const maintenance = createReceptionMaintenance(dependencies, state, input => push(input, true))
  return succeed(receiver)
}
