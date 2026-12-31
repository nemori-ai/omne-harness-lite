import {
  ACTION_REVIEWER_POINT,
  actionReviewerKey,
} from '@omne-harness/authorization-cordis-contract/cordis'
import { independentSettingsKey } from '@omne-harness/assets-cordis-contract'
import { INDEPENDENT_SETTINGS_POINT } from '@omne-harness/assets-cordis-contract/cordis'
import { guardianKey } from '@omne-harness/guardian-cordis-contract/cordis'
import { guardianSettings } from '@omne-harness/guardian-local'
import { officialPlugin, type OfficialPlugin } from '@omne-harness/plugin-official/cordis'
import { settingsKeyOf } from '@omne-harness/settings'
import { guardianConfigSchema } from './config.ts'
import { guardianCore } from './core.ts'
import { guardianDeclares } from './declares.ts'
import type { GuardianHost } from './host.ts'
import { actionReviewer } from './reviewer.ts'

export type { GuardianHost, RunsWhat, SessionAt } from './host.ts'

/** Where the code of a member is: every one of them is made by this module. */
const here = { module: 'dist/cordis.js', export: 'guardianPlugin' } as const

/** Reviews as one official Plugin: where a session chose to have its actions looked at, another model looks before a person is asked. */
export const guardianPlugin = (host: GuardianHost): OfficialPlugin =>
  officialPlugin({
    name: 'guardian',
    summary:
      'Reviews: another model looks at an action a person would have to decide, goes by what the person said, and lets through only what they would.',
    root: new URL('../', import.meta.url),
    needs: host.needs,
    declares: guardianDeclares,
    Config: guardianConfigSchema as never,
    inside: [guardianCore(host)],
    members: [
      {
        point: ACTION_REVIEWER_POINT,
        key: '',
        ...here,
        put: ctx => ctx.actionReviewer.put(actionReviewer(() => ctx.get(guardianKey, false))),
        needs: [actionReviewerKey, guardianKey],
      },
      {
        point: INDEPENDENT_SETTINGS_POINT,
        key: settingsKeyOf(guardianSettings),
        ...here,
        put: ctx => ctx.independentSettings.contribute(guardianSettings),
        needs: [independentSettingsKey],
      },
    ],
  })
