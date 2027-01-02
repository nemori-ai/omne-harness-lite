import type { Context } from '@deepseek-ai/cordis'
import { canonicalText } from '@omne-harness/authorization'
import {
  ACTION_REVIEWER_POINT,
  actionReviewerKey,
} from '@omne-harness/authorization-cordis-contract/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SessionInquiryView } from '@omne-harness/session-adapters'
import { sessionInquiryBinding } from '@omne-harness/session-adapters/cordis'
import type { SessionId } from '@omne-harness/session-contract'
import { listingOf } from '../../entry/official-listing.ts'
import { tenantPermissionDeclarations } from '../../entry/permission-declarations.ts'
import { currentToolPermissionKey } from '../governance/current-permission-service.ts'
import { tenantAssetSettingsKey } from '../governance/tenant-settings-service.ts'
import { publishedViewPortsOf, readPublishedView } from '../session-ad03/published-view.ts'
import { sessionWorkOf } from '../tool-runtime/session-work.ts'
import { createDispatcherGrant, dispatcherSideOf } from './dispatcher-side.ts'
import { createLetThrough, letThroughPortsOf } from './let-through.ts'
import { passMemory } from './pass-memory.ts'
import {
  createCurrentToolPermission,
  type ToolPermissionAction,
} from './current-tool-permission.ts'

const tenantText = (tenant: TenantId) => {
  const encoded = tenantCodec.encode(tenant)
  return encoded.ok ? encoded.value : null
}
// One judging pass reads the session's inquiry policy once; a new pass reads it again.
export function inquiryOncePerPass(
  read: (input: ToolPermissionAction) => Promise<SessionInquiryView | null>,
) {
  const once = passMemory<SessionInquiryView | null>()
  return (input: ToolPermissionAction) => {
    const pass = input.origin.kind === 'agent-action' ? input.origin.pass : undefined
    const who = sessionWorkOf(input.principal, input.tenant)
    const key =
      pass === undefined
        ? undefined
        : canonicalText([tenantText(input.tenant), who?.session ?? null, pass])
    return once(key, () => read(input))
  }
}

async function inquiryOf(ctx: Context, input: ToolPermissionAction) {
  const who = sessionWorkOf(input.principal, input.tenant)
  if (who === undefined) return null
  const ports = publishedViewPortsOf(ctx)
  if (ports === null) return null
  const read = await readPublishedView(
    ports,
    {
      principal: input.principal,
      tenant: input.tenant,
      session: who.session as SessionId,
    },
    sessionInquiryBinding,
  )
  return 'ok' in read ? read.ok : null
}

export function currentPermissionOf(ctx: Context) {
  const above = dispatcherSideOf(ctx, () => publishedViewPortsOf(ctx)?.work)
  return createCurrentToolPermission({
    dispatcherGrant: createDispatcherGrant(above),
    letThrough: createLetThrough(letThroughPortsOf(ctx, above.principal)),
    declarations: tenant => tenantPermissionDeclarations(ctx, tenant),
    declarationState: async input =>
      (await ctx.get(currentToolPermissionKey)?.declarationState(input)) ?? { kind: 'unreadable' },
    async isUnsettled({ tenant, capability }) {
      const rows = await ctx.get(tenantAssetSettingsKey, false)?.rows({ tenant, asset: capability })
      return Array.isArray(rows) && rows.some(({ kind }) => kind === 'unsettled')
    },
    source: () => ctx.get(currentToolPermissionKey),
    inquiry: inquiryOncePerPass(input => inquiryOf(ctx, input)),
    hasReviewer: () =>
      listingOf(ctx).keysAt(ACTION_REVIEWER_POINT).length > 0 ||
      ctx.get(actionReviewerKey, false)?.current() != null,
  })
}
