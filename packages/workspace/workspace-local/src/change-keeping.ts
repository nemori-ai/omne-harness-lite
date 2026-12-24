import {
  evaluateSettings,
  SettingDefinitionsSchema,
  type SettingDefinitions,
} from '@omne-harness/settings'
import { onlyView } from './setting-view.ts'

const DAY_MS = 24 * 60 * 60 * 1_000
const DAYS = 14
const ITEM = 'days'

export const DEFAULT_CHANGE_KEEP_MS = DAYS * DAY_MS

export const workspaceChangeKeepingSettings: SettingDefinitions = SettingDefinitionsSchema.parse({
  providerId: 'workspace',
  definitionId: 'change-keeping',
  version: '1',
  groups: [
    {
      id: 'change-keeping',
      parentId: null,
      title: '工作区的改动记录',
      description:
        '经 omne 改过工作区里的文件，会记下哪些文件、哪几行、谁改的。会话凭它知道别人改了什么。',
      order: 0,
    },
  ],
  items: [
    {
      id: ITEM,
      groupId: 'change-keeping',
      category: 'placement-identity',
      presentation: {
        title: '记录留几天',
        unit: '天',
        description: '从改的那一刻算起。共用一个工作区时，每一次改动照做它的那个账号的值。',
        impact: '只管之后记下的；已经记下的照当时的值到期。',
        clear: '回到默认：14 天。',
        adoption: 'next-read',
      },
      valueSchema: { type: 'integer', minimum: 1, maximum: 365 },
      default: { kind: 'value', value: DAYS },
      merge: 'override',
      sensitivity: 'ordinary',
    },
  ],
})

/** How long the changes are kept as a settings read says. Null: the read does not carry a value of it. */
export function changeKeepMsOf(basis: unknown): number | null {
  const view = onlyView(basis)
  if (view === null) return null
  const evaluated = evaluateSettings({ definition: view.definition, sources: view.state?.sources })
  if (evaluated.kind !== 'complete') return null
  const entry = evaluated.entries.find(item => item.itemId === ITEM)
  const days = entry?.value.kind === 'value' ? entry.value.value : undefined
  return typeof days === 'number' ? days * DAY_MS : null
}
