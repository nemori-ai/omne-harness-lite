import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { localityKey, type Locality } from './locality/index.ts'
import { announceToParent } from './parent-channel.ts'
import { unitKeyOf } from './unit-activity.ts'
import { unitGateOf } from './unit-gate.ts'

type Unit = Readonly<{ tenant: string; session: string }>

export type Handing = Readonly<{
  leaveNow(unit: Unit): Promise<boolean>
  tell(unit: string): void
}>

/** Sessions the system makes in the process of whoever asked for them, and gives to the daemon to place: made and
 *  written here, driven by the process that runs least. Between the two nothing here starts their work. */
export class UnitHanding {
  readonly #going = new Set<string>()

  going({ tenant, session }: Unit): boolean {
    return this.#going.has(unitKeyOf(tenant, session))
  }

  /** Makes a session, then lets it go with its first input still waiting. One that cannot leave stays and starts here;
   *  one whose fate is not known is left to whoever makes it again. */
  async made<T extends object>(
    unit: Unit,
    { leaveNow, tell }: Handing,
    make: () => Promise<T>,
  ): Promise<T> {
    const key = unitKeyOf(unit.tenant, unit.session)
    this.#going.add(key)
    let gone = false
    try {
      const answer = await make()
      gone = 'ok' in answer && (await leaveNow(unit).catch(() => false))
      return answer
    } finally {
      this.#going.delete(key)
      if (gone) tell(`${unit.tenant.toLowerCase()}/${unit.session}`)
    }
  }
}

export const unitHanding = new UnitHanding()

const toDaemon = (unit: string): void =>
  announceToParent({ announce: 'unheld', units: [unit], owners: {} })

/** Makes a session of the system where the daemon says: here and now when this process is the only worker. */
export function madeForPlacing<T extends object>(
  ctx: Context,
  { tenant, session }: Readonly<{ tenant: TenantId; session: string }>,
  make: () => Promise<T>,
): Promise<T> {
  const text = tenantCodec.encode(tenant)
  const gate = unitGateOf(ctx)
  const locality = ctx.get(localityKey, false) as Locality | undefined
  const alone = process.send === undefined || (locality?.workers() ?? 1) < 2
  if (alone || !text.ok || gate === undefined) return make()
  const handing = { leaveNow: gate.leaveNow, tell: toDaemon }
  return unitHanding.made({ tenant: text.value, session }, handing, make)
}
