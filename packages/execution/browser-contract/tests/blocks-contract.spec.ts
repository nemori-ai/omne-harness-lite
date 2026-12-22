import { describe, expect, it } from 'vitest'
import {
  BROWSER_BLOCK_SCHEMA_JSON,
  BROWSER_BLOCK_TITLE_CHARS,
  BROWSER_BLOCK_URL_CHARS,
  browserBlockSchema,
  browserBlockValueOf,
  executionBrowserBindings,
  executionBrowserBlock,
} from '../src/index.ts'

const validate = (value: unknown) => browserBlockSchema['~standard'].validate(value)
const issues = {
  issues: [{ message: 'Expected the open tabs of a session, how many there are and the limit' }],
}

const agentFields = {
  tab: '1.1.1',
  url: 'https://shop.test/cart',
  title: 'Cart',
  holder: 'agent',
}
const agentTab = {
  tab: '1.1.1',
  url: 'https://shop.test/cart',
  title: 'Cart',
  hold: { holder: 'agent' },
} as const

describe('the execution.browser block contract', () => {
  it('keeps text at the title and url limits unchanged and clips only past them by code points', () => {
    const title = 't'.repeat(BROWSER_BLOCK_TITLE_CHARS)
    const prefix = 'https://shop.test/'
    const url = `${prefix}${'u'.repeat(BROWSER_BLOCK_URL_CHARS - prefix.length)}`
    const atLimit = browserBlockValueOf([{ ...agentTab, url, title }], 8)
    expect(atLimit).toEqual({
      tabs: [{ tab: '1.1.1', url, title, holder: 'agent' }],
      used: 1,
      limit: 8,
    })

    const emojiTitle = '😀'.repeat(BROWSER_BLOCK_TITLE_CHARS)
    const emojiAtLimit = browserBlockValueOf([{ ...agentTab, title: emojiTitle }], 8)
    expect(emojiAtLimit.tabs[0]?.title).toBe(emojiTitle)

    const overTitle = browserBlockValueOf(
      [{ ...agentTab, title: 't'.repeat(BROWSER_BLOCK_TITLE_CHARS + 1) }],
      8,
    )
    expect(overTitle.tabs[0]?.title).toBe(`${'t'.repeat(BROWSER_BLOCK_TITLE_CHARS - 1)}…`)

    const overUrl = browserBlockValueOf(
      [{ ...agentTab, url: 'u'.repeat(BROWSER_BLOCK_URL_CHARS + 1) }],
      8,
    )
    expect(overUrl.tabs[0]?.url).toBe(`${'u'.repeat(BROWSER_BLOCK_URL_CHARS - 1)}…`)
  })

  it('accepts a block at the exact url, title, limit and used boundaries', () => {
    const title = 't'.repeat(BROWSER_BLOCK_TITLE_CHARS)
    const url = 'u'.repeat(BROWSER_BLOCK_URL_CHARS)
    const one = browserBlockValueOf([{ ...agentTab, url, title }], 1)
    expect(validate(one)).toEqual({ value: one })

    const two = browserBlockValueOf([agentTab, { ...agentTab, tab: '1.1.2' }], 2)
    expect(two.used).toBe(2)
    expect(two.limit).toBe(2)
    expect(validate(two)).toEqual({ value: two })
  })

  it('rejects a block whose used exceeds its limit even when used matches the tab count', () => {
    const value = browserBlockValueOf([agentTab, { ...agentTab, tab: '1.1.2' }], 1)
    expect(value.used).toBe(2)
    expect(value.limit).toBe(1)
    expect(validate(value)).toEqual(issues)
  })

  it('rejects non-record blocks and tabs without throwing', () => {
    const decoratedArray = Object.assign([], { tabs: [], used: 0, limit: 8 })
    const decoratedFunction = Object.assign(() => {}, { tabs: [], used: 0, limit: 8 })
    const nonRecords = [null, undefined, 'text', 42, true, [], decoratedArray, decoratedFunction]
    for (const value of nonRecords) expect(validate(value)).toEqual(issues)
    for (const tab of nonRecords)
      expect(validate({ tabs: [tab], used: 1, limit: 8 })).toEqual(issues)
  })

  it('requires every declared field to be an own property, not an inherited one', () => {
    const inheritedTab = Object.create({ holder: 'agent' }) as Record<string, unknown>
    Object.assign(inheritedTab, {
      tab: '1.1.1',
      url: 'https://shop.test/',
      title: 'Shop',
      extra: 'x',
    })
    expect(validate({ tabs: [inheritedTab], used: 1, limit: 8 })).toEqual(issues)

    const inheritedBlock = Object.create({ limit: 8 }) as Record<string, unknown>
    Object.assign(inheritedBlock, { tabs: [], used: 0, extra: 'x' })
    expect(validate(inheritedBlock)).toEqual(issues)
  })

  it('rejects a tab whose tab, url or title is not a string', () => {
    const badFields = [
      { tab: 42 },
      { url: 42 },
      { title: 42 },
      { tab: undefined },
      { url: undefined },
      { title: undefined },
    ]
    for (const bad of badFields) {
      expect(validate({ tabs: [{ ...agentFields, ...bad }], used: 1, limit: 8 })).toEqual(issues)
    }
  })

  it('accepts a person-held tab with a hidden or shown window', () => {
    for (const window of ['hidden', 'shown'] as const) {
      const value = browserBlockValueOf(
        [
          {
            tab: '1.1.2',
            url: 'https://shop.test/help',
            title: 'Help',
            hold: { holder: 'person', window, why: 'person', token: null },
          },
        ],
        8,
      )
      expect(value).toEqual({
        tabs: [
          {
            tab: '1.1.2',
            url: 'https://shop.test/help',
            title: 'Help',
            holder: 'person',
            window,
          },
        ],
        used: 1,
        limit: 8,
      })
      expect(validate(value)).toEqual({ value })
    }
  })

  it('rejects a person-held tab whose window is missing or neither hidden nor shown', () => {
    const badWindows: readonly Record<string, unknown>[] = [
      { ...agentFields, holder: 'person' },
      { ...agentFields, holder: 'person', window: 'other' },
      { ...agentFields, holder: 'person', window: '' },
      { ...agentFields, holder: 'person', window: undefined },
      { ...agentFields, holder: 'person', window: 1 },
    ]
    for (const tab of badWindows) {
      expect(validate({ tabs: [tab], used: 1, limit: 8 })).toEqual(issues)
    }
  })

  it('rejects a tab whose holder is neither agent nor person even when a window is present', () => {
    for (const holder of ['nobody', '', 'Agent', 'Person']) {
      expect(
        validate({
          tabs: [{ ...agentFields, holder, window: 'shown' }],
          used: 1,
          limit: 8,
        }),
      ).toEqual(issues)
    }
  })

  it('rejects a block whose tabs is not an array', () => {
    const badTabs = ['', null, undefined, 42, {}, true]
    for (const tabs of badTabs) {
      expect(validate({ tabs, used: 0, limit: 8 })).toEqual(issues)
    }
  })

  it('declares the standard schema vendor, version and rejection message', () => {
    expect(browserBlockSchema['~standard'].version).toBe(1)
    expect(browserBlockSchema['~standard'].vendor).toBe('omne-harness')
    expect(validate({})).toEqual(issues)
  })

  it('pins the JSON schema that names the block adoption', () => {
    expect(BROWSER_BLOCK_SCHEMA_JSON).toEqual({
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
  })

  it('pins the block descriptor and its need binding', () => {
    expect(executionBrowserBlock).toEqual({
      kind: 'supplied',
      key: 'execution.browser',
      schema: browserBlockSchema,
      consumers: ['model'],
      required: false,
      disclosure: 'plain',
      carriesPrevious: false,
      volatility: 'stable',
      recovery: 'persisted',
    })
    expect(executionBrowserBindings).toEqual([
      {
        key: 'execution.browser',
        need: {
          name: 'execution.browser-for-model',
          shape: browserBlockSchema,
          consumer: 'model',
          purpose:
            'The model is told which pages this session has open in the browser, who holds each and how many more may open',
          necessity: 'optional',
        },
      },
    ])
  })
})
