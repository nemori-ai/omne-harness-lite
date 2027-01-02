import type { Context } from '@deepseek-ai/cordis'
import {
  deepResearch as plugin,
  RESEARCHER,
  type ResearchHost,
} from '@omne-harness/deep-research-plugin/cordis'
import { settingItem, type SessionId } from '@omne-harness/session-contract'
import { sessionWorkReaderOf } from '../entry/tool-requests.ts'
import { sessionSettings } from '../rows/session-access/session-settings.ts'
import { sessionWorkOf } from '../rows/tool-runtime/session-work.ts'

const host: ResearchHost = {
  async isLed(ctx, given) {
    const { principal } = given as Readonly<{ principal?: unknown }>
    const caller = sessionWorkOf(principal)
    if (caller === undefined) return false
    const { tenant } = caller.principal
    const session = caller.session as SessionId
    const read = await sessionWorkReaderOf(ctx)({ principal, tenant, session })
    return read !== undefined && 'ok' in read && read.ok.definition.adopted.name === RESEARCHER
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
