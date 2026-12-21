import type { NeedBinding, SuppliedBlockDescriptor } from '@omne-harness/runtime-context-contract'
import type { BrowserTabId, TabHold } from './facility.ts'

export const BROWSER_BLOCK_KEY = 'execution.browser'
export const BROWSER_BLOCK_TITLE_CHARS = 80
export const BROWSER_BLOCK_URL_CHARS = 2048

export type BrowserBlockTab = {
  readonly tab: BrowserTabId
  readonly url: string
  readonly title: string
  readonly holder: 'agent' | 'person'
  readonly window?: 'hidden' | 'shown'
}

export type BrowserBlockValue = {
  readonly tabs: readonly BrowserBlockTab[]
  readonly used: number
  readonly limit: number
}

declare module '@omne-harness/runtime-context-contract' {
  interface ContextBlocks {
    'execution.browser': BrowserBlockValue
  }
}

const clip = (text: string, max: number): string => {
  const points = Array.from(text)
  return points.length <= max ? text : `${points.slice(0, max - 1).join('')}…`
}

/** The block value of a session's tabs and the tenant's tab limit: no page content, form values or cookies. */
export function browserBlockValueOf(
  tabs: readonly {
    readonly tab: BrowserTabId
    readonly url: string
    readonly title: string
    readonly hold: TabHold
  }[],
  limit: number,
): BrowserBlockValue {
  return {
    tabs: tabs.map(each => ({
      tab: each.tab,
      url: clip(each.url, BROWSER_BLOCK_URL_CHARS),
      title: clip(each.title, BROWSER_BLOCK_TITLE_CHARS),
      holder: each.hold.holder,
      ...(each.hold.holder === 'person' ? { window: each.hold.window } : {}),
    })),
    used: tabs.length,
    limit,
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const exact = (value: Record<string, unknown>, keys: readonly string[]): boolean => {
  const own = Object.keys(value)
  return own.length === keys.length && keys.every(key => Object.hasOwn(value, key))
}
function tabOf(value: unknown): BrowserBlockTab | undefined {
  if (!isRecord(value)) return undefined
  const { tab, url, title, holder, window } = value
  if (typeof tab !== 'string' || typeof url !== 'string' || typeof title !== 'string')
    return undefined
  if (Array.from(url).length > BROWSER_BLOCK_URL_CHARS) return undefined
  if (Array.from(title).length > BROWSER_BLOCK_TITLE_CHARS) return undefined
  if (holder === 'agent') {
    if (!exact(value, ['tab', 'url', 'title', 'holder'])) return undefined
    return { tab, url, title, holder }
  }
  if (holder === 'person' && (window === 'hidden' || window === 'shown')) {
    if (!exact(value, ['tab', 'url', 'title', 'holder', 'window'])) return undefined
    return { tab, url, title, holder, window }
  }
  return undefined
}
function valueOf(value: unknown): BrowserBlockValue | undefined {
  if (!isRecord(value) || !exact(value, ['tabs', 'used', 'limit'])) return undefined
  const { tabs, used, limit } = value
  if (!Array.isArray(tabs) || typeof used !== 'number' || !Number.isSafeInteger(used) || used < 0)
    return undefined
  if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1) return undefined
  const read: BrowserBlockTab[] = []
  for (const each of tabs) {
    const tab = tabOf(each)
    if (tab === undefined) return undefined
    read.push(tab)
  }
  if (used !== read.length || used > limit) return undefined
  return { tabs: read, used, limit }
}

export const browserBlockSchema = Object.freeze({
  '~standard': {
    version: 1 as const,
    vendor: 'omne-harness',
    validate: (value: unknown) => {
      const read = valueOf(value)
      return read === undefined
        ? {
            issues: [
              { message: 'Expected the open tabs of a session, how many there are and the limit' },
            ],
          }
        : { value: read }
    },
  },
})

export const executionBrowserBlock = Object.freeze({
  kind: 'supplied',
  key: BROWSER_BLOCK_KEY,
  schema: browserBlockSchema,
  consumers: ['model'] as const,
  required: false,
  disclosure: 'plain',
  carriesPrevious: false,
  volatility: 'stable',
  recovery: 'persisted',
}) satisfies SuppliedBlockDescriptor<'execution.browser', BrowserBlockValue>

export const executionBrowserBindings = Object.freeze([
  Object.freeze({
    key: BROWSER_BLOCK_KEY,
    need: Object.freeze({
      name: 'execution.browser-for-model',
      shape: browserBlockSchema,
      consumer: 'model',
      purpose:
        'The model is told which pages this session has open in the browser, who holds each and how many more may open',
      necessity: 'optional',
    }),
  } satisfies NeedBinding<'execution.browser', BrowserBlockValue>),
])

/** The JSON shape whose digest names the block adoption. */
export const BROWSER_BLOCK_SCHEMA_JSON = Object.freeze({
  type: 'object',
  required: ['tabs', 'used', 'limit'],
  properties: {
    tabs: {
      type: 'array',
      items: {
        type: 'object',
        required: ['tab', 'url', 'title', 'holder'],
        properties: {
          tab: { type: 'string' },
          url: { type: 'string' },
          title: { type: 'string' },
          holder: { enum: ['agent', 'person'] },
          window: { enum: ['hidden', 'shown'] },
        },
      },
    },
    used: { type: 'integer', minimum: 0 },
    limit: { type: 'integer', minimum: 1 },
  },
})
