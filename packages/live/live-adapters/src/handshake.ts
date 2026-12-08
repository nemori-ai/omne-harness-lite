import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { LegRef, LiveLegs } from '@omne-harness/live-contract'
import type { LiveHandshakeTarget, ModelLiveHandshake } from '@omne-harness/model-contract'

/** The side of the legs a call of Model reaches. */
export type LegCalls = Pick<LiveLegs, 'take' | 'answer' | 'notOpened' | 'closed'>

const CAUSE = { rejected: 'refused', unreachable: 'unreachable', unknown: 'unknown' } as const

/** The handshake reference of a leg: the session and the leg; the tenant comes with each call. */
export function legHandshake(ref: LegRef): string {
  return JSON.stringify([ref.session, ref.leg])
}

/** The leg a handshake reference names for this tenant; undefined when it names no leg at all. */
export function legOfHandshake(tenant: TenantId, handshake: string): LegRef | undefined {
  const text = tenantCodec.encode(tenant)
  if (!text.ok) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(handshake)
  } catch {
    return undefined
  }
  if (!Array.isArray(parsed) || parsed.length !== 2) return undefined
  const [session, leg] = parsed as unknown[]
  if (typeof session !== 'string' || session === '' || typeof leg !== 'string' || leg === '')
    return undefined
  return { tenant: text.value, session, leg }
}

/** Model's handshake port over the legs of this process. A leg this process does not know is
 * unavailable, not ended; the offer and the answer pass through unread. */
export function createLegHandshake(legs: LegCalls): ModelLiveHandshake {
  const callOf = (target: LiveHandshakeTarget) => {
    const leg = legOfHandshake(target.tenant, target.handshake)
    return leg === undefined ? undefined : { leg, tenant: leg.tenant, call: target.call as string }
  }
  return {
    async offer(target) {
      const call = callOf(target)
      if (call === undefined) return { kind: 'unknown-handshake' }
      const taken = await legs.take(call)
      if (taken.kind === 'offer') return { kind: 'offer', sdp: taken.offer }
      return taken.kind === 'unavailable' ? taken : { kind: 'unknown-handshake' }
    },
    async answer({ sdp, ...target }) {
      const call = callOf(target)
      if (call === undefined) return 'unknown-handshake'
      const given = await legs.answer({ ...call, answer: sdp })
      if (given.kind === 'done') return 'given'
      return given.kind === 'unavailable' ? 'unavailable' : 'unknown-handshake'
    },
    async notOpened({ reason, ...target }) {
      const call = callOf(target)
      if (call !== undefined) await legs.notOpened({ ...call, cause: CAUSE[reason] })
    },
    async ended({ end, ...target }) {
      const call = callOf(target)
      if (call !== undefined) await legs.closed({ ...call, outcome: end })
    },
  }
}
