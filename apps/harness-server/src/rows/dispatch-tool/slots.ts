import type { Context } from '@deepseek-ai/cordis'
import type { CallWaits } from '@omne-harness/dispatch-tool'
import { principalIssuerKey, principalVerifierKey } from '@omne-harness/identity/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  createSlotReads,
  findOnSlots,
  localityKey,
  type Locality,
  type OutcomeRules,
  type SlotAccess,
  type SlotReads,
} from '../../locality/index.ts'

export const DISPATCH_CALLS_TOPIC = 'dispatch.call-waits'

type Op = 'waits' | 'schedule'
type Made = Readonly<{ dispatcher: string; call: string }>
type Value = NonNullable<Extract<CallWaits, { kind: 'read' }>['value']>
type Failure = Readonly<{ kind: 'none' | 'unavailable' }>

/** Both take the tenant as its text, as Dispatch names it. */
export type DispatchCallPorts = Readonly<{
  callOf(tenant: string, dispatch: Made): Promise<CallWaits>
  schedule(tenant: string, dispatch: Made): Promise<unknown>
}>

/** A slot that has no such call says so; one that cannot say makes the call unreadable, never closed. */
const RULES: OutcomeRules<Failure> = {
  absent: failure => failure.kind === 'none',
  passing: failure => failure.kind === 'unavailable',
  lost: () => ({ kind: 'unavailable' }),
}

const outcomeOf = (read: CallWaits): { ok: Value } | { failure: Failure } =>
  read.kind !== 'read'
    ? { failure: { kind: 'unavailable' } }
    : read.value === null
      ? { failure: { kind: 'none' } }
      : { ok: read.value }

const textOf = (tenant: TenantId): string => {
  const encoded = tenantCodec.encode(tenant)
  return encoded.ok ? encoded.value : ''
}

type Ops = Readonly<Record<Op, (input: SlotAccess) => Promise<unknown>>>

/** What one slot answers of a dispatching call it may have run. */
export function dispatchCallOps(local: DispatchCallPorts): Ops {
  const made = (input: SlotAccess): Made => ({
    dispatcher: String(input['dispatcher']),
    call: String(input['call']),
  })
  return {
    waits: async input => outcomeOf(await local.callOf(textOf(input.tenant), made(input))),
    async schedule(input) {
      const here = outcomeOf(await local.callOf(textOf(input.tenant), made(input)))
      if ('failure' in here) return here
      await local.schedule(textOf(input.tenant), made(input))
      return { ok: 'scheduled' }
    },
  }
}

/** The waits of a dispatching call and the drive of it, made on the slot that has it; no reads: this slot alone. */
export function dispatchCallsOver(
  reads: () => SlotReads<Op> | undefined,
  ops: Ops,
  principal: () => unknown,
): DispatchCallPorts {
  // Only the two fields cross: the caller record of Dispatch carries its tenant as text.
  const asked = (tenant: TenantId, dispatch: Made): SlotAccess => ({
    principal: principal(),
    tenant,
    dispatcher: dispatch.dispatcher,
    call: dispatch.call,
  })
  return {
    async callOf(tenant, dispatch) {
      const legal = tenantCodec.parse(tenant)
      if (!legal.ok) return { kind: 'read', value: null }
      const found = await findOnSlots<Value, Failure>(
        { reads: reads(), op: 'waits', rules: RULES },
        asked(legal.value, dispatch),
        access => ops.waits(access) as never,
      )
      if ('ok' in found) return { kind: 'read', value: found.ok }
      return found.failure.kind === 'none' ? { kind: 'read', value: null } : { kind: 'unavailable' }
    },
    async schedule(tenant, dispatch) {
      const legal = tenantCodec.parse(tenant)
      if (!legal.ok) return undefined
      return findOnSlots<string, Failure>(
        { reads: reads(), op: 'schedule', rules: RULES },
        asked(legal.value, dispatch),
        access => ops.schedule(access) as never,
      )
    },
  }
}

/** Lays the reads by which the workers ask each other for a dispatching call. */
export function dispatchCallsOnSlots(
  ctx: Context,
  local: DispatchCallPorts,
  principal: () => unknown,
): DispatchCallPorts {
  const held: { reads: SlotReads<Op> | undefined } = { reads: undefined }
  const ops = dispatchCallOps(local)
  ctx.inject([localityKey], function dispatchCallSlots(child) {
    const locality = child.get(localityKey) as Locality
    if (locality.selfSlot() === undefined) return
    child.effect(() => {
      const reads = createSlotReads<Op>({
        locality,
        topic: DISPATCH_CALLS_TOPIC,
        verifier: () => child.get(principalVerifierKey, false) ?? undefined,
        issuer: () => child.get(principalIssuerKey, false) ?? undefined,
        ops,
      })
      held.reads = reads
      return () => {
        if (held.reads === reads) held.reads = undefined
        reads.withdraw()
      }
    }, 'dispatch-tool.call-slots')
  })
  return dispatchCallsOver(() => held.reads, ops, principal)
}
