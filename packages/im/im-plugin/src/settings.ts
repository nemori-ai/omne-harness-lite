import {
  evaluateSettings,
  SettingDefinitionsSchema,
  type SettingDefinitions,
} from '@omne-harness/settings'

const WORK_AGENT_ITEM = 'work-agent'

export const imSettings: SettingDefinitions = SettingDefinitionsSchema.parse({
  providerId: 'im',
  definitionId: 'im',
  version: '1',
  groups: [
    {
      id: 'im',
      parentId: null,
      title: '公司 IM',
      description: '助理在公司 IM 里替你答同事时，怎样替他们干活。',
      order: 0,
    },
  ],
  items: [
    {
      id: WORK_AGENT_ITEM,
      groupId: 'im',
      category: 'preference',
      presentation: {
        title: '替同事干活用哪个 agent',
        description:
          '同事要一份东西、你点头之后，另起一段对话去做，用的就是这里写的 agent。写它的名字；找不到这个名字时用 work，work 也没有时用新对话默认的那个。',
        impact: '下一份活起用新值；正在做的不换。',
        clear: '回到 work。',
        adoption: 'next-read',
      },
      valueSchema: { type: 'string', minLength: 1, maxLength: 64 },
      default: { kind: 'value', value: 'work' },
      merge: 'override',
      sensitivity: 'ordinary',
    },
  ],
})

/** The agent a settings read names. Null: the read carries none. */
export function workAgentOf(basis: unknown): string | null {
  const views = (basis as { views?: unknown } | null | undefined)?.views
  const [view] = (Array.isArray(views) ? views : []) as readonly Readonly<{
    definition: unknown
    state?: { sources: unknown }
  }>[]
  const evaluated = evaluateSettings({
    definition: view?.definition,
    sources: view?.state?.sources,
  })
  if (evaluated.kind !== 'complete') return null
  const entry = evaluated.entries.find(({ itemId }) => itemId === WORK_AGENT_ITEM)
  const value = entry?.value.kind === 'value' ? entry.value.value : undefined
  return typeof value === 'string' ? value : null
}
