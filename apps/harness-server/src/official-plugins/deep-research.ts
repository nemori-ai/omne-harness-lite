import type { Context } from '@deepseek-ai/cordis'
import {
  deepResearch as plugin,
  type ResearchHost,
} from '@omne-harness/deep-research-plugin/cordis'
import { principalVerifierKey } from '@omne-harness/identity/cordis'
import { settingItem, type SessionId } from '@omne-harness/session-contract'
import { sessionWorkReaderOf } from '../entry/tool-requests.ts'
import { sessionSettings } from '../rows/session-access/session-settings.ts'
import { verifySessionWork } from '../rows/tool-runtime/session-work.ts'

const host: ResearchHost = {
  needs: [principalVerifierKey],
  async workOf(ctx, given) {
    const { principal } = given as Readonly<{ principal?: unknown }>
    const caller = await verifySessionWork(ctx.get(principalVerifierKey, false), principal)
    if (caller.kind !== 'session') return undefined
    const { tenant } = caller.principal
    const session = caller.session as SessionId
    const read = await sessionWorkReaderOf(ctx)({ principal, tenant, session })
    if (read === undefined || 'failure' in read) return undefined
    const waiting = (read.ok.backgroundCalls ?? []).some(({ settled }) => settled === undefined)
    return { session, waiting }
  },
  async settingOf(ctx: Context, setting, { tenant }, work) {
    const { changes, definition, relation } = work
    const held = await sessionSettings(ctx).read(tenant, {
      ...(changes === undefined ? {} : { changes }),
      ...(relation === undefined ? {} : { relation }),
      definition,
    })
    if (held === undefined) return undefined
    const value = held.find(({ name }) => settingItem(name) === settingItem(setting))?.effective
      .value
    return value?.kind === 'set' ? value.value : null
  },
}

export const deepResearch = plugin(host)
