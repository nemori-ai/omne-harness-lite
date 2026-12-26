import { tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import {
  decodeScopeRef,
  type ContextBlockKey,
  type ProducerHandle,
  type ProducerRef,
  type ProducerRegistration,
  type RegisterProducerResult,
  type ScopeRef,
  type SuppliedBlockDescriptor,
  type SupplyAnswer,
  type SupplyInput,
} from '@omne-harness/runtime-context-contract'
import type { ContextScopeBinding, SessionAccess, SessionId } from '@omne-harness/session-contract'
import type { SessionScopeLookup } from '@omne-harness/session-cordis-contract'
import type { SessionModesPublication } from '../mode-publication-schema.ts'
import type { SessionContextHolderInput } from './context-holder.ts'
import { sessionModesDescriptor, sessionModesProducer } from './mode-block.ts'
import type { SessionModesSource } from './mode-source.ts'

type Refresh = Readonly<{ kind: 'refreshed' | 'unavailable' | 'refused' | 'closed' }>

/** What a session scope is supplied with for one block: its value now, with the scopes of the session. */
export type SessionBlockObservation<V> =
  | Readonly<{ kind: 'ready'; value: V; scopes: readonly ContextScopeBinding[] }>
  | Readonly<{ kind: 'refused' | 'unavailable' }>
  | Readonly<{ kind: 'none' }>

export type SessionBlockPublisherInput<K extends ContextBlockKey, V, P> = Readonly<{
  block: Readonly<{
    key: K
    producer: ProducerRef
    declaration: SuppliedBlockDescriptor<K, V>
  }>
  tenant: TenantId
  principal: P
  runtime: {
    registerProducer(
      principal: P,
      input: ProducerRegistration<K, P>,
    ): Promise<RegisterProducerResult<K>>
  }
  source: Readonly<{
    read(input: SessionAccess<P>): Promise<SessionBlockObservation<V>>
  }>
  scopes: SessionScopeLookup
  coordinator: SessionContextHolderInput<P>['coordinator']
  /** A value equal to the one given last for the same scopes is not published again. */
  distinct?: true
}>

export type SessionModesPublisherInput<P> = Omit<
  SessionBlockPublisherInput<'session.modes', SessionModesPublication, P>,
  'block' | 'source'
> &
  Readonly<{ source: SessionModesSource<P> }>

const MODES = Object.freeze({
  key: 'session.modes',
  producer: sessionModesProducer,
  declaration: sessionModesDescriptor,
} as const)

export function createSessionModesPublisher<P>(input: SessionModesPublisherInput<P>) {
  return createSessionBlockPublisher<'session.modes', SessionModesPublication, P>({
    ...input,
    block: MODES,
  })
}

function openScopes(
  observation: Readonly<{ scopes: readonly ContextScopeBinding[] }>,
): ScopeRef[] | undefined {
  const scopes: ScopeRef[] = []
  for (const binding of observation.scopes) {
    if (binding.ended !== null) continue
    const decoded = decodeScopeRef({ ref: binding.scope })
    if ('failure' in decoded) return undefined
    scopes.push(decoded.ok)
  }
  return scopes
}

const notRead = (failure: Readonly<{ kind: string }>) =>
  ({ kind: failure.kind === 'denied' ? 'refused' : 'unavailable' }) as const

/** What each session was given last, and in which scopes. `same` takes down a value with its scopes and says whether it is the one given last, where values are kept distinct. */
function givenLast(distinct: boolean) {
  const given = new Map<string, string>()
  const known = new Map<string, readonly ScopeRef[]>()
  return {
    scopes: (session: string) => known.get(session) ?? [],
    holds: (session: string, scopes: readonly ScopeRef[]) => void known.set(session, scopes),
    same(session: string, value: unknown, scopes: readonly ScopeRef[]): boolean {
      const now = JSON.stringify([value, scopes.map(scope => scope.ref)])
      if (distinct && given.get(session) === now) return true
      given.set(session, now)
      return false
    },
    forget(session: string): void {
      given.delete(session)
      known.delete(session)
    },
    clear(): void {
      given.clear()
      known.clear()
    },
  }
}

/** Runs the task after whatever was queued under the key before it, whether that settled or threw. */
function inTurn<T>(chains: Map<string, Promise<void>>, key: string, task: () => Promise<T>) {
  const next = (chains.get(key) ?? Promise.resolve()).then(task)
  const settled = next.then(
    () => undefined,
    () => undefined,
  )
  chains.set(key, settled)
  void settled.then(() => {
    if (chains.get(key) === settled) chains.delete(key)
  })
  return next
}

/** Publishes one supplied block of the session scopes of a tenant: read again when asked, withdrawn when it cannot be read. */
export function createSessionBlockPublisher<K extends ContextBlockKey, V, P>(
  input: SessionBlockPublisherInput<K, V, P>,
) {
  type Handle = ProducerHandle<K>
  type Registration = RegisterProducerResult<K>
  let closed = false
  let handle: Handle | undefined
  let starting: Promise<Registration> | undefined
  let closing: Promise<void> | undefined
  const chains = new Map<SessionId, Promise<void>>()
  const given = givenLast(input.distinct === true)
  const serial = <T>(session: SessionId, task: () => Promise<T>) => inTurn(chains, session, task)

  async function invalidate(scopes: readonly ScopeRef[]): Promise<void> {
    if (closed || handle === undefined) return
    for (const scope of scopes) {
      if (closed) return
      await handle.invalidate({ kind: 'scope', scope, tenant: input.tenant })
    }
  }

  async function supply(request: SupplyInput<P>): Promise<SupplyAnswer<V>> {
    if (closed) return { kind: 'unavailable' }
    if (!tenantEquals(request.tenant, input.tenant)) return { kind: 'refused' }
    const bound = await input.scopes.lookup(request.scope)
    if (bound.kind !== 'known') return { kind: bound.kind }
    if (!tenantEquals(bound.tenant, input.tenant)) return { kind: 'refused' }
    return serial(bound.session, async () => {
      if (closed) return { kind: 'unavailable' }
      const observed = await input.source.read({
        principal: request.principal,
        tenant: input.tenant,
        session: bound.session,
      })
      if (closed) return { kind: 'unavailable' }
      if (observed.kind !== 'ready') return observed
      const scopes = openScopes(observed)
      if (scopes === undefined) return { kind: 'unavailable' }
      if (!scopes.some(scope => scope.ref === request.scope.ref)) return { kind: 'none' }
      given.holds(bound.session, scopes)
      given.same(bound.session, observed.value, scopes)
      return { kind: 'value', value: observed.value }
    })
  }

  async function register(): Promise<Registration> {
    const result = await input.runtime.registerProducer(input.principal, {
      key: input.block.key,
      tenant: input.tenant,
      producer: input.block.producer,
      declaration: input.block.declaration,
      scoped: true,
      supply,
    } as ProducerRegistration<K, P>)
    if (result.kind !== 'registered') return result
    if (closed) {
      await result.handle.dispose()
      return { kind: 'rejected', reason: 'closed' }
    }
    handle = result.handle
    return result
  }

  function start(): Promise<Registration> {
    if (closed) return Promise.resolve({ kind: 'rejected', reason: 'closed' })
    if (handle !== undefined) return Promise.resolve({ kind: 'registered', handle })
    if (starting !== undefined) return starting
    starting = register().finally(() => {
      starting = undefined
    })
    return starting
  }

  async function withdraw(session: SessionId, why: Refresh): Promise<Refresh> {
    const scopes = given.scopes(session)
    given.forget(session)
    await invalidate(scopes)
    return why
  }

  async function publish(
    session: SessionId,
    observed: SessionBlockObservation<V>,
  ): Promise<Refresh> {
    if (closed) return { kind: 'closed' }
    if (observed.kind !== 'ready')
      return withdraw(session, observed.kind === 'none' ? { kind: 'refreshed' } : observed)
    const scopes = openScopes(observed)
    if (scopes === undefined || handle === undefined)
      return withdraw(session, { kind: 'unavailable' })
    if (scopes.length === 0) return withdraw(session, { kind: 'refreshed' })
    if (given.same(session, observed.value, scopes)) return { kind: 'refreshed' }
    await invalidate(
      given.scopes(session).filter(old => !scopes.some(scope => scope.ref === old.ref)),
    )
    given.holds(session, scopes)
    for (const scope of scopes) {
      if (closed) return { kind: 'closed' }
      const result = await handle.publish({ scope, tenant: input.tenant, value: observed.value })
      if (result.kind !== 'published') return withdraw(session, { kind: 'unavailable' })
    }
    return { kind: 'refreshed' }
  }

  function refresh(session: SessionId): Promise<Refresh> {
    if (closed) return Promise.resolve({ kind: 'closed' })
    return serial(session, async () => {
      if (closed) return { kind: 'closed' }
      try {
        const registered = await start()
        if (registered.kind !== 'registered') return { kind: 'unavailable' }
        const principal = await input.coordinator({ tenant: input.tenant, session })
        const observed =
          'failure' in principal
            ? notRead(principal.failure)
            : await input.source.read({ principal: principal.ok, tenant: input.tenant, session })
        return await publish(session, observed)
      } catch {
        return withdraw(session, { kind: closed ? 'closed' : 'unavailable' })
      }
    })
  }

  function close(): Promise<void> {
    if (closing !== undefined) return closing
    closed = true
    closing = (async () => {
      await handle?.dispose()
      await starting
      await Promise.all(chains.values())
      given.clear()
    })()
    return closing
  }
  /** Publishes what was observed of a session just now, in turn with its other publications. */
  function put(session: SessionId, observed: SessionBlockObservation<V>): Promise<Refresh> {
    if (closed) return Promise.resolve({ kind: 'closed' })
    const run = async (): Promise<Refresh> =>
      (await start()).kind === 'registered' ? publish(session, observed) : { kind: 'unavailable' }
    return serial(session, () =>
      run().catch(() => withdraw(session, { kind: closed ? 'closed' : 'unavailable' })),
    )
  }
  const letGo = (session: SessionId): Promise<void> =>
    serial(session, async () => given.forget(session))
  return Object.freeze({ start, refresh, put, letGo, close })
}
