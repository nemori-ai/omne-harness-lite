import { SettingDefinitionsSchema, type SettingDefinitions } from '@omne-harness/settings'
import type { CopyTerms } from '@omne-harness/workspace-contract'

const MINUTE_MS = 60_000
const DAY_MS = 24 * 60 * MINUTE_MS
/** From the second time on a line that is sent back keeps the place while it reworks. */
const HOLD_AFTER = 2

type Item = Readonly<{
  title: string
  unit: string
  description: string
  impact: string
  bounds: readonly [least: number, usual: number, most: number]
}>

const FROM_NEXT = '从下一次说做完起照新值；已经在合的照开始时的值。'
const ITEMS = {
  check: {
    title: '检查最多跑几分钟',
    unit: '分钟',
    description: '合进来之前跑项目写的检查。到时还没跑完，算没验成，交还给 agent。',
    impact: FROM_NEXT,
    bounds: [1, 10, 120],
  },
  'sent-back': {
    title: '最多退回几次',
    unit: '次',
    description:
      '撞上了、检查没过，或带进来了新东西，都交还给做它的 agent。到了次数就停下，写明卡在哪。',
    impact: FROM_NEXT,
    bounds: [2, 5, 20],
  },
  hold: {
    title: '返工时位置留几分钟',
    unit: '分钟',
    description: '退回两次以后，或已经写进去了一部分时，别的合入等它返工，到时就轮到别人。',
    impact: FROM_NEXT,
    bounds: [1, 15, 60],
  },
  away: {
    title: '源读不出时等几分钟',
    unit: '分钟',
    description: '目录一时读不出就再试，过了这么久还不行就停下，副本留着，能再合。',
    impact: FROM_NEXT,
    bounds: [1, 5, 120],
  },
  'keep-landings': {
    title: '合进来的记录留几天',
    unit: '天',
    description: '这几天里任何一次都能单独退回。过后还看得到有过这一次，退不了了。',
    impact: '只管之后合进来的；已经合进来的照当时的值到期。',
    bounds: [1, 30, 365],
  },
  'keep-discarded': {
    title: '关掉的副本留几天',
    unit: '天',
    description: '丢弃的，或合完自己关掉的，这几天里找得回来。',
    impact: '只管之后关掉的；已经关掉的照当时的值到期。',
    bounds: [1, 14, 365],
  },
  most: {
    title: '同时最多几份副本',
    unit: '份',
    description: '满了先关掉已经全部合进去、没有会话在用的；还是满，就不再建新的。',
    impact: '只管之后建的；已经有的不受影响。',
    bounds: [1, 12, 50],
  },
} as const satisfies Readonly<Record<string, Item>>
type ItemId = keyof typeof ITEMS

export const workspaceCopiesSettings: SettingDefinitions = SettingDefinitionsSchema.parse({
  providerId: 'workspace',
  definitionId: 'copies',
  version: '1',
  groups: [
    {
      id: 'copies',
      parentId: null,
      title: '隔离副本与合入',
      description: '几个 agent 各在自己的一份里改，做完由系统合进来。',
      order: 0,
    },
  ],
  items: Object.entries<Item>(ITEMS).map(([id, item]) => {
    const { title, unit, description, impact, bounds } = item
    const [minimum, usual, maximum] = bounds
    return {
      id,
      groupId: 'copies',
      category: 'placement-identity',
      presentation: {
        title,
        unit,
        description,
        impact,
        clear: `回到默认：${usual} ${unit}。`,
        adoption: 'next-read',
      },
      valueSchema: { type: 'integer', minimum, maximum },
      default: { kind: 'value', value: usual },
      merge: 'override',
      sensitivity: 'ordinary',
    }
  }),
})

/** What a tenant set, by default where it set nothing. Null: one of them is no value of it. */
export function copyTermsIn(set: Readonly<Record<string, unknown>>): CopyTerms | null {
  const read = (id: ItemId): number => {
    const [least, usual, most] = ITEMS[id].bounds
    const value = set[id] ?? usual
    const isOne = typeof value === 'number' && Number.isInteger(value)
    return isOne && value >= least && value <= most ? value : Number.NaN
  }
  const terms: CopyTerms = {
    holdAfter: HOLD_AFTER,
    giveUpAfter: read('sent-back'),
    holdMs: read('hold') * MINUTE_MS,
    checkMs: read('check') * MINUTE_MS,
    awayMs: read('away') * MINUTE_MS,
    keepLandingMs: read('keep-landings') * DAY_MS,
    keepDiscardedMs: read('keep-discarded') * DAY_MS,
    most: read('most'),
  }
  return Object.values(terms).some(Number.isNaN) ? null : terms
}
