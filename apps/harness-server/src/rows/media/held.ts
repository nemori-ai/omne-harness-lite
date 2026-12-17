import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { principalIssuerKey, principalVerifierKey } from '@omne-harness/identity/cordis'
import type {
  ContentReference,
  InvalidReference,
  Preprocess,
  Representations,
} from '@omne-harness/media-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import {
  ABSENT,
  createTenantCalls,
  localityKey,
  type Asked,
  type BodyHandle,
  type Locality,
  type SlotAccess,
  type TenantCalls,
} from '../../locality/index.ts'

export const MEDIA_HELD_TOPIC = 'media.held'
export const MEDIA_STATE_TOPIC = 'media.held.state'
const POLL_MS = 100

type Op = 'ensure' | 'leave'
type Said = Outcome<Preprocess, InvalidReference>
type Reading = Readonly<{ tenant: string; ref: ContentReference }>

const failed = (reason: 'basis-unavailable' | 'outcome-unknown'): Said =>
  succeed({ kind: 'failed', reason })

/** A tenant's conversions are made by the process that holds the tenant: there the same medium asked for twice is
 *  converted once, its engines take their turns, and what is running or failed last is known. Other processes ask it. */
export function representationsAtHolder(local: Representations, ctx: Context): Representations {
  const held: {
    calls: TenantCalls<Op> | undefined
    state: BodyHandle<Reading, Said> | undefined
    locality: Locality | undefined
  } = { calls: undefined, state: undefined, locality: undefined }
  const leaving = new Map<string, AbortController>()
  const ops: Readonly<Record<Op, (input: SlotAccess) => Promise<unknown>>> = {
    async ensure(input) {
      const waiter = String(input['waiter'])
      const stop = new AbortController()
      leaving.set(waiter, stop)
      try {
        const access = { tenant: input.tenant, principal: input.principal }
        return await local.ensure({
          access,
          ref: input['ref'] as ContentReference,
          signal: stop.signal,
        })
      } finally {
        leaving.delete(waiter)
      }
    },
    async leave(input) {
      leaving.get(String(input['waiter']))?.abort()
      return { left: true }
    },
  }
  ctx.inject([localityKey], function mediaAtHolder(child) {
    const locality = child.get(localityKey) as Locality
    if (locality.selfSlot() === undefined) return
    child.effect(() => {
      const calls = createTenantCalls<Op>({
        locality,
        topic: MEDIA_HELD_TOPIC,
        verifier: () => child.get(principalVerifierKey, false) ?? undefined,
        issuer: () => child.get(principalIssuerKey, false) ?? undefined,
        ops,
      })
      const state = locality.body<Reading, Said>(
        MEDIA_STATE_TOPIC,
        asking => ({ kind: 'tenant', tenant: asking.tenant }),
        {
          async answer(asking) {
            const tenant = tenantCodec.parse(asking.tenant)
            if (!tenant.ok || !(await locality.ownsTenant(asking.tenant))) return ABSENT
            return local.read({ tenant: tenant.value, ref: asking.ref })
          },
          read: answer => answer as Said,
          drop: () => undefined,
        },
      )
      Object.assign(held, { calls, state, locality })
      return () => {
        if (held.calls === calls)
          Object.assign(held, { calls: undefined, state: undefined, locality: undefined })
        calls.withdraw()
        state.withdraw()
      }
    }, 'media.at-holder')
  })

  async function read(input: Parameters<Representations['read']>[0]): Promise<Said> {
    const { state } = held
    const tenant = tenantCodec.encode(input.tenant)
    if (state === undefined || !tenant.ok) return local.read(input)
    const asked = await state.ask({ tenant: tenant.value, ref: input.ref })
    if (asked.kind === 'answered') return asked.answer
    if (asked.kind === 'absent') return local.read(input)
    throw new Error('media: the holder of the tenant cannot be asked')
  }

  async function ensure(input: Parameters<Representations['ensure']>[0]): Promise<Said> {
    const { calls } = held
    if (calls === undefined) return local.ensure(input)
    if (input.signal.aborted) return succeed({ kind: 'failed', reason: 'cancelled' })
    const { tenant, principal } = input.access
    const waiter = randomUUID()
    const leave = (): void => void calls.call('leave', { principal, tenant, waiter })
    input.signal.addEventListener('abort', leave, { once: true })
    try {
      const asked: Asked<unknown> = await calls.call('ensure', {
        principal,
        tenant,
        ref: input.ref,
        waiter,
      })
      if (asked.kind === 'answered') return asked.answer as Said
      return failed(asked.kind === 'unknown' ? 'outcome-unknown' : 'basis-unavailable')
    } finally {
      input.signal.removeEventListener('abort', leave)
    }
  }

  return {
    ensure,
    read,
    async *watch(input) {
      if (held.calls === undefined) {
        yield* local.watch(input)
        return
      }
      const stop = new AbortController()
      const onAbort = (): void => stop.abort()
      input.signal.addEventListener('abort', onAbort, { once: true })
      let wake = Promise.withResolvers<void>()
      const woken = (): void => wake.resolve()
      let timer: ReturnType<typeof setTimeout> | undefined
      const tenant = tenantCodec.encode(input.tenant)
      // The holder hears its own changes; another process asks it again after a while.
      const holding = async () =>
        tenant.ok && (await held.locality?.ownsTenant(tenant.value)) === true
      let localEnded = false
      const localWatch = (async () => {
        try {
          for await (const _ of local.watch({ ...input, signal: stop.signal })) woken()
        } catch {
          // A watch that breaks is a watch that ended.
        }
        localEnded = true
        woken()
      })()
      try {
        let last: string | undefined
        while (!input.signal.aborted) {
          const now = await read(input)
          if ('failure' in now) return
          const text = JSON.stringify(now.ok)
          if (text !== last) {
            yield now.ok
            last = text
          }
          if (localEnded) return
          if (!(await holding())) timer = setTimeout(woken, POLL_MS)
          await wake.promise
          clearTimeout(timer)
          wake = Promise.withResolvers<void>()
        }
      } finally {
        clearTimeout(timer)
        input.signal.removeEventListener('abort', onAbort)
        stop.abort()
        await localWatch
      }
    },
  }
}
