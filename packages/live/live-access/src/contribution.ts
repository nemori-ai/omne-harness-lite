import type {
  AccessContribution,
  EndOf,
  FrameOf,
  FrameSource,
  LoginIdentity,
} from '@omne-harness/access-cordis-contract'
import { tenantCodec, type TenantId as LegalTenantId } from '@omne-harness/legal-identity'
import type { LegChange, LegRef, LegView } from '@omne-harness/live-contract'
import type { LegViewBody, LiveProtocol } from '@omne-harness/live-protocol'
import type { LiveFaces, LivePrincipals } from './ports.ts'

export type LiveContributionInput = Readonly<{
  principals: LivePrincipals
  legs: () => LiveFaces | undefined
}>

type Handlers = AccessContribution<LiveProtocol>['operations']
type LegObservation = LiveProtocol['observations']['leg']

const UNAVAILABLE = Object.freeze({ outcome: 'basis-unavailable' as const })
const DENIED = Object.freeze({ outcome: 'denied' as const })
const UNKNOWN = Object.freeze({ outcome: 'unknown' as const })
const NOT_FOUND = Object.freeze({ outcome: 'not-found' as const, body: {} })
const CONFLICTS = ['already-in-call', 'connecting', 'in-call'] as const
type Conflict = (typeof CONFLICTS)[number]

function tenantText(tenant: LegalTenantId): string {
  const encoded = tenantCodec.encode(tenant)
  if (!encoded.ok) throw new TypeError('live-access: tenant is not a minted TenantId')
  return encoded.value
}

export function viewBody(view: LegView): LegViewBody {
  const leg = view.leg.leg
  if (view.state !== 'ended') return { leg, state: view.state }
  const { reason } = view
  return {
    leg,
    state: 'ended',
    reason: reason.kind === 'superseded' ? { kind: 'superseded', by: reason.by.leg } : reason,
  }
}

type Ready = Readonly<{ outcome: null; legs: LiveFaces; tenant: string; login: string }>

/** Steps one to three: the login acts for the tenant, its principal says which login it is, the legs are here. */
async function prepare(
  input: LiveContributionInput,
  login: LoginIdentity,
  tenant: LegalTenantId,
): Promise<Ready | typeof DENIED | typeof UNAVAILABLE> {
  try {
    const text = tenantText(tenant)
    const issued = await input.principals.actingFor(login, text)
    if ('refused' in issued) return issued.refused === 'denied' ? DENIED : UNAVAILABLE
    const loginText = input.principals.loginOf(issued.ok)
    if (loginText === undefined) return UNAVAILABLE
    const legs = input.legs()
    if (legs === undefined) return UNAVAILABLE
    return { outcome: null, legs, tenant: text, login: loginText }
  } catch {
    return UNAVAILABLE
  }
}

/** The legs this plugin opened that have not been seen to end: the protocol going away ends them as lost. */
export class HeldLegs {
  readonly #held = new Map<string, LegRef>()

  hold(view: LegView): void {
    if (view.state === 'ended') this.#held.delete(view.leg.leg)
    else this.#held.set(view.leg.leg, view.leg)
  }

  /** Ends every leg held as lost, on the legs there now; with no legs there they are already gone. */
  async loseAll(legs: LiveFaces | undefined): Promise<void> {
    const held = [...this.#held.values()]
    this.#held.clear()
    if (legs === undefined) return
    await Promise.all(held.map(leg => legs.lose({ tenant: leg.tenant, leg }).catch(() => null)))
  }
}

function legObservation(input: LiveContributionInput, held: HeldLegs): FrameSource<LegObservation> {
  return async (context, open) => {
    const ready = await prepare(input, context.principal, open.tenant)
    if (ready.outcome !== null) return ready
    const ref: LegRef = { tenant: ready.tenant, session: open.session, leg: open.leg }
    const queue: LegChange[] = []
    let wake: (() => void) | undefined
    const rouse = (): void => {
      const resolve = wake
      wake = undefined
      resolve?.()
    }
    let subscribed: ReturnType<LiveFaces['subscribe']>
    try {
      subscribed = ready.legs.subscribe(
        { tenant: ready.tenant, login: ready.login, leg: ref },
        change => {
          queue.push(change)
          rouse()
        },
      )
    } catch {
      return UNAVAILABLE
    }
    if (subscribed.kind !== 'subscribed') return { outcome: 'invalid' }
    const { stop } = subscribed
    const { signal } = context
    signal.addEventListener('abort', rouse)

    async function* frames(): AsyncGenerator<FrameOf<LegObservation>, EndOf<LegObservation>> {
      try {
        for (;;) {
          const change = queue.shift()
          if (change === undefined) {
            if (signal.aborted) return 'unavailable'
            await new Promise<void>(resolve => {
              wake = resolve
            })
            continue
          }
          if (change.kind === 'answer') {
            yield { kind: 'answer', answer: change.answer }
            continue
          }
          held.hold(change.view)
          yield { kind: 'changed', view: viewBody(change.view) }
          if (change.view.state === 'ended') return 'ended'
        }
      } finally {
        signal.removeEventListener('abort', rouse)
        stop()
      }
    }
    return { outcome: 'succeeded', frames: frames() }
  }
}

/** The handlers of live/v1 and the legs they opened, so the plugin can end them when it goes. */
export function createLiveContribution(input: LiveContributionInput): Readonly<{
  contribution: Omit<AccessContribution<LiveProtocol>, 'protocol'>
  held: HeldLegs
}> {
  const held = new HeldLegs()
  const operations: Handlers = {
    async offer(call, body) {
      const ready = await prepare(input, call.principal, body.tenant)
      if (ready.outcome !== null) return ready
      const { legs, tenant, login } = ready
      const { session, request, offer } = body
      try {
        const reply = await legs.offer({ tenant, session, login, request, offer })
        if (reply.kind === 'leg') {
          held.hold(reply.view)
          return { outcome: 'succeeded', body: viewBody(reply.view) }
        }
        if (reply.kind === 'refused' && (CONFLICTS as readonly string[]).includes(reply.reason))
          return { outcome: 'conflict', body: { reason: reply.reason as Conflict } }
        return UNAVAILABLE
      } catch {
        return UNKNOWN
      }
    },
    async recognize(call, body) {
      const ready = await prepare(input, call.principal, body.tenant)
      if (ready.outcome !== null) return ready
      const { legs, tenant, login } = ready
      try {
        const reply = await legs.recognize({
          tenant,
          session: body.session,
          login,
          request: body.request,
        })
        return reply.kind === 'leg'
          ? { outcome: 'succeeded', body: viewBody(reply.view) }
          : NOT_FOUND
      } catch {
        return UNAVAILABLE
      }
    },
    async leave(call, body) {
      const ready = await prepare(input, call.principal, body.tenant)
      if (ready.outcome !== null) return ready
      const { legs, tenant } = ready
      try {
        const reply = await legs.leave({
          tenant,
          leg: { tenant, session: body.session, leg: body.leg },
        })
        if (reply.kind !== 'leg') return NOT_FOUND
        held.hold(reply.view)
        return { outcome: 'succeeded', body: viewBody(reply.view) }
      } catch {
        return UNKNOWN
      }
    },
  }
  return {
    contribution: { operations, observations: { leg: legObservation(input, held) } },
    held,
  }
}
