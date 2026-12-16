import type { Context } from '@deepseek-ai/cordis'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import type { SessionRef } from '@omne-harness/dispatch-contract'
import {
  dispatchReconcilingKey,
  dispatchingKey,
} from '@omne-harness/dispatch-cordis-contract/cordis'
import {
  createReportBridge,
  createReportWaits,
  dispatchReportWait,
} from '@omne-harness/dispatch-tool'
import { tenantIdSchema } from '@omne-harness/dispatch-contract'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { fail } from '@omne-harness/operation-result'
import type { ToolCallId } from '@omne-harness/tool-contract'
import { toolCommandsKey, toolInstanceHostKey } from '@omne-harness/tool-cordis-contract/cordis'
import { DISPATCH_PRINCIPAL_KEY } from '../../entry/dispatch-principal.ts'
import { defineRow } from '../../row.ts'
import { dispatchHolder } from '../dispatch/holder.ts'
import { mountDecisionRoute } from '../tool-runtime/decision-routes.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { createCallRead } from './call-waits.ts'
import { dispatchCallsOnSlots } from './slots.ts'

const OWNER = 'harness-server/dispatch-tool'
const UNAVAILABLE = { kind: 'unavailable' } as const
/** The registry is read as the system principal: no session is named. */
const NO_SESSION = 'system' as SessionRef

function bridgeOf(ctx: Context, system: unknown) {
  const textOf = (tenant: TenantId) => {
    const encoded = tenantCodec.encode(tenant)
    return encoded.ok ? tenantIdSchema.parse(encoded.value) : undefined
  }
  return createReportBridge({
    recoveryOf: async access =>
      ctx.get(toolCommandsKey)?.loadRecovery(access) ??
      fail({ kind: 'unavailable', dependency: OWNER, diagnostic: 'tool commands are absent' }),
    async dispatchOf(tenant, id) {
      const text = textOf(tenant)
      const dispatching = ctx.get(dispatchingKey)
      if (text === undefined || dispatching === undefined) return UNAVAILABLE
      const shown = await dispatching.show(
        { tenant: text, subject: system, session: NO_SESSION, asking: null },
        id,
      )
      if (shown.kind === 'done') return { kind: 'read', value: shown.value }
      return shown.kind === 'refused' && shown.reason === 'no-such-dispatch'
        ? { kind: 'read', value: null }
        : UNAVAILABLE
    },
    async callClosed(tenant, call, how) {
      const text = textOf(tenant)
      const reconciling = ctx.get(dispatchReconcilingKey)
      if (text === undefined || reconciling === undefined) return 'unavailable'
      return reconciling.callClosed(text, call, how).catch(() => 'unavailable' as const)
    },
  })
}

// The dispatching call lives in the slot that ran it: its waits are read and it is driven there.
function waitsOf(ctx: Context, system: unknown) {
  const local = {
    callOf: createCallRead({
      commands: () => ctx.get(toolCommandsKey),
      work: () => toolRuntimeHolder(ctx).workPrincipals(),
    }),
    async schedule(tenant: string, dispatch: { call: string }) {
      const legal = tenantCodec.parse(tenant)
      if (!legal.ok) return undefined
      return ctx
        .get(toolInstanceHostKey)
        ?.schedule({ tenant: legal.value, call: dispatch.call as ToolCallId })
    },
  }
  const across = dispatchCallsOnSlots(ctx, local, () => system)
  return createReportWaits({
    callOf: (tenant, dispatch) => across.callOf(tenant, dispatch),
    schedule: (tenant, dispatch) => across.schedule(tenant, dispatch),
  })
}

/** Dispatch's side that knows Tool: the bridge of the report wait, and the read of whether a wait took an outcome. */
export const dispatchToolRow = defineRow({
  row: 'dispatch-tool',
  implementation: 'real',
  swap: 'implementation',
  manifest: {
    provides: [],
    injects: [DISPATCH_PRINCIPAL_KEY, dynamisKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'body', phase: 'composition' },
  async body(ctx) {
    const holder = dispatchHolder(ctx)
    const bridge = bridgeOf(ctx, ctx.get(DISPATCH_PRINCIPAL_KEY) as unknown)
    const waits = waitsOf(ctx, ctx.get(DISPATCH_PRINCIPAL_KEY) as unknown)
    mountDecisionRoute(ctx, { contract: dispatchReportWait.adoption, bridge: () => bridge })
    holder.waits = waits
    return {
      async stop() {
        if (holder.waits === waits) holder.waits = null
        return { kind: 'settled' }
      },
    }
  },
})
