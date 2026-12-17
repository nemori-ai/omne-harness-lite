import type { Context } from '@deepseek-ai/cordis'
import { localityKey, type Asked, type BodyHandle, type Locality } from '../../locality/index.ts'

export const SESSION_SETTLE_TOPIC = 'session-storage.settle'

type Asking = Readonly<{ slot: string }>
type Told = Readonly<{ settled: true }>

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null

const toldOf = (answer: unknown): Told | undefined =>
  isRecord(answer) && answer['settled'] === true ? { settled: true } : undefined

/** Writes what every process still holds in its directory projector of a tenant, so a read that follows never sees
 *  heads behind the log. This process answers for its own slot. */
export function settleOnSlots(ctx: Context, flush: () => Promise<void>): () => Promise<void> {
  const held: { body: BodyHandle<Asking, Told> | undefined; locality: Locality | undefined } = {
    body: undefined,
    locality: undefined,
  }
  ctx.inject([localityKey], function sessionStorageSettleSlots(child) {
    const locality = child.get(localityKey) as Locality
    if (locality.selfSlot() === undefined) return
    child.effect(() => {
      const body = locality.body<Asking, Told>(
        SESSION_SETTLE_TOPIC,
        asking => ({ kind: 'slot', slot: asking.slot }),
        {
          async answer() {
            await flush()
            return { settled: true }
          },
          unpackAsking: raw =>
            isRecord(raw) && typeof raw['slot'] === 'string' ? { slot: raw['slot'] } : undefined,
          read: toldOf,
          drop: () => undefined,
        },
      )
      Object.assign(held, { body, locality })
      return () => {
        if (held.body === body) Object.assign(held, { body: undefined, locality: undefined })
        body.withdraw()
      }
    }, 'session-storage.settle-slots')
  })
  return async () => {
    const local = flush()
    const { body, locality } = held
    const self = locality?.selfSlot()
    if (body === undefined || locality === undefined || self === undefined) {
      await local
      return
    }
    const others = locality.slots().filter(slot => slot !== self)
    const asked: Promise<Asked<Told> | undefined>[] = others.map(slot =>
      body.ask({ slot }).catch(() => undefined),
    )
    await Promise.all([local, ...asked])
  }
}
