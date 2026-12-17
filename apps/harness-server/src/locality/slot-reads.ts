import type { PrincipalIssuer, PrincipalVerifier } from '@omne-harness/identity'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  isPackedPrincipal,
  packVerifiedPrincipal,
  unpackVerifiedPrincipal,
  type PackedPrincipal,
} from './principal-wire.ts'
import { ABSENT, type Asked, type BodyHandle, type Locality, type UnitRef } from './types.ts'

/** The access of one call: who calls, for which tenant, and the rest of the call's input. */
export type SlotAccess = Readonly<Record<string, unknown>> &
  Readonly<{ principal: unknown; tenant: TenantId }>

export type SlotReadOp = (input: SlotAccess) => Promise<unknown>

type Unit = Extract<UnitRef, { kind: 'slot' | 'session' | 'tenant' }>

type Wire = Readonly<{
  unit: Unit
  op: string
  tenant: string
  principal: PackedPrincipal
  rest: Readonly<Record<string, unknown>>
}>

const TRIED = Symbol('answered here already')
type Asking = Wire & { readonly [TRIED]?: true }

export type PrincipalCallsOptions<Op extends string> = Readonly<{
  locality: Locality
  topic: string
  /** Taken at each call: either away makes the call unavailable. */
  verifier(): PrincipalVerifier | undefined
  issuer(): PrincipalIssuer | undefined
  ops: Readonly<Record<Op, SlotReadOp>>
}>

/** Calls answered by the process that holds a unit, under the principal of the one who calls, re-signed there. */
export type PrincipalCalls<Op extends string> = Readonly<{
  send(unit: Unit, op: Op, input: SlotAccess): Promise<Asked<unknown>>
  withdraw(): void
}>

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null

const text = (value: unknown): value is string => typeof value === 'string' && value !== ''

function unitOf(raw: unknown): Unit | undefined {
  if (!isRecord(raw)) return undefined
  if (raw['kind'] === 'slot' && text(raw['slot'])) return { kind: 'slot', slot: raw['slot'] }
  if (raw['kind'] === 'session' && text(raw['tenant']) && text(raw['session']))
    return { kind: 'session', tenant: raw['tenant'], session: raw['session'] }
  if (raw['kind'] === 'tenant' && text(raw['tenant']))
    return { kind: 'tenant', tenant: raw['tenant'] }
  return undefined
}

function unpackWire(raw: unknown): Wire | undefined {
  if (!isRecord(raw)) return undefined
  const { op, tenant, principal, rest } = raw
  const unit = unitOf(raw['unit'])
  if (unit === undefined || typeof op !== 'string' || typeof tenant !== 'string') return undefined
  if (!isPackedPrincipal(principal) || !isRecord(rest)) return undefined
  return { unit, op, tenant, principal, rest }
}

function restOf(input: SlotAccess): Readonly<Record<string, unknown>> {
  const { principal: _principal, tenant: _tenant, ...rest } = input
  return rest
}

export function createPrincipalCalls<Op extends string>(
  options: PrincipalCallsOptions<Op>,
): PrincipalCalls<Op> {
  const { ops } = options
  const opOf = (name: string): SlotReadOp | undefined =>
    Object.hasOwn(ops, name) ? ops[name as Op] : undefined
  const body: BodyHandle<Asking, unknown> = options.locality.body<Asking, unknown>(
    options.topic,
    asking => asking.unit,
    {
      async answer(asking) {
        if (asking[TRIED] === true) return ABSENT
        const read = opOf(asking.op)
        if (read === undefined) throw new TypeError(`${options.topic}: no call named ${asking.op}`)
        const principal = unpackVerifiedPrincipal(options.issuer(), asking.principal)
        if (principal === undefined) throw new TypeError(`${options.topic}: principal not issued`)
        const tenant = tenantCodec.parse(asking.tenant)
        if (!tenant.ok) throw new TypeError(`${options.topic}: tenant is not a tenant`)
        return read({ ...asking.rest, principal, tenant: tenant.value })
      },
      packAsking: ({ unit, op, tenant, principal, rest }) => ({
        unit,
        op,
        tenant,
        principal,
        rest,
      }),
      unpackAsking: unpackWire,
      read: answer => (isRecord(answer) ? answer : undefined),
      drop: () => undefined,
    },
  )
  return {
    async send(unit, op, input) {
      const principal = await packVerifiedPrincipal(options.verifier(), input.principal)
      if (principal === 'unavailable')
        return { kind: 'unavailable', diagnostic: 'principal_verifier_unavailable' }
      if (principal === 'denied') return { kind: 'unavailable', diagnostic: 'principal_rejected' }
      const tenant = tenantCodec.encode(input.tenant)
      if (!tenant.ok) return { kind: 'unavailable', diagnostic: 'tenant_unencodable' }
      const wire = { unit, op, tenant: tenant.value, principal, rest: restOf(input) }
      return body.ask({ ...wire, [TRIED]: true })
    },
    withdraw: () => body.withdraw(),
  }
}

export type SlotReads<Op extends string> = Readonly<{
  /** The slots of this instance; empty when this process is the only one. */
  slots(): readonly string[]
  self(): string | undefined
  /** One slot's answer to one read. The own slot is read here; another is asked under the same principal. */
  ask(slot: string, op: Op, input: SlotAccess): Promise<Asked<unknown>>
  withdraw(): void
}>

export type SlotReadsOptions<Op extends string> = PrincipalCallsOptions<Op>

const said = (error: unknown): string => (error instanceof Error ? error.message : String(error))

export async function answeredHere<Op extends string>(
  ops: Readonly<Record<Op, SlotReadOp>>,
  op: Op,
  input: SlotAccess,
): Promise<Asked<unknown>> {
  try {
    return { kind: 'answered', answer: await ops[op](input) }
  } catch (error) {
    return { kind: 'unknown', diagnostic: said(error) }
  }
}

/** Reads of records each slot keeps in its own domain: answered by the process that holds that slot. */
export function createSlotReads<Op extends string>(options: SlotReadsOptions<Op>): SlotReads<Op> {
  const { locality, ops } = options
  const calls = createPrincipalCalls(options)
  return {
    slots: () => locality.slots(),
    self: () => locality.selfSlot(),
    ask(slot, op, input) {
      const self = locality.selfSlot()
      if (self === undefined || slot === self) return answeredHere(ops, op, input)
      return calls.send({ kind: 'slot', slot }, op, input)
    },
    withdraw: () => calls.withdraw(),
  }
}
