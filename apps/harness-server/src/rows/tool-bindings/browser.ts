import type { Context } from '@deepseek-ai/cordis'
import { browserTabWhere } from '@omne-harness/execution-environment-host-local'
import type { TenantId } from '@omne-harness/legal-identity'
import { attachBrowserReleaseSource } from '@omne-harness/tool-definitions'
import { hostBrowserSeat } from '../execution-host/browser.ts'

/** The release of an action on a page reads the site of its tab and its elements at the holder of the tenant. */
export function attachReleaseBrowser(
  ctx: Context,
  input: Readonly<{ tenant: TenantId; name: string; signal: AbortSignal }>,
): () => void {
  if (input.name !== 'Browser') return () => undefined
  return attachBrowserReleaseSource(input.signal, async ({ tenant, tab, refs }) => {
    const seat = hostBrowserSeat(ctx)
    return seat === undefined ? undefined : browserTabWhere(seat, tenant, tab, refs)
  })
}
