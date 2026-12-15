import type { PrincipalIssuer, PrincipalVerifier } from '@omne-harness/identity'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  isPackedPrincipal,
  packVerifiedPrincipal,
  unpackVerifiedPrincipal,
  type PackedPrincipal,
} from './principal-wire.ts'
import type { Asked, BodyHandle, Locality } from './types.ts'

/** The access of one read: who asks, for which tenant, and the rest of the read's input. */
export type SlotAccess = Readonly<Record<string, unknown>> &
  Readonly<{ principal: unknown; tenant: TenantId }>

/** A read a slot answers from its own records; its answer crosses as plain data. */
export type SlotReadOp = (input: SlotAccess) => Promise<unknown>

type Wire = Readonly<{
  slot: string
  op: string
  tenant: string
  principal: PackedPrincipal
  rest: Readonly<Record<string, unknown>>
}>

export type SlotReads<Op extends string> = Readonly<{
  /** The slots of this instance; empty when this process is the only one. */
  slots(): readonly string[]
  self(): string | undefined
  /** One slot's answer to one read. The own slot is read here; another is asked under the same principal. */
  ask(slot: string, op: Op, input: SlotAccess): Promise<Asked<unknown>>
  withdraw(): void
}>

export type SlotReadsOptions<Op extends string> = Readonly<{
  locality: Locality
  topic: string
  /** Taken at each read: either away makes the read unavailable. */
  verifier(): PrincipalVerifier | undefined
  issuer(): PrincipalIssuer | undefined
  ops: Readonly<Record<Op, SlotReadOp>>
}>

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null

const said = (error: unknown): string => (error instanceof Error ? error.message : String(error))

function unpackWire(raw: unknown): Wire | undefined {
  if (!isRecord(raw)) return undefined
  const { slot, op, tenant, principal, rest } = raw
  if (typeof slot !== 'string' || typeof op !== 'string' || typeof tenant !== 'string')
    return undefined
  if (!isPackedPrincipal(principal) || !isRecord(rest)) return undefined
  return { slot, op, tenant, principal, rest }
}

function restOf(input: SlotAccess): Readonly<Record<string, unknown>> {
  const { principal: _principal, tenant: _tenant, ...rest } = input
  return rest
}

/** Reads of records each slot keeps in its own domain: answered by the process that holds that slot. */
export function createSlotReads<Op extends string>(options: SlotReadsOptions<Op>): SlotReads<Op> {
  const { locality, ops } = options
  const opOf = (name: string): SlotReadOp | undefined =>
    Object.hasOwn(ops, name) ? ops[name as Op] : undefined
  const body: BodyHandle<Wire, unknown> = locality.body<Wire, unknown>(
    options.topic,
    wire => ({ kind: 'slot', slot: wire.slot }),
    {
      async answer(wire) {
        const read = opOf(wire.op)
        if (read === undefined) throw new TypeError(`${options.topic}: no read named ${wire.op}`)
        const principal = unpackVerifiedPrincipal(options.issuer(), wire.principal)
        if (principal === undefined) throw new TypeError(`${options.topic}: principal not issued`)
        const tenant = tenantCodec.parse(wire.tenant)
        if (!tenant.ok) throw new TypeError(`${options.topic}: tenant is not a tenant`)
        return read({ ...wire.rest, principal, tenant: tenant.value })
      },
      unpackAsking: unpackWire,
      read: answer => (isRecord(answer) ? answer : undefined),
      drop: () => undefined,
    },
  )
  const local = async (op: Op, input: SlotAccess): Promise<Asked<unknown>> => {
    try {
      return { kind: 'answered', answer: await ops[op](input) }
    } catch (error) {
      return { kind: 'unknown', diagnostic: said(error) }
    }
  }
  return {
    slots: () => locality.slots(),
    self: () => locality.selfSlot(),
    async ask(slot, op, input) {
      const self = locality.selfSlot()
      if (self === undefined || slot === self) return local(op, input)
      const principal = await packVerifiedPrincipal(options.verifier(), input.principal)
      if (principal === 'unavailable')
        return { kind: 'unavailable', diagnostic: 'principal_verifier_unavailable' }
      if (principal === 'denied') return { kind: 'unavailable', diagnostic: 'principal_rejected' }
      const tenant = tenantCodec.encode(input.tenant)
      if (!tenant.ok) return { kind: 'unavailable', diagnostic: 'tenant_unencodable' }
      return body.ask({ slot, op, tenant: tenant.value, principal, rest: restOf(input) })
    },
    withdraw: () => body.withdraw(),
  }
}
