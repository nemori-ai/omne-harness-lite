import type { Context } from '@deepseek-ai/cordis'
import type { ChangeFeed } from '@omne-harness/access-cordis-contract'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { providersFor } from '@omne-harness/im-cordis-contract/cordis'

export const platformsOf = (ctx: Context, tenant: string) =>
  providersFor((ctx.get(dynamisKey) as DynamisService).registry(), tenant)

/** Tells when a platform of this tenant came, went, or came in the place of another; nothing else on the registry is told. */
export function watchPlatforms(ctx: Context, tenant: string, changed: () => void): () => void {
  const now = () => platformsOf(ctx, tenant).map(({ provider }) => provider)
  let last = now()
  return ctx.on('dynamis-cordis/changed', () => {
    const next = now()
    if (next.length === last.length && next.every((each, at) => each === last[at])) return
    last = next
    changed()
  })
}

/** Whoever looks at the page hears of a platform that came or went too: one that was just installed is there to be linked, though no account is yet. */
export const seenOn = (ctx: Context, changes: ChangeFeed): Pick<ChangeFeed, 'subscribe'> => ({
  subscribe(tenant, thing, listener) {
    const stops = [
      changes.subscribe(tenant, thing, listener),
      watchPlatforms(ctx, tenant, () => listener.changed()),
    ]
    return () => stops.forEach(stop => stop())
  },
})
