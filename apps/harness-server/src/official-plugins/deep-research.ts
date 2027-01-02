import type { Context } from '@deepseek-ai/cordis'
import { namedExtensionsOf } from '@omne-harness/agent-contract'
import {
  deepResearch as plugin,
  type ResearchHost,
} from '@omne-harness/deep-research-plugin/cordis'
import { settingItem, type SessionId } from '@omne-harness/session-contract'
import { definitionMappingsKey } from '../rows/agent-adoptions/definition-mappings.ts'
import { superiorsFrom } from '../rows/agent-adoptions/lineage.ts'
import { sessionSettings } from '../rows/session-access/session-settings.ts'
import { sessionWorkOf } from '../rows/tool-runtime/session-work.ts'

const host: ResearchHost = {
  needs: [definitionMappingsKey],
  async isNamedBy(ctx, given, extension) {
    const { principal } = given as Readonly<{ principal?: unknown }>
    const caller = sessionWorkOf(principal)
    if (caller === undefined) return false
    const [own] =
      (await superiorsFrom(ctx, caller.principal.tenant, caller.session as SessionId)) ?? []
    if (own === undefined) return false
    return namedExtensionsOf(own.definition).some(({ capability }) => capability.name === extension)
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
