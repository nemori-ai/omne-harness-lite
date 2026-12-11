import { SettingDefinitionsSchema, type SettingDefinitions } from '@omne-harness/settings'

/** The items a person sets to say whether the model keeps the beginning of this agent's requests alive. */
export const cacheWarmthItems = { running: 'while-running', idleHours: 'idle-hours' } as const

/** A wish given while a run goes on outlives a process that dies with it; past this span it ends by itself. */
export const RUNNING_WARMTH_MS = 2 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000

export const cacheWarmthSettings: SettingDefinitions = SettingDefinitionsSchema.parse({
  providerId: 'agent',
  definitionId: 'cache-warmth',
  version: '1',
  groups: [
    {
      id: 'cache-warmth',
      parentId: null,
      title: '缓存保温',
      description: '一轮之内与空闲时，要不要让模型把这条链的缓存条目留着。',
      order: 0,
    },
  ],
  items: [
    {
      id: cacheWarmthItems.running,
      groupId: 'cache-warmth',
      category: 'preference',
      presentation: {
        title: '一轮之内保温',
        description: '一轮还在走的时候，到期前读一次上一次请求留下的条目。',
        impact: '之后开始的轮按这一项；一轮里的等待超过有效期时，下一次请求仍然读得到开头。',
        clear: '回到声明的默认：保温。',
        adoption: 'next-read',
      },
      valueSchema: { type: 'boolean' },
      default: { kind: 'value', value: true },
      merge: 'override',
      sensitivity: 'ordinary',
    },
    {
      id: cacheWarmthItems.idleHours,
      groupId: 'cache-warmth',
      category: 'preference',
      presentation: {
        title: '空闲保温的小时数',
        description: '一轮结束之后再保多久；0 是结束就不保。',
        impact: '之后结束的轮按这一项；保着的每一次续期都按真实价钱计入这次调用的用量。',
        clear: '回到声明的默认：0 小时。',
        adoption: 'next-read',
        unit: '小时',
      },
      valueSchema: { type: 'integer', minimum: 0, maximum: 24 },
      default: { kind: 'value', value: 0 },
      merge: 'override',
      sensitivity: 'ordinary',
    },
  ],
})

/** The two spans a run works with, from the values a tenant holds; anything unreadable leaves the default. */
export function warmthWishOf(values: ReadonlyMap<string, unknown>): {
  runningMs: number
  idleMs: number
} {
  const running = values.get(cacheWarmthItems.running)
  const hours = values.get(cacheWarmthItems.idleHours)
  return {
    runningMs: running === false ? 0 : RUNNING_WARMTH_MS,
    idleMs: typeof hours === 'number' && Number.isInteger(hours) && hours > 0 ? hours * HOUR_MS : 0,
  }
}
