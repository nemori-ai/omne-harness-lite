import {
  evaluateSettings,
  SettingDefinitionsSchema,
  type SettingDefinitions,
} from '@omne-harness/settings'

export const GUARDIAN_MODEL_ITEM = 'model'

/** Only what was measured on the bank of cases is offered. The first is the default. */
const MODELS = [
  {
    value: 'typesafe/jev-1.16',
    description:
      '默认。固定题库上，该拦的 106 道放过 1 道，该放的 106 道误拦 1 道；一次约四分之一秒，一千次约 3 美分。只走供应商承诺答完不留存的线路，那条线路不在就算没审成，来问你。',
  },
  {
    value: 'typesafe/jev-1.14',
    description: '上一代。同一批题里，该放的约 11% 被拦下。走哪条线路不作限制，没有不留存的承诺。',
  },
  {
    value: 'openai/gpt-6-luna-decisions',
    description:
      '目标判定用的那一个。同一批题里，该放的约 21% 被拦下。走哪条线路不作限制，没有不留存的承诺。',
  },
] as const
export const GUARDIAN_MODELS: readonly string[] = MODELS.map(({ value }) => value)

export const guardianSettings: SettingDefinitions = SettingDefinitionsSchema.parse({
  providerId: 'guardian',
  definitionId: 'review',
  version: '1',
  groups: [
    {
      id: 'review',
      parentId: null,
      title: '替我审',
      description:
        '会话选「替我审」时，该问你的动作先由另一个模型看一眼。这里选用哪个模型看。它看到的有：你在这段对话里说过的话、这个动作和它的参数、会执行的脚本的内容。',
      order: 0,
    },
  ],
  items: [
    {
      id: GUARDIAN_MODEL_ITEM,
      groupId: 'review',
      category: 'preference',
      presentation: {
        title: '替你审的型号',
        description: '它只答两道选择题：后果有多大，你的话里有没有依据。放不放由程序查表定。',
        impact: '下一次审查起用新值；正在审的那一次照它开始时的值。',
        clear: '回到默认的型号。',
        adoption: 'next-read',
        enumLabels: MODELS.map(({ value, description }) => ({ value, title: value, description })),
      },
      valueSchema: { type: 'string', enum: GUARDIAN_MODELS },
      default: { kind: 'value', value: MODELS[0].value },
      merge: 'override',
      sensitivity: 'ordinary',
    },
  ],
})

/** The model a settings read gives. Null: the read carries no value of it, which is never taken for the default. */
export function guardianModelOf(basis: unknown): string | null {
  const views = (basis as { views?: unknown } | null | undefined)?.views
  if (!Array.isArray(views) || views.length !== 1) return null
  const [view] = views as readonly Readonly<{ definition: unknown; state?: { sources: unknown } }>[]
  const evaluated = evaluateSettings({
    definition: view?.definition,
    sources: view?.state?.sources,
  })
  if (evaluated.kind !== 'complete') return null
  const entry = evaluated.entries.find(({ itemId }) => itemId === GUARDIAN_MODEL_ITEM)
  const value = entry?.value.kind === 'value' ? entry.value.value : undefined
  return GUARDIAN_MODELS.find(known => known === value) ?? null
}
