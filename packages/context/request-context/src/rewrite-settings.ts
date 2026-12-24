import type { RewriteLine } from '@omne-harness/request-context-contract'
import { SettingDefinitionsSchema, type SettingDefinitions } from '@omne-harness/settings'

/** The items a tenant sets to say from where on a request is compacted before its upstream writes it anew whole. */
export const rewriteItems = {
  unusedMinutes: 'unused-minutes',
  sharePercent: 'share-percent',
} as const

export const DEFAULT_REWRITE_LINE: RewriteLine = Object.freeze({
  unusedMinutes: 55,
  sharePercent: 20,
})

/** Above the most of the window a compaction leaves the history: one that is adopted leaves a smaller request. */
export const LEAST_SHARE_PERCENT = 15

export const rewriteSettings: SettingDefinitions = SettingDefinitionsSchema.parse({
  providerId: 'context',
  definitionId: 'compact-before-rewrite',
  version: '1',
  groups: [
    {
      id: 'compact-before-rewrite',
      parentId: null,
      title: '整段重写之前先压缩',
      description:
        '对话放久了再接着说，或者换了型号、工具，模型供应商要把整段历史重新存一遍，按写入价收钱。历史够长时先压缩再发。',
      order: 0,
    },
  ],
  items: [
    {
      id: rewriteItems.unusedMinutes,
      groupId: 'compact-before-rewrite',
      category: 'preference',
      presentation: {
        title: '放多久算久',
        description: '距上一次请求满这么久，而供应商那边存的内容没有确认还在，就算放久了。',
        impact: '下一次请求按新值判断；0 是不因为放久了而压缩，换型号、换工具时照旧。',
        clear: `回到声明的默认：${String(DEFAULT_REWRITE_LINE.unusedMinutes)} 分钟。`,
        adoption: 'next-read',
        unit: '分钟',
      },
      valueSchema: { type: 'integer', minimum: 0, maximum: 1440 },
      default: { kind: 'value', value: DEFAULT_REWRITE_LINE.unusedMinutes },
      merge: 'override',
      sensitivity: 'ordinary',
    },
    {
      id: rewriteItems.sharePercent,
      groupId: 'compact-before-rewrite',
      category: 'preference',
      presentation: {
        title: '历史占窗口多少才压缩',
        description:
          '这段对话的历史占型号上下文窗口的比例不低于它时才先压缩；系统提示词与工具说明不算在内。',
        impact: '下一次请求按新值判断；调低省得多一点，压缩也更频繁，早先的细节更常要回头查。',
        clear: `回到声明的默认：${String(DEFAULT_REWRITE_LINE.sharePercent)}%。`,
        adoption: 'next-read',
        unit: '%',
      },
      valueSchema: { type: 'integer', minimum: LEAST_SHARE_PERCENT, maximum: 100 },
      default: { kind: 'value', value: DEFAULT_REWRITE_LINE.sharePercent },
      merge: 'override',
      sensitivity: 'ordinary',
    },
  ],
})

/** The line of a tenant, from the values it holds; what is not there is the default. */
export function rewriteLineOf(values: ReadonlyMap<string, unknown>): RewriteLine {
  const held = (id: string, fallback: number) => {
    const value = values.get(id)
    return typeof value === 'number' ? value : fallback
  }
  return {
    unusedMinutes: held(rewriteItems.unusedMinutes, DEFAULT_REWRITE_LINE.unusedMinutes),
    sharePercent: held(rewriteItems.sharePercent, DEFAULT_REWRITE_LINE.sharePercent),
  }
}
