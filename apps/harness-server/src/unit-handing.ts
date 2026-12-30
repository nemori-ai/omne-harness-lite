import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import { localityKey, type Locality } from './locality/index.ts'
import { announceToParent } from './parent-channel.ts'
import { unitKeyOf } from './unit-activity.ts'

type Unit = Readonly<{ tenant: string; session: string }>

const keyOf = (tenant: string, session: string): string => unitKeyOf(tenant.toLowerCase(), session)

export type Handing = Readonly<{
  /** Tells the daemon that a session was made here and waits for the word where it is driven. */
  tell(unit: string): void
  stays(): void
  after(ms: number, then: () => void): void
}>

/** What follows the first commit still reads the session for a moment, and a unit that is read does not leave. */
const TRIES = 16
const AGAIN_MS = 50
const WORD_MS = 10_000

/** Sessions the system makes in the process of whoever asked for them, and the daemon places: made, written and kept
 *  here, driven by nobody until the daemon says that they stay or has them leave for the process that runs least. */
export class UnitHanding {
  readonly #going = new Map<string, () => void>()

  going({ tenant, session }: Unit): boolean {
    return this.#going.has(keyOf(tenant, session))
  }

  async made<T extends object>(
    unit: Unit,
    { tell, stays, after }: Handing,
    make: () => Promise<T>,
  ): Promise<T> {
    const key = keyOf(unit.tenant, unit.session)
    this.#going.set(key, stays)
    let made = false
    try {
      const answer = await make()
      made = 'ok' in answer
      return answer
    } finally {
      if (made) {
        tell(key)
        after(WORD_MS, () => this.stays(unit))
        // Whoever took it up meanwhile was turned away: it may stand made by another process, and handed over here.
      } else this.stays(unit)
    }
  }

  stays(unit: Unit): void {
    const key = keyOf(unit.tenant, unit.session)
    const stays = this.#going.get(key)
    this.#going.delete(key)
    stays?.()
  }

  /** The daemon asks a session to leave; one that is on its way is asked again while something still reads it. */
  async leaves(
    unit: Unit,
    leaveNow: (unit: Unit) => Promise<boolean>,
    pause: (ms: number) => Promise<unknown> = ms => new Promise(done => setTimeout(done, ms)),
  ): Promise<boolean> {
    for (let left = this.going(unit) ? TRIES : 1; ; left -= 1) {
      const gone = await leaveNow(unit)
      if (gone) this.#going.delete(keyOf(unit.tenant, unit.session))
      if (gone || left === 1) return gone
      await pause(AGAIN_MS)
    }
  }
}

export const unitHanding = new UnitHanding()

/** Makes a session of the system where the daemon says: here and now when this process is the only worker. */
export function madeForPlacing<T extends object>(
  ctx: Context,
  { tenant, session }: Readonly<{ tenant: TenantId; session: SessionId }>,
  make: () => Promise<T>,
): Promise<T> {
  const text = tenantCodec.encode(tenant)
  const locality = ctx.get(localityKey, false) as Locality | undefined
  const alone = process.send === undefined || (locality?.workers() ?? 1) < 2
  if (alone || !text.ok) return make()
  const handing: Handing = {
    tell: unit => announceToParent({ announce: 'made', unit }),
    stays: () => void ctx.parallel('session-cordis-contract/taken-up', tenant, session),
    after: (ms, then) => void setTimeout(then, ms).unref(),
  }
  return unitHanding.made({ tenant: text.value, session }, handing, make)
}
