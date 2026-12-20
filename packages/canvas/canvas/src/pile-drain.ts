import type { CanvasPileChanges, PileEvent, TenantId } from '@omne-harness/canvas-contract'
import type { CanvasStore } from './store.ts'

export type PileDrain = Readonly<{
  /** Tells the tenant's pending events in their order; it stops at the first one still owed. */
  drain(tenant: TenantId): Promise<void>
}>

const PAGE = 100

async function tell(port: CanvasPileChanges, tenant: TenantId, event: PileEvent) {
  try {
    return (await port.told(tenant, event)).kind
  } catch {
    return 'unknown'
  }
}

/** One drain at a time per tenant; a drain asked for while one runs runs once more after it. */
export function createPileDrain(
  store: Pick<CanvasStore, 'pendingPileEvents' | 'settlePileEvents'>,
  port: CanvasPileChanges,
): PileDrain {
  const running = new Map<TenantId, Promise<void>>()
  const again = new Set<TenantId>()

  /** True when every event read was settled and a full page was read: there may be more. */
  async function page(tenant: TenantId): Promise<boolean> {
    const read = await store.pendingPileEvents(tenant, PAGE)
    if (read.kind !== 'read') return false
    const settled: PileEvent[] = []
    let owed = false
    for (const event of read.value) {
      const answer = await tell(port, tenant, event)
      if (answer !== 'taken' && answer !== 'refused') {
        owed = true
        break
      }
      settled.push(event)
    }
    if (settled.length > 0) {
      const events = settled.map(({ canvas, revision, pile }) => ({ canvas, revision, pile }))
      const answer = await store.settlePileEvents(tenant, { events })
      if (answer.kind !== 'committed') return false
    }
    return !owed && read.value.length === PAGE
  }

  async function run(tenant: TenantId): Promise<void> {
    do {
      again.delete(tenant)
      try {
        let more = true
        while (more) more = await page(tenant)
      } catch {
        again.delete(tenant)
        return
      }
    } while (again.has(tenant))
  }

  return {
    drain(tenant) {
      const current = running.get(tenant)
      if (current !== undefined) {
        again.add(tenant)
        return current
      }
      const started = run(tenant).finally(() => running.delete(tenant))
      running.set(tenant, started)
      return started
    },
  }
}
