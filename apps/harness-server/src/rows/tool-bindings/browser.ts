import type { Context } from '@deepseek-ai/cordis'
import { browserTabWhere } from '@omne-harness/execution-environment-host-local'
import type { TenantId } from '@omne-harness/legal-identity'
import {
  encodeToolInvocationRef,
  type FixedToolRequest,
  type ToolCallId,
} from '@omne-harness/tool-contract'
import {
  decodeToolInvocationRef,
  type ToolExecutionScope,
} from '@omne-harness/tool-contract/provider'
import { toolRuntimeKey } from '@omne-harness/tool-cordis-contract/cordis'
import { attachBrowserHandoff, attachBrowserReleaseSource } from '@omne-harness/tool-definitions'
import { invocationSourceIdentities } from '@omne-harness/tool-host-local'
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

/** A Browser call's token is its own reference; the card of a hand-off waits while that call still holds. */
export function attachReleaseBrowserHandoff(
  ctx: Context,
  input: Readonly<{
    principal: unknown
    tenant: TenantId
    call: ToolCallId
    request: FixedToolRequest
  }>,
  scope: ToolExecutionScope,
): ToolExecutionScope {
  const { admission } = invocationSourceIdentities(input.tenant, input.request.consumer)
  const token = encodeToolInvocationRef({ tenant: input.tenant, call: input.call, admission })
  if ('failure' in token) return scope
  return attachBrowserHandoff(scope, {
    token: token.ok,
    async cardWaits(text) {
      const reference = decodeToolInvocationRef(text)
      const runtime = ctx.get(toolRuntimeKey, false)
      if (runtime === undefined || 'failure' in reference) return 'unknown'
      const contact = await runtime.queries
        .contact({ principal: input.principal, tenant: input.tenant, reference: reference.ok })
        .catch(() => undefined)
      if (contact === undefined || 'failure' in contact) return 'unknown'
      return contact.ok.kind === 'holding'
        ? 'yes'
        : contact.ok.kind === 'unknown'
          ? 'unknown'
          : 'no'
    },
  })
}
