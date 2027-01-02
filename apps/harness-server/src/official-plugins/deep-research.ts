import type { Context } from '@deepseek-ai/cordis'
import { namedExtensionsOf } from '@omne-harness/agent-contract'
import {
  deepResearch as plugin,
  type ResearchHost,
} from '@omne-harness/deep-research-plugin/cordis'
import { settingItem, type SessionId } from '@omne-harness/session-contract'
import { sessionWorkReaderOf } from '../entry/tool-requests.ts'
import { sessionSettings } from '../rows/session-access/session-settings.ts'
import { sessionWorkOf } from '../rows/tool-runtime/session-work.ts'

const host: ResearchHost = {
  async isNamedBy(ctx, given, extension) {
    const { principal } = given as Readonly<{ principal?: unknown }>
    const caller = sessionWorkOf(principal)
    if (caller === undefined) return false
    const { tenant } = caller.principal
    const session = caller.session as SessionId
    const read = await sessionWorkReaderOf(ctx)({ principal, tenant, session })
    if (read === undefined || !('ok' in read)) return false
    const named = namedExtensionsOf(read.ok.definition.adopted)
    return named.some(({ capability }) => capability.name === extension)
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
