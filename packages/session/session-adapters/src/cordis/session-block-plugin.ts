import type { Context } from '@deepseek-ai/cordis'
import { tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import type {
  ContextBlockKey,
  ProducerRef,
  SuppliedBlockDescriptor,
} from '@omne-harness/runtime-context-contract'
import { runtimeContextKey } from '@omne-harness/runtime-context-cordis-contract/cordis'
import type { SessionAccess, SessionId } from '@omne-harness/session-contract'
import {
  sessionKey,
  sessionScopeLookupKey,
  type SessionBlockWork,
} from '@omne-harness/session-cordis-contract/cordis'
import type { SessionContextHolderInput } from './context-holder.ts'
import { createSessionBlockPublisher } from './mode-publisher.ts'

export type SessionBlockPluginInput<K extends ContextBlockKey, V> = Readonly<{
  name: string
  block: Readonly<{
    key: K
    producer: ProducerRef
    declaration: SuppliedBlockDescriptor<K, V>
  }>
  tenant: TenantId
  principal: unknown
  coordinator: SessionContextHolderInput<unknown>['coordinator']
  /** The value of the block for a session as it stands; null: the block has none for it; undefined: it cannot be read now. */
  value(access: SessionAccess<unknown>, work: SessionBlockWork): Promise<V | null | undefined>
}>

/** A block another domain supplies to the session scopes of one tenant. Its value is settled before each step of a session: published when it is not the one given last, withdrawn while it cannot be read. */
export function createSessionBlockPlugin<K extends ContextBlockKey, V>(
  input: SessionBlockPluginInput<K, V>,
) {
  let active: ReturnType<typeof createSessionBlockPublisher<K, V, unknown>> | undefined
  const observed = async (access: SessionAccess<unknown>, work: SessionBlockWork) => {
    const value = await input.value(access, work).catch(() => undefined)
    if (value === null) return { kind: 'none' } as const
    return value === undefined
      ? ({ kind: 'unavailable' } as const)
      : ({ kind: 'ready', value, scopes: work.contextScopes ?? [] } as const)
  }
  const asCoordinator = async (session: SessionId): Promise<SessionAccess<unknown> | undefined> => {
    const { tenant } = input
    const principal = await input.coordinator({ tenant, session })
    return 'failure' in principal ? undefined : { principal: principal.ok, tenant, session }
  }
  return {
    name: input.name,
    /** The value for the session as it stands now, not published. */
    async observe(session: SessionId, work: SessionBlockWork): Promise<V | null | undefined> {
      const access = await asCoordinator(session)
      return access === undefined ? undefined : input.value(access, work).catch(() => undefined)
    },
    /** Reads the value for the session as it stands now, as the coordinator of that session, and publishes it when it changed. */
    async settle(session: SessionId, work: SessionBlockWork) {
      if (active === undefined) return { kind: 'unavailable' as const }
      const access = await asCoordinator(session)
      if (access === undefined) return active.put(session, { kind: 'unavailable' })
      return active.put(session, await observed(access, work))
    },
    inject: {
      [sessionKey]: { caller: 'coordinator' as const },
      [runtimeContextKey]: null,
      [sessionScopeLookupKey]: null,
    },
    async apply(ctx: Context) {
      const session = ctx[sessionKey]
      const publisher = createSessionBlockPublisher<K, V, unknown>({
        block: input.block,
        tenant: input.tenant,
        principal: input.principal,
        runtime: ctx[runtimeContextKey],
        scopes: ctx[sessionScopeLookupKey],
        coordinator: input.coordinator,
        distinct: true,
        source: {
          async read(access) {
            const work = await session.work.readWork(access)
            if ('failure' in work)
              return { kind: work.failure.kind === 'denied' ? 'refused' : 'unavailable' }
            return observed(access, work.ok)
          },
        },
      })
      ctx.effect(() => {
        active = publisher
        return async () => {
          if (active === publisher) active = undefined
          await publisher.close()
        }
      })
      ctx.on('session-cordis-contract/let-go', (tenant, session) =>
        tenantEquals(tenant, input.tenant) ? publisher.letGo(session) : undefined,
      )
      const registered = await publisher.start()
      if (registered.kind !== 'registered')
        throw new Error(`${input.block.key} producer registration answered ${registered.kind}`)
    },
  }
}
