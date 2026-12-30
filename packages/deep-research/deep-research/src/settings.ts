import { SettingDefinitionsSchema, type SettingDefinitions } from '@omne-harness/settings'
import type { SettingName } from '@omne-harness/session-contract'

export const RESEARCHER = 'deep-research'

export const WEB_PAGE = {
  providerId: 'deep-research',
  definitionId: 'report',
  itemId: 'web-page',
} as const satisfies SettingName

/** On by default. A person turns it off for one conversation or for all of them; it is for the sessions they lead with the researcher. */
export const reportSettings: SettingDefinitions = SettingDefinitionsSchema.parse({
  providerId: WEB_PAGE.providerId,
  definitionId: WEB_PAGE.definitionId,
  version: '1',
  groups: [
    {
      id: 'report',
      parentId: null,
      title: '深度调研',
      description: '用调研 agent（deep-research）开的对话，怎样交付结果。',
      order: 0,
    },
  ],
  items: [
    {
      id: WEB_PAGE.itemId,
      groupId: 'report',
      category: 'preference',
      presentation: {
        title: '网页报告',
        description:
          '调研报告写完之后，再单独设计成一份图文并茂、可以交互的网页。关上之后只交 Markdown 文件。',
        impact: '下一轮起生效；已经在做的网页不停。关上时，你在对话里开口要，它照样会做。',
        clear: '回到上一层的取值；都没有设过时是打开。',
        adoption: 'next-boundary',
        opening:
          '调研报告会另外设计成一份可视化网页。设计网页要多花一笔钱，常见是一到几美元；介意的话可以关上，只交 Markdown 文件。',
      },
      valueSchema: { type: 'boolean' },
      default: { kind: 'value', value: true },
      merge: 'override',
      sensitivity: 'ordinary',
      perSession: true,
      sessionsOf: [RESEARCHER],
    },
  ],
})
