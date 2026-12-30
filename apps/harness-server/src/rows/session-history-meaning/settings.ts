import { independentSettingsPlugin } from '@omne-harness/assets-cordis-contract/cordis'
import { SettingDefinitionsSchema, type SettingDefinitions } from '@omne-harness/settings'

export const BY_MEANING = 'by-meaning'

export const historyMeaningSettings: SettingDefinitions = SettingDefinitionsSchema.parse({
  providerId: 'session',
  definitionId: 'history-search',
  version: '1',
  groups: [
    {
      id: 'history-search',
      parentId: null,
      title: '搜历史',
      description: '在说过的话里找东西。',
      order: 0,
    },
  ],
  items: [
    {
      id: BY_MEANING,
      groupId: 'history-search',
      category: 'preference',
      presentation: {
        title: '按意思找',
        description:
          '搜历史本来按写下的字找。打开之后，再加上按意思找：说法不同、语言不同的，也更容易找到。算都在本机算，对话内容不会因此发出去。',
        impact:
          '打开之后，下一次搜历史或说话时开始：先下载一个约 76 MB 的小模型，再在后台慢慢读一遍以前的对话；没读完也照常能搜。关掉就只按写下的字找，算好的东西随后删掉，模型留着，再打开不用重下。',
        clear: '回到上一层的取值；都没有设过时是关着的。',
        adoption: 'next-read',
        experiment: {
          consequence:
            '搜的时候和刚打开的那一阵，多占一百多 MB 内存；对话多时，硬盘上多占十几 MB。电脑旧、内存紧时不建议打开。',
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

export const historyMeaningSettingsPlugin = independentSettingsPlugin(
  'session-history-meaning-settings',
  historyMeaningSettings,
)
