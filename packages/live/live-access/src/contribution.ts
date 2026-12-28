import type {
  AccessContribution,
  EndOf,
  FrameOf,
  FrameSource,
  LoginIdentity,
} from '@omne-harness/access-cordis-contract'
import { tenantCodec, type TenantId as LegalTenantId } from '@omne-harness/legal-identity'
import {
  FRONT_OVER,
  NO_LIVE_MODEL,
  type EndReason,
  type UpstreamCause,
  type IntakeSourceView,
  type LegChange,
  type LegRef,
  type LegView,
} from '@omne-harness/live-contract'
import type {
  IntakeSourceBody,
  LegEndBody,
  LegViewBody,
  LiveProtocol,
} from '@omne-harness/live-protocol'
import { DEVICE_ABSENCE_MS, HeldLegs, SYSTEM_ABSENCE_TIMERS, type AbsenceTimers } from './held.ts'
import type { LiveFaces, LivePrincipals } from './ports.ts'

export type LiveContributionInput = Readonly<{
  principals: LivePrincipals
  legs: () => LiveFaces | undefined
  /** How long the offering login may not watch its leg before it ends as left; `DEVICE_ABSENCE_MS` when absent. */
  absenceMs?: number
  timers?: AbsenceTimers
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

type SessionReason = Extract<
  Extract<LegEndBody, { kind: 'not-opened' }>['cause'],
  { by: 'session' }
>['reason']
const AGENT_UNSUPPORTED = new Set(['not-allowed', 'unknown-name', 'disabled', 'unfit'])

/** What the device is told of a refusal of the session: the agent takes no calls, no live model can be chosen, the
 * login may not, or the session cannot take it now (archived, frozen, any other kind). */
export function sessionReason(reason: string): SessionReason {
  if (AGENT_UNSUPPORTED.has(reason)) return 'agent-unsupported'
  if (reason === NO_LIVE_MODEL) return 'no-model'
  return reason === 'denied' ? 'denied' : 'session-unusable'
}

function endBody(reason: EndReason): LegEndBody {
  if (reason.kind === 'superseded') return { kind: 'superseded', by: reason.by.leg }
  if (reason.kind !== 'not-opened') return reason
  if (reason.cause.by === 'upstream')
    return { kind: 'not-opened', cause: upstreamBody(reason.cause.cause) }
  const { reason: refusal } = reason.cause
  const why = refusal === FRONT_OVER ? ({ why: 'stopped-before-call' } as const) : {}
  return {
    kind: 'not-opened',
    cause: { by: 'session', reason: sessionReason(refusal), ...why },
  }
}

const upstreamBody = (cause: UpstreamCause) =>
  cause === 'unreachable' || cause === 'unknown'
    ? ({ by: 'upstream', cause } as const)
    : ({ by: 'upstream', cause: 'refused', why: cause } as const)

function sourceBody(view: IntakeSourceView): IntakeSourceBody {
  return 'conflict' in view
    ? { source: view.source, conflict: true }
    : { source: view.source, label: view.label, default: view.default, on: view.on }
}

export function viewBody(view: LegView): LegViewBody {
  const leg = view.leg.leg
  if (view.state !== 'ended') return { leg, state: view.state }
  return { leg, state: 'ended', reason: endBody(view.reason) }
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

function legObservation(input: LiveContributionInput, held: HeldLegs): FrameSource<LegObservation> {
  return async (context, open) => {
    const ready = await prepare(input, context.principal, open.tenant)
    if (ready.outcome !== null) return ready
    if (context.signal.aborted) return UNAVAILABLE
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
    const release = held.watch(ref, ready.login)
    const stop = () => {
      subscribed.stop()
      release()
    }
    const { signal } = context
    if (signal.aborted) {
      stop()
      return UNAVAILABLE
    }
    signal.addEventListener('abort', rouse)
    signal.addEventListener('abort', stop, { once: true })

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
          if (change.view.state === 'ended') held.ended(change.view.leg)
          yield { kind: 'changed', view: viewBody(change.view) }
          if (change.view.state === 'ended') return 'ended'
        }
      } finally {
        signal.removeEventListener('abort', rouse)
        stop()
      }
    }
    // What an answer rests on was on disk before the upstream was asked; how a call ended was only just written.
    return {
      outcome: 'succeeded',
      frames: frames(),
      restsOnNothing: frame => frame.kind === 'answer',
    }
  }
}

/** The handlers of live/v1 and the legs they opened, so the plugin can end them when it goes. */
export function createLiveContribution(input: LiveContributionInput): Readonly<{
  contribution: Omit<AccessContribution<LiveProtocol>, 'protocol'>
  held: HeldLegs
}> {
  const held = new HeldLegs(
    input.legs,
    input.absenceMs ?? DEVICE_ABSENCE_MS,
    input.timers ?? SYSTEM_ABSENCE_TIMERS,
  )
  const operations: Handlers = {
    async offer(call, body) {
      const ready = await prepare(input, call.principal, body.tenant)
      if (ready.outcome !== null) return ready
      const { legs, tenant, login } = ready
      const { session, request, offer, sources } = body
      try {
        const chosen = sources === undefined ? {} : { sources }
        const reply = await legs.offer({ tenant, session, login, request, offer, ...chosen })
        if (reply.kind === 'leg') {
          held.hold(reply.view, login)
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
        if (reply.view.state === 'ended') held.ended(reply.view.leg)
        return { outcome: 'succeeded', body: viewBody(reply.view) }
      } catch {
        return UNKNOWN
      }
    },
    async sources(call, body) {
      const ready = await prepare(input, call.principal, body.tenant)
      if (ready.outcome !== null) return ready
      try {
        const reply = await ready.legs.sources({ tenant: ready.tenant, session: body.session })
        if (reply.kind !== 'sources') return UNAVAILABLE
        return { outcome: 'succeeded', body: { sources: reply.sources.map(sourceBody) } }
      } catch {
        return UNAVAILABLE
      }
    },
    async switch(call, body) {
      const ready = await prepare(input, call.principal, body.tenant)
      if (ready.outcome !== null) return ready
      const { legs, tenant } = ready
      const leg = { tenant, session: body.session, leg: body.leg }
      try {
        const reply = await legs.switch({ tenant, leg, source: body.source, on: body.on })
        if (reply.kind === 'source') return { outcome: 'succeeded', body: sourceBody(reply.view) }
        return reply.kind === 'not-found' ? NOT_FOUND : UNAVAILABLE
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
