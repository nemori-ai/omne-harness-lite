import { SettingDefinitionsSchema, type SettingDefinitions } from '@omne-harness/settings'
import { numberIn } from './setting-view.ts'

const ITEM = 'within'
export const DEFAULT_MENTION_SEARCH_MS = 1_000

export const workspaceMentionSearchSettings: SettingDefinitions = SettingDefinitionsSchema.parse({
  providerId: 'workspace',
  definitionId: 'mention-search',
  version: '1',
  groups: [
    {
      id: 'mention-search',
      parentId: null,
      title: '用 @ 找工作区里的东西',
      description: '在输入框里打 @ 时，在挂着的工作区里按名字找文件与目录。',
      order: 0,
    },
  ],
  items: [
    {
      id: ITEM,
      groupId: 'mention-search',
      category: 'placement-identity',
      presentation: {
        title: '一次找多久',
        unit: '毫秒',
        description: '到了这么久还没找完，就先给已经找到的，写明还有更多。',
        impact: '调短了，很大的工作区头一次找时，先看到的会少一些。',
        clear: '回到默认：1000 毫秒。',
        adoption: 'next-read',
      },
      valueSchema: { type: 'integer', minimum: 100, maximum: 2_000 },
      default: { kind: 'value', value: DEFAULT_MENTION_SEARCH_MS },
      merge: 'override',
      sensitivity: 'ordinary',
    },
  ],
})

/** How long one search may take as a settings read says. Null: the read does not carry a value of it. */
export const mentionSearchMsOf = (basis: unknown): number | null => numberIn(basis, ITEM)
