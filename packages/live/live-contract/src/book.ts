import { follow } from './decide.ts'
import {
  sameLeg,
  type Leg,
  type LegRef,
  type LoginRef,
  type RequestId,
  type SessionId,
  type TenantId,
} from './values.ts'

/** The legs one registry knows, by leg, by session (the latest) and by the request that made each. */
export type LegBook = Readonly<{
  legs: ReadonlyMap<string, Leg>
  latest: ReadonlyMap<string, string>
  requests: ReadonlyMap<string, string>
}>

export const EMPTY_BOOK: LegBook = { legs: new Map(), latest: new Map(), requests: new Map() }

const sessionKey = (tenant: TenantId, session: SessionId) => JSON.stringify([tenant, session])
const requestKey = (tenant: TenantId, session: SessionId, login: LoginRef, request: RequestId) =>
  JSON.stringify([tenant, session, login, request])
const requestOf = (leg: Leg) => requestKey(leg.ref.tenant, leg.ref.session, leg.login, leg.request)

/** The leg this reference names, only for the tenant it belongs to: any other tenant finds nothing. */
export function findLeg(book: LegBook, ref: LegRef, tenant: TenantId): Leg | undefined {
  const leg = book.legs.get(ref.leg)
  return leg !== undefined && sameLeg(leg.ref, ref) && leg.ref.tenant === tenant ? leg : undefined
}

/** The leg an offer is decided against: the one its request made, else the session's latest. */
export function offerTarget(
  book: LegBook,
  input: Readonly<{ tenant: TenantId; session: SessionId; login: LoginRef; request: RequestId }>,
): Leg | undefined {
  const { tenant, session, login, request } = input
  const id =
    book.requests.get(requestKey(tenant, session, login, request)) ??
    book.latest.get(sessionKey(tenant, session))
  return id === undefined ? undefined : book.legs.get(id)
}

/** The leg a session had last. */
export function latestLeg(
  book: LegBook,
  { tenant, session }: Readonly<{ tenant: TenantId; session: SessionId }>,
): Leg | undefined {
  const id = book.latest.get(sessionKey(tenant, session))
  return id === undefined ? undefined : book.legs.get(id)
}

export function recognizeLeg(
  book: LegBook,
  input: Readonly<{ tenant: TenantId; session: SessionId; login: LoginRef; request: RequestId }>,
): Leg | undefined {
  const id = book.requests.get(requestKey(input.tenant, input.session, input.login, input.request))
  return id === undefined ? undefined : book.legs.get(id)
}

export function followIn(book: LegBook, leg: Leg): Leg {
  return follow(leg, ref => book.legs.get(ref.leg))
}

export function record(book: LegBook, legs: readonly Leg[]): LegBook {
  const next = {
    legs: new Map(book.legs),
    latest: new Map(book.latest),
    requests: new Map(book.requests),
  }
  for (const leg of legs) {
    const known = next.legs.has(leg.ref.leg)
    next.legs.set(leg.ref.leg, leg)
    if (known) continue
    next.latest.set(sessionKey(leg.ref.tenant, leg.ref.session), leg.ref.leg)
    next.requests.set(requestOf(leg), leg.ref.leg)
  }
  return next
}

export function forget(book: LegBook, ref: LegRef): LegBook {
  const leg = book.legs.get(ref.leg)
  if (leg === undefined) return book
  const next = {
    legs: new Map(book.legs),
    latest: new Map(book.latest),
    requests: new Map(book.requests),
  }
  next.legs.delete(ref.leg)
  const session = sessionKey(ref.tenant, ref.session)
  if (next.latest.get(session) === ref.leg) next.latest.delete(session)
  if (next.requests.get(requestOf(leg)) === ref.leg) next.requests.delete(requestOf(leg))
  return next
}
