import {
  accountCodec,
  organizationCodec,
  tenant as tenantOf,
  tenantCodec,
  type TenantId,
} from '@omne-harness/legal-identity'
import { LegRegistry, type LegTimers } from '@omne-harness/live'
import type { LegChange, LegRef, OfferInput, FrontPort } from '@omne-harness/live-contract'
import {
  createWorkPort,
  type RoutedInput,
  type SessionFailure,
  type SessionId,
  type SessionOperationId,
  type WorkPort,
} from '@omne-harness/session-contract'

function id<T>(
  codec: { parse(text: string): { ok: true; value: T } | { ok: false } },
  text: string,
): T {
  const parsed = codec.parse(text)
  if (!parsed.ok) throw new Error(`bad identity ${text}`)
  return parsed.value
}
const tenantNamed = (digit: string): TenantId =>
  tenantOf(
    id(organizationCodec, `org_${digit.repeat(26)}`),
    id(accountCodec, `acc_${digit.repeat(26)}`),
  )
export const T1 = tenantNamed('1')
export const T2 = tenantNamed('2')
export function textOf(tenant: TenantId): string {
  const encoded = tenantCodec.encode(tenant)
  if (!encoded.ok) throw new Error('no tenant text')
  return encoded.value
}

/** Timers that run only when the test moves the time. */
export function manualTimers(): LegTimers & Readonly<{ advance(ms: number): void }> {
  let now = 0
  const queue = new Set<{ at: number; run: () => void }>()
  return {
    after(ms, run) {
      const entry = { at: now + ms, run }
      queue.add(entry)
      return () => queue.delete(entry)
    },
    advance(ms) {
      now += ms
      for (const entry of [...queue].sort((a, b) => a.at - b.at))
        if (entry.at <= now && queue.delete(entry)) entry.run()
    },
  }
}

export const OPENED: FrontPort = async () => ({ kind: 'opened' })

export const asked = (input: Partial<OfferInput> = {}): OfferInput => ({
  tenant: textOf(T1),
  session: 'ses_1',
  login: 'login-erin',
  request: 'r1',
  offer: 'v=0 offer of the device',
  ...input,
})

export function registry(front: FrontPort = OPENED): LegRegistry {
  return new LegRegistry({ front, timers: manualTimers() })
}

export async function open(legs: LegRegistry, input: OfferInput = asked()): Promise<LegRef> {
  const reply = await legs.offer(input)
  if (reply.kind !== 'leg') throw new Error(JSON.stringify(reply))
  return reply.view.leg
}

export function watch(legs: LegRegistry, leg: LegRef, login: string): LegChange[] {
  const seen: LegChange[] = []
  legs.subscribe({ tenant: leg.tenant, login, leg }, change => seen.push(change))
  return seen
}

export async function stateOf(legs: LegRegistry, input: OfferInput = asked()) {
  const reply = await legs.recognize(input)
  return reply.kind === 'leg' ? reply.view : reply
}

type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>
export type Accepted = Readonly<{
  tenant: TenantId
  session: SessionId
  operation: SessionOperationId
  value: Ordinary
}>

/** The sending half of Session's work port over an intake that answers as told, and what that intake was asked. */
export function sending(answer: (input: Accepted) => SessionFailure | undefined = () => undefined) {
  const accepted: Accepted[] = []
  const away = async () => ({ failure: { kind: 'denied', action: 'none' } }) as const
  const port = createWorkPort({
    callOf: () => null,
    read: async () => 'none',
    fate: away,
    cancelRun: away,
    async accept(input) {
      accepted.push(input)
      const failure = answer(input)
      return failure === undefined ? { ok: null } : { failure }
    },
  })
  const send: WorkPort['send'] = input => port.send(input)
  return { send, accepted }
}
