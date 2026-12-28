import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import { localityKey, type Locality } from './locality/index.ts'
import { announceToParent } from './parent-channel.ts'
import { unitKeyOf } from './unit-activity.ts'
import { unitGateOf } from './unit-gate.ts'

type Unit = Readonly<{ tenant: string; session: string }>

export type Handing = Readonly<{
  leaveNow(unit: Unit): Promise<boolean>
  tell(unit: string): void
  stays(): void
  after(ms: number): Promise<unknown>
}>

/** What follows the first commit of a session still reads it for a moment, and a unit that is read does not leave. */
const TRIES = 20
const AGAIN_MS = 50

/** Sessions the system makes in the process of whoever asked for them, and gives to the daemon to place: made and
 *  written here, driven by the process that runs least. Between the two nothing here starts their work. */
export class UnitHanding {
  readonly #going = new Set<string>()

  going({ tenant, session }: Unit): boolean {
    return this.#going.has(unitKeyOf(tenant, session))
  }

  /** Makes a session, then lets it go with its first input still waiting. One that cannot leave stays and starts here;
   *  one whose fate is not known is left to whoever makes it again. */
  async made<T extends object>(unit: Unit, handing: Handing, make: () => Promise<T>): Promise<T> {
    const key = unitKeyOf(unit.tenant, unit.session)
    this.#going.add(key)
    let made = false
    try {
      const answer = await make()
      made = 'ok' in answer
      return answer
    } finally {
      if (made) void this.#leaves(unit, handing)
      else this.#going.delete(key)
    }
  }

  async #leaves(unit: Unit, { leaveNow, tell, stays, after }: Handing): Promise<void> {
    let gone = false
    for (let left = TRIES; left > 0 && !gone; left -= 1) {
      gone = await leaveNow(unit).catch(() => false)
      if (!gone) await after(AGAIN_MS)
    }
    this.#going.delete(unitKeyOf(unit.tenant, unit.session))
    if (gone) tell(`${unit.tenant.toLowerCase()}/${unit.session}`)
    else stays()
  }
}

export const unitHanding = new UnitHanding()

const toDaemon = (unit: string): void =>
  announceToParent({ announce: 'unheld', units: [unit], owners: {} })

/** Makes a session of the system where the daemon says: here and now when this process is the only worker. */
export function madeForPlacing<T extends object>(
  ctx: Context,
  { tenant, session }: Readonly<{ tenant: TenantId; session: SessionId }>,
  make: () => Promise<T>,
): Promise<T> {
  const text = tenantCodec.encode(tenant)
  const gate = unitGateOf(ctx)
  const locality = ctx.get(localityKey, false) as Locality | undefined
  const alone = process.send === undefined || (locality?.workers() ?? 1) < 2
  if (alone || !text.ok || gate === undefined) return make()
  const handing: Handing = {
    leaveNow: gate.leaveNow,
    tell: toDaemon,
    stays: () => void ctx.parallel('session-cordis-contract/taken-up', tenant, session),
    after: ms => new Promise(resolve => setTimeout(resolve, ms)),
  }
  return unitHanding.made({ tenant: text.value, session }, handing, make)
}
