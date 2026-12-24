import type { Context } from '@deepseek-ai/cordis'
import type { AgentNotices } from '@omne-harness/browser-access'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { OfferedBrowser } from './browser.ts'

/** What the row that knows sessions does when nobody touched a tab for the time the tenant set. */
export type LapseSide = Readonly<{
  notices: AgentNotices
  close: (tenant: TenantId, scope: string, token: string) => Promise<boolean>
}>

const sides = new WeakMap<Context, LapseSide>()

export function offerLapseSide(ctx: Context, side: LapseSide): void {
  ctx.effect(() => {
    sides.set(ctx.root, side)
    return () => {
      if (sides.get(ctx.root) === side) sides.delete(ctx.root)
    }
  }, 'browser-access.lapse')
}

/** With a card on the tab the call that waits for it is closed; without one the agent hears the tab is back. */
export function lapsedOf(ctx: Context): NonNullable<OfferedBrowser['lapsed']> {
  return async (text, { tab, scope, token, notice }, heard) => {
    const side = sides.get(ctx.root)
    const tenant = tenantCodec.parse(text)
    if (side === undefined || !tenant.ok) return false
    if (token !== null) return side.close(tenant.value, scope, token)
    if (notice === null) return true
    const told = { name: notice, scope, tab, of: 'returned' } as const
    const said = await side.notices.tell(tenant.value, told)
    if (said === 'not-told') return false
    heard(false)
    return true
  }
}
