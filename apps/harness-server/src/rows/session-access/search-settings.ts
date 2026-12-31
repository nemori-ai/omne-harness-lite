import { independentSettingsPlugin } from '@omne-harness/assets-cordis-contract/cordis'
import { SettingDefinitionsSchema, type SettingDefinitions } from '@omne-harness/settings'

export const REREAD = 'reread'

export const searchSettings: SettingDefinitions = SettingDefinitionsSchema.parse({
  providerId: 'session',
  definitionId: 'search-page',
  version: '1',
  groups: [
    {
      id: 'search-page',
      parentId: null,
      title: '搜索页',
      description: '在搜索页上找说过的话。',
      order: 0,
    },
  ],
  items: [
    {
      id: REREAD,
      groupId: 'search-page',
      category: 'preference',
      presentation: {
        title: '读一遍再排',
        description:
          '搜到之后，请一个专门排先后的模型把前 30 条读一遍，把最像你要找的排到最前面。先给出的结果照常先看，不用等它。',
        impact: '下一次在搜索页搜「最相关」时开始。agent 自己搜历史不受影响。',
        clear: '回到上一层的取值；都没有设过时是关着的。',
        adoption: 'next-read',
        experiment: {
          consequence:
            '这 30 条里命中处前后的一小段，会发给那个模型的供应商；不打开时，发出去的只有你写的那句话和几个语言名。每搜一次多等一秒左右，多花一点钱，记在你的账上。',
          owner: '会话领域',
          review: '0.2.0',
        },
      },
      valueSchema: { type: 'boolean' },
      default: { kind: 'value', value: false },
      merge: 'override',
      sensitivity: 'ordinary',
    },
  ],
})

export const searchSettingsPlugin = independentSettingsPlugin(
  'session-search-settings',
  searchSettings,
)
