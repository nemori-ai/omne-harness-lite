import { independentSettingsPlugin } from '@omne-harness/assets-cordis-contract/cordis'
import {
  HANDOFF_LIMIT,
  settingItem,
  threadSetting,
  type SettingName,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import {
  evaluateForSession,
  SettingDefinitionsSchema,
  type SettingDefinitions,
  type SettingSource,
} from '@omne-harness/settings'

const UNLIMITED = {
  providerId: 'session',
  definitionId: 'handoffs',
  itemId: 'unlimited',
} as const satisfies SettingName
export const unlimitedHandoffsItem = settingItem(UNLIMITED)

export const sessionHandoffSettings: SettingDefinitions = SettingDefinitionsSchema.parse({
  providerId: UNLIMITED.providerId,
  definitionId: UNLIMITED.definitionId,
  version: '1',
  groups: [
    {
      id: 'handoffs',
      parentId: null,
      title: '接续交接',
      description: '一段对话写满之后，怎样换一个会话接着做。',
      order: 0,
    },
  ],
  items: [
    {
      id: UNLIMITED.itemId,
      groupId: 'handoffs',
      category: 'preference',
      presentation: {
        title: '不限交接次数',
        description: `一段对话缺省至多交接 ${String(HANDOFF_LIMIT)} 次，之后只在同一个会话里压缩。打开之后不再有这个上限。`,
        impact: '到了上限的对话，下一次压缩时就可以再交接。关上之后，已经发生的交接不撤。',
        clear: '回到上一层的取值；都没有设过时，按缺省的上限走。',
        adoption: 'next-boundary',
        experiment: {
          consequence: '每交接一次，离最初的原话就更远一层。次数多了，越早的细节丢得越多。',
          owner: '会话领域',
          review: '0.2.0',
        },
      },
      valueSchema: { type: 'boolean' },
      default: { kind: 'value', value: false },
      merge: 'override',
      sensitivity: 'ordinary',
      perSession: true,
    },
  ],
})

/** Session brings its own setting of the handoffs; the row that tells whether the limit is lifted loads it. */
export const sessionHandoffSettingsPlugin = independentSettingsPlugin(
  'session-handoff-settings',
  sessionHandoffSettings,
)

/** Whether the limit is lifted for a work thread: by what the layers above it set, and what was set for it alone. */
export function handoffsLiftedBy(
  sources: readonly SettingSource[],
  work: Pick<WorkSnapshot, 'changes'>,
): boolean {
  const own = threadSetting(work, UNLIMITED)
  const evaluated = evaluateForSession({
    definition: sessionHandoffSettings,
    sources,
    session: own === undefined ? {} : { [UNLIMITED.itemId]: own },
  })
  if (evaluated.kind !== 'complete') return false
  const { value } = evaluated.entries.find(({ itemId }) => itemId === UNLIMITED.itemId)!
  return value.kind === 'value' && value.value === true
}
