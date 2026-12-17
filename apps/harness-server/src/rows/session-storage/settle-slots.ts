import type { Context } from '@deepseek-ai/cordis'
import { localityKey, type BodyHandle, type Locality } from '../../locality/index.ts'

export const SESSION_SETTLE_TOPIC = 'session-storage.settle'

type Asking = Readonly<{ slot: string }>
type Told = Readonly<{ settled: true }>
type Held = Readonly<{ body: BodyHandle<Asking, Told>; locality: Locality }>

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null

const toldOf = (answer: unknown): Told | undefined =>
  isRecord(answer) && answer['settled'] === true ? { settled: true } : undefined

/** Writes what every process still holds in its directory projector of a tenant, so a read that follows never sees
 *  heads behind the log. This process answers for its own slot. */
export function settleOnSlots(ctx: Context, flush: () => Promise<void>): () => Promise<void> {
  let held: Held | undefined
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
      const mine: Held = { body, locality }
      held = mine
      return () => {
        if (held === mine) held = undefined
        body.withdraw()
      }
    }, 'session-storage.settle-slots')
  })
  return async () => {
    const now = held
    const self = now?.locality.selfSlot()
    if (now === undefined || self === undefined) return flush()
    const others = now.locality.slots().filter(slot => slot !== self)
    await Promise.all([flush(), ...others.map(slot => now.body.ask({ slot }))])
  }
}
