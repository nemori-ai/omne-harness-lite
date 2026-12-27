import type {
  Dispatch,
  DispatchEvent,
  DispatchReconciling,
  DispatchShown,
  Dispatching,
  TenantId,
} from '@omne-harness/dispatch-contract'
import { there } from './advance.ts'
import { UNAVAILABLE, done, type Environment } from './answers.ts'
import { landingOf } from './isolating.ts'
import type { StoreRead } from './store.ts'

export function createReading(env: Environment): Pick<Dispatching, 'show' | 'list'> {
  const { store } = env
  /** How the changes stand now, from the records of landing: they may have come in after the dispatch ended. */
  async function withLanding(dispatch: Dispatch): Promise<DispatchShown> {
    if (dispatch.isolation?.copies.kind !== 'laid' || dispatch.state === 'accepted') return dispatch
    const now = await landingOf(env.isolation?.() ?? null, dispatch).catch(() => null)
    return { ...dispatch, now: now ?? { kind: 'unread' } }
  }
  return {
    async show(ctx, id) {
      const blocked = await env.permit(ctx, 'read')
      if (blocked !== null) return blocked
      const known = await store.dispatch(ctx.tenant, id)
      if (known.kind !== 'read') return UNAVAILABLE
      if (known.value === null) return { kind: 'refused', reason: 'no-such-dispatch' }
      return done(await withLanding(known.value))
    },
    async list(ctx, query) {
      const blocked = await env.permit(ctx, 'read')
      if (blocked !== null) return blocked
      const read = await store.list(ctx.tenant, query)
      return read.kind === 'read' ? done(read.value) : UNAVAILABLE
    },
  }
}

async function each(
  found: StoreRead<readonly Dispatch[]>,
  step: (dispatch: Dispatch) => Promise<unknown>,
): Promise<'done' | 'unavailable'> {
  if (found.kind !== 'read') return 'unavailable'
  for (const item of found.value) await step(item).catch(() => undefined)
  return 'done'
}

const ARCHIVED: DispatchEvent = { kind: 'dispatcher-archived' }
const CALL_STOPPED: DispatchEvent = { kind: 'withdraw', by: 'call-stopped' }
const CALL_WITHDRAWN: DispatchEvent = { kind: 'withdraw', by: 'dispatcher' }

export function createReconciling(env: Environment): DispatchReconciling {
  const { store, sessions, clock, advance } = env
  const withdrawOpen = async (tenant: TenantId, item: Dispatch) => {
    await store.apply(tenant, { of: { id: item.id }, event: ARCHIVED, at: clock.now() })
    await advance(tenant, item.id)
  }
  const withdrawnBy = async (tenant: TenantId, { dispatcher }: Dispatch) => {
    const row = await sessions.row(tenant, dispatcher)
    if (row.kind !== 'read') return null
    return there(row.value) ? CALL_WITHDRAWN : ARCHIVED
  }
  return {
    advance,
    reconcile: async tenant =>
      each(await store.unfinished(tenant), item => advance(tenant, item.id)),
    dispatcherArchived: async (tenant, dispatcher) => {
      const states = ['accepted', 'started', 'reported'] as const
      const found = await store.list(tenant, { by: { dispatcher }, states })
      return each(found, item => withdrawOpen(tenant, item))
    },
    callClosed: async (tenant, call, how) => {
      const found = await store.unfinished(tenant)
      if (found.kind !== 'read') return 'unavailable'
      const dispatch = found.value.find(item => item.call === call)
      if (dispatch === undefined) return 'done'
      if (how === 'ended' || (how === 'stopped' && dispatch.mode !== 'workflow')) {
        await advance(tenant, dispatch.id).catch(() => undefined)
        return 'done'
      }
      const event = how === 'stopped' ? CALL_STOPPED : await withdrawnBy(tenant, dispatch)
      if (event === null) return 'unavailable'
      const of = { id: dispatch.id }
      const answer = await store.apply(tenant, { of, event, at: clock.now() })
      if (answer.kind !== 'committed') return 'unavailable'
      await advance(tenant, dispatch.id).catch(() => undefined)
      return 'done'
    },
  }
}
