import type { Context, Plugin } from '@deepseek-ai/cordis'
import { createOthersChanged } from '@omne-harness/session-adapters'
import type { SessionId } from '@omne-harness/session-contract'
import { defineRow } from '../../row.ts'
import { SYSTEM_EXTENSIONS_KEY, type SystemExtensionsRegistry } from '../system-extensions/index.ts'
import { sessionWorkOf } from '../tool-runtime/session-work.ts'
import { BEFORE_END, beforeEnd } from './before-end.ts'
import { othersChangedPorts } from './ports.ts'
import { SessionOthersChanged, sessionOthersChangedKey } from './service.ts'

const plugin: Plugin.Object = {
  name: 'session-others-changed',
  inject: [SYSTEM_EXTENSIONS_KEY],
  apply(ctx: Context) {
    const { bringIn } = createOthersChanged(othersChangedPorts(ctx))
    const service = new SessionOthersChanged(
      ctx,
      async ({ principal, tenant, signal, before, within }) => {
        const session = sessionWorkOf(principal, tenant)?.session as SessionId | undefined
        return session === undefined
          ? 'not-asked'
          : bringIn({ principal, tenant, session }, signal, before, within)
      },
    )
    const registry = ctx.get(SYSTEM_EXTENSIONS_KEY) as SystemExtensionsRegistry
    for (const name of BEFORE_END) registry.contribute(beforeEnd(name, () => service.bringIn))
  },
}

/** The side of sessions that knows what others changed in their files: before each step the Agent host asks it, and twice before a round ends. */
export const sessionOthersChangedRow = defineRow({
  row: 'session-others-changed',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [sessionOthersChangedKey],
    injects: [SYSTEM_EXTENSIONS_KEY],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin,
})
