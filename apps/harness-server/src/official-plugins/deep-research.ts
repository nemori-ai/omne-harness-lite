import type { Context } from '@deepseek-ai/cordis'
import {
  deepResearch as plugin,
  type ResearchHost,
} from '@omne-harness/deep-research-plugin/cordis'
import { settingItem } from '@omne-harness/session-contract'
import { sessionSettings } from '../rows/session-access/session-settings.ts'

const host: ResearchHost = {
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
