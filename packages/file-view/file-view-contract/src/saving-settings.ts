export const FILE_VIEW_PROVIDER = 'file-view'
export const MOST_WRITES_ITEM = 'most-writes'

const ROUNDS = 3

/** What a person sets of saving. Plain data: whoever keeps settings takes it in. */
export const fileSavingSettings = {
  providerId: FILE_VIEW_PROVIDER,
  definitionId: 'saving',
  version: '1',
  groups: [
    {
      id: 'saving',
      parentId: null,
      title: '保存打开的文件',
      description: '你在存的时候，别人也在改同一个文件，就先把两边合成一份再写。',
      order: 0,
    },
  ],
  items: [
    {
      id: MOST_WRITES_ITEM,
      groupId: 'saving',
      category: 'placement-identity',
      presentation: {
        title: '按一次保存，至多写几回',
        unit: '回',
        description:
          '每写一回都撞上别人刚改的，就合好再写。写满这么多回还撞上，就停下来告诉你还没存上。',
        impact: '从下一次按保存起。',
        clear: `回到默认：${String(ROUNDS)} 回。`,
        adoption: 'next-read',
      },
      valueSchema: { type: 'integer', minimum: 1, maximum: 20 },
      default: { kind: 'value', value: ROUNDS },
      merge: 'override',
      sensitivity: 'ordinary',
    },
  ],
} as const

/** What was set, or the default while nothing could be read. */
export const mostWritesOf = (value: unknown): number =>
  Number.isInteger(value) && Number(value) >= 1 ? Number(value) : ROUNDS
