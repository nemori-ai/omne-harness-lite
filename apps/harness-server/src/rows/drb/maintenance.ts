import type { Actor, DrbServices, TenantId } from '@omne-harness/drb-contract'
import type { DrbWrite } from '@omne-harness/drb-cordis-contract/cordis'
import { rested, type Next, type TimeSource } from '@omne-harness/time-source'

export const DRB_IDLE_CHECK = 'drb.idle-check'
export const DRB_SETTLE = 'drb.settle'
const IDLE: Actor = { kind: 'system', component: DRB_IDLE_CHECK }
const SETTLE: Actor = { kind: 'system', component: DRB_SETTLE }

export type MaintenancePorts = Readonly<{
  services(): DrbServices | undefined
  retryMs: number
  retryCapMs: number
  warn(message: string): void
}>

export type DrbMaintenance = Readonly<{
  open(tenant: TenantId): void
  /** A write of the DRB store may have landed for the tenant. The idle table is passed after the wait, not at once: it does not undo at once what someone just asked for. A pending row is retried after the wait too: whoever wrote it has just asked the kind, and the retry writes such rows itself. */
  written(tenant: TenantId, write?: DrbWrite): void
  /** Who uses the DRBs of the tenant may have changed, or one of its consumers turned busy: the idle table is passed after the wait. A busy consumer counts only while a DRB of the tenant sleeps; a short Run leaves the waking to the agent that names it. */
  users(tenant: TenantId, how: 'moved' | 'busy'): void
  stop(): void
}>

/** The writes after which a DRB may have to sleep or wake sooner than the last pass said. An operation or a note only moves the instant later. */
const MOVES_IDLE: readonly DrbWrite[] = ['create', 'adjust', 'sleep', 'close']

/** The two loops that keep the DRBs of each tenant: the idle table, and the settles not finished. Each tenant is passed at the start, one wait after something that may have made work, and at the instant its last pass named; a tenant with nothing left is not passed again. */
export function createDrbMaintenance(time: TimeSource, ports: MaintenancePorts): DrbMaintenance {
  const { retryMs, retryCapMs } = ports
  const waits = { retryMs, retryCapMs, background: true }
  const asleep = new Set<TenantId>()
  const settling = new Set<TenantId>()
  const wroteWhileSettling = new Set<TenantId>()
  const settleLater = new Map<TenantId, () => void>()
  const idleLater = new Map<TenantId, () => void>()
  const wakeLater = (waiting: Map<TenantId, () => void>, tenant: TenantId, wake: () => void) => {
    if (waiting.has(tenant)) return
    const fire = (): void => {
      waiting.delete(tenant)
      wake()
    }
    waiting.set(tenant, time.after(retryMs, fire, { background: true }))
  }

  const servicesNow = (): DrbServices => {
    const services = ports.services()
    if (services === undefined) throw new Error('DRB is not there now')
    return services
  }
  const warned = async (what: string, tenant: TenantId, round: () => Promise<Next>) => {
    try {
      return await round()
    } catch (error) {
      ports.warn(`${what} of ${tenant} did not finish: ${String(error)}`)
      throw error
    }
  }

  const idle = rested<TenantId>(
    time,
    tenant =>
      warned('the DRB idle pass', tenant, async () => {
        const answer = await servicesNow().close.idle({ tenant, principal: null }, IDLE)
        if (answer.kind !== 'done') throw new Error(answer.kind)
        const { unread, due } = answer.value
        if ((answer.value.asleep ?? 1) > 0) asleep.add(tenant)
        else asleep.delete(tenant)
        if (unread.length > 0) {
          const left = unread.map(({ drb, reason }) => `${drb} (${reason})`).join(', ')
          ports.warn(`the DRB idle pass of ${tenant} left as they were ${left}`)
          return { after: retryMs }
        }
        if (due === undefined) return { after: retryMs }
        return due === null ? 'rest' : { at: Date.parse(due) }
      }),
    waits,
  )

  const settle = rested<TenantId>(
    time,
    tenant =>
      warned('the DRB settle retry', tenant, async () => {
        settling.add(tenant)
        wroteWhileSettling.delete(tenant)
        try {
          const answer = await servicesNow().close.retry({ tenant, principal: null }, SETTLE)
          if (answer.kind !== 'done') throw new Error(answer.kind)
          const again = answer.value.left.length > 0 || wroteWhileSettling.has(tenant)
          return again ? { after: retryMs } : 'rest'
        } finally {
          settling.delete(tenant)
        }
      }),
    waits,
  )

  return {
    open(tenant) {
      idle.wake(tenant)
      settle.wake(tenant)
    },
    written(tenant, write) {
      if (write === undefined || MOVES_IDLE.includes(write))
        wakeLater(idleLater, tenant, () => idle.wake(tenant))
      if (write !== undefined && write !== 'pending') return
      if (settling.has(tenant)) wroteWhileSettling.add(tenant)
      else wakeLater(settleLater, tenant, () => settle.wake(tenant))
    },
    users(tenant, how) {
      if (how === 'moved' || asleep.has(tenant))
        wakeLater(idleLater, tenant, () => idle.wake(tenant))
    },
    stop() {
      idle.stop()
      settle.stop()
      for (const cancel of [...settleLater.values(), ...idleLater.values()]) cancel()
      settleLater.clear()
      idleLater.clear()
    },
  }
}
