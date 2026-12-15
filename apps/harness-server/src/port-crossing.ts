import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { sessionDomainOf } from '@omne-harness/sql-contract'
import type { AskAnswer, UnitPeers } from '@omne-harness/sqlite-provider'
import { ABSENT, createBody, matchAsked } from './locality/index.ts'

type Fields = Readonly<Record<string, unknown>>
type Local = (input: never) => Promise<unknown>

export type Holder = Readonly<{ owner: string; live: boolean }>
export type HolderOf = (tenant: string, session: string) => Promise<Holder | null | undefined>

export const tenantOfText = (text: string): TenantId | undefined => {
  const parsed = tenantCodec.parse(text)
  return parsed.ok ? parsed.value : undefined
}

const unitOf = (tenant: string, session: string) =>
  ({
    scope: { kind: 'tenant', tenant },
    transactionDomain: sessionDomainOf(tenant, session),
  }) as const

export const sessionHolderOf =
  (peers: Pick<UnitPeers, 'holderOf'>): HolderOf =>
  (tenant, session) =>
    peers.holderOf(unitOf(tenant, session))

export const sessionHeldBefore =
  (peers: Pick<UnitPeers, 'heldBefore'>) =>
  (tenant: string, session: string): Promise<readonly string[] | undefined> =>
    peers.heldBefore(unitOf(tenant, session))

export type CalleePorts = Readonly<{
  tenantOf(text: string): TenantId | undefined
  holderOf: HolderOf
  principalFor(tenant: TenantId, session: string): Promise<unknown>
}>

export type CallerPorts = Readonly<{
  self: string
  sessionOf(principal: unknown): string | undefined
  /** The process of the slot of a call: nothing for this one, and `unknown` when it cannot be told. */
  where(
    asked: Readonly<{ op: string; tenant: TenantId; session: string; input: Fields }>,
  ): Promise<string | undefined | Readonly<{ unknown: string }>>
  ask(owner: string, topic: string, asking: unknown): Promise<AskAnswer>
}>

/** One port whose calls cross: its topic, and what each operation answers when its answer did not come or was refused. */
export type CrossedPort<Op extends string> = Readonly<{
  topic: string
  malformed: string
  lost(op: Op, diagnostic: string): unknown
  denied(op: Op): unknown
}>

export type CallReply =
  | Readonly<{ kind: 'done'; answer: unknown }>
  | Readonly<{ kind: 'refused'; why: 'not-holder' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export const isRecord = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null

const cannotTell = (diagnostic: string): CallReply => ({ kind: 'unavailable', diagnostic })

export type Sent = Readonly<{ from: string; tenant: string; held: TenantId; session: string }>

/** Who a message between processes says it is from, and the tenant and session it is about; nothing when it does not say. */
export function sentBy(
  asking: unknown,
  tenantOf: (text: string) => TenantId | undefined,
): Sent | undefined {
  const { from, tenant, session } = isRecord(asking) ? asking : {}
  if (typeof from !== 'string' || typeof tenant !== 'string' || typeof session !== 'string')
    return undefined
  const held = tenantOf(tenant)
  return held === undefined ? undefined : { from, tenant, held, session }
}

function askedOf<Op extends string>(
  asking: unknown,
  local: Readonly<Record<Op, Local>>,
): Readonly<{ run: Local; input: Fields }> | undefined {
  const { op, input } = isRecord(asking) ? asking : {}
  const run = typeof op === 'string' && Object.hasOwn(local, op) ? local[op as Op] : undefined
  return run === undefined || !isRecord(input) ? undefined : { run, input }
}

/** In the process of the slot: does what the work of a session asks, once it knows the one that asks holds that session. */
export function answerCalls<Op extends string>(
  port: CrossedPort<Op>,
  ports: CalleePorts,
  local: Readonly<Record<Op, Local>>,
): (asking: unknown) => Promise<CallReply> {
  return async asking => {
    const sent = sentBy(asking, ports.tenantOf)
    const asked = askedOf(asking, local)
    if (sent === undefined || asked === undefined) throw new TypeError(port.malformed)
    const holder = await ports.holderOf(sent.tenant, sent.session)
    if (holder === undefined) return cannotTell('who holds the session cannot be told')
    if (holder?.owner !== sent.from || !holder.live) return { kind: 'refused', why: 'not-holder' }
    const principal = await ports.principalFor(sent.held, sent.session)
    if (principal === undefined) return cannotTell('this process has no principal for the session')
    const given = { ...asked.input, principal, tenant: sent.held }
    return { kind: 'done', answer: await asked.run(given as never) }
  }
}

type Crossed =
  | Readonly<{ kind: 'done'; answer: unknown }>
  | Readonly<{ kind: 'denied' }>
  | Readonly<{ kind: 'lost'; diagnostic: string }>

const lost = (diagnostic: string): Crossed => ({ kind: 'lost', diagnostic })

function crossedOf(asked: AskAnswer): Crossed {
  if (asked.kind !== 'answered') return lost(asked.diagnostic)
  const reply = isRecord(asked.answer) ? asked.answer : {}
  if (reply['kind'] === 'done') return { kind: 'done', answer: reply['answer'] }
  if (reply['kind'] === 'refused') return { kind: 'denied' }
  return lost(
    reply['kind'] === 'unavailable'
      ? String(reply['diagnostic'])
      : 'the answer is none this process knows',
  )
}

/** In the process of the session: sends a call to the process of its slot, and a call of this slot to this runtime. */
export function crossingCalls<Op extends string>(
  port: CrossedPort<Op>,
  ports: CallerPorts,
  local: Readonly<Record<Op, Local>>,
): (op: Op, given: unknown) => Promise<unknown> {
  type SlotAsk = Readonly<{ owner: string; asking: Fields }>
  const body = createBody<SlotAsk, Crossed>(
    () => ({
      self: ports.self,
      holderOf: async () => null,
      answer: () => () => undefined,
      ask: async (owner, topic, asking) => {
        const told = await ports.ask(owner, topic, asking)
        return told.kind === 'answered'
          ? { kind: 'answered', answer: { kind: 'answered', answer: told.answer } }
          : told
      },
    }),
    new Set(),
    port.topic,
    ({ owner }) => ({ kind: 'slot', slot: owner }),
    {
      answer: async () => ABSENT,
      packAsking: ({ asking }) => asking,
      read: raw => crossedOf({ kind: 'answered', answer: raw }),
      drop: () => undefined,
    },
  )
  async function cross(op: Op, given: unknown): Promise<Crossed | undefined> {
    const { principal, tenant, ...input } = given as Fields & { tenant: TenantId }
    const session = ports.sessionOf(principal)
    if (session === undefined) return undefined
    const owner = await ports.where({ op, tenant, session, input })
    if (typeof owner === 'object') return lost(owner.unknown)
    if (owner === undefined || owner === ports.self) return undefined
    const said = tenantCodec.encode(tenant)
    if (!said.ok) return lost('the tenant has no text')
    const asking = { from: ports.self, tenant: said.value, session, op, input }
    return matchAsked(await body.ask({ owner, asking }), {
      answered: answer => answer,
      absent: () => lost('the slot answered absent'),
      unavailable: diagnostic => lost(diagnostic),
      unknown: diagnostic => lost(diagnostic ?? 'the answer is none this process knows'),
    })
  }
  return async (op, given) => {
    const crossed = await cross(op, given)
    if (crossed === undefined) return local[op](given as never)
    if (crossed.kind === 'done') return crossed.answer
    return crossed.kind === 'denied' ? port.denied(op) : port.lost(op, crossed.diagnostic)
  }
}
