import { SettingDefinitionsSchema, type SettingDefinitions } from '@omne-harness/settings'

const SECONDS = 3
const [LEAST, MOST] = [1, 60]
const ITEM = 'seconds'

export const DEFAULT_BEFORE_STEP_MS = SECONDS * 1_000

export const workspaceBeforeStepSettings: SettingDefinitions = SettingDefinitionsSchema.parse({
  providerId: 'workspace',
  definitionId: 'before-step',
  version: '1',
  groups: [
    {
      id: 'before-step',
      parentId: null,
      title: '每一步之前看一眼工作区',
      description:
        'agent 开始每一步之前，先看它碰过的文件有没有被别人改过；做完一件事收尾之前再看一次。',
      order: 0,
    },
  ],
  items: [
    {
      id: ITEM,
      groupId: 'before-step',
      category: 'placement-identity',
      presentation: {
        title: '最多等几秒',
        unit: '秒',
        description: '平时只要几毫秒。到了时间还没看完，agent 照常往下走，下一步之前再看。',
        impact: '调小了，工作区慢的时候 agent 会晚一步才知道别人改了什么。',
        clear: '回到默认：3 秒。',
        adoption: 'next-read',
      },
      valueSchema: { type: 'integer', minimum: LEAST, maximum: MOST },
      default: { kind: 'value', value: SECONDS },
      merge: 'override',
      sensitivity: 'ordinary',
    },
  ],
})

/** How long a step waits for the workspace, by what a tenant set. Null: that is no value of it. */
export function beforeStepMsIn(set: Readonly<Record<string, unknown>>): number | null {
  const value = set[ITEM] ?? SECONDS
  return typeof value === 'number' && Number.isInteger(value) && value >= LEAST && value <= MOST
    ? value * 1_000
    : null
}
