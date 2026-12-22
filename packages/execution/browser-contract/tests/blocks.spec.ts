import { describe, expect, it } from 'vitest'
import {
  BROWSER_BLOCK_KEY,
  BROWSER_BLOCK_TITLE_CHARS,
  BROWSER_BLOCK_URL_CHARS,
  browserBlockSchema,
  browserBlockValueOf,
  executionBrowserBindings,
  executionBrowserBlock,
} from '@omne-harness/browser-contract'

const validate = (value: unknown) => browserBlockSchema['~standard'].validate(value)

describe('the execution.browser block value', () => {
  it('lists each tab with who holds it, how many there are and the limit, and nothing else', () => {
    const value = browserBlockValueOf(
      [
        {
          tab: '1.1.1',
          url: 'https://shop.test/cart',
          title: 'Cart',
          hold: { holder: 'agent' },
        },
        {
          tab: '1.1.2',
          url: 'https://shop.test/help',
          title: 'Help',
          hold: { holder: 'person', window: 'shown', why: 'person', token: null },
        },
      ],
      8,
    )
    expect(value).toEqual({
      tabs: [
        { tab: '1.1.1', url: 'https://shop.test/cart', title: 'Cart', holder: 'agent' },
        {
          tab: '1.1.2',
          url: 'https://shop.test/help',
          title: 'Help',
          holder: 'person',
          window: 'shown',
        },
      ],
      used: 2,
      limit: 8,
    })
    expect(Object.keys(value.tabs[0] ?? {}).sort()).toEqual(['holder', 'tab', 'title', 'url'])
    expect(validate(value)).toMatchObject({ value })
  })

  it('clips a long title to 80 characters and a long url to 2048', () => {
    const longTitle = 't'.repeat(200)
    const longUrl = `https://shop.test/${'u'.repeat(4000)}`
    const value = browserBlockValueOf(
      [{ tab: '1.1.1', url: longUrl, title: longTitle, hold: { holder: 'agent' } }],
      8,
    )
    expect(Array.from(value.tabs[0]?.title ?? '')).toHaveLength(BROWSER_BLOCK_TITLE_CHARS)
    expect(Array.from(value.tabs[0]?.url ?? '')).toHaveLength(BROWSER_BLOCK_URL_CHARS)
    expect(value.tabs[0]?.title.endsWith('…')).toBe(true)
    expect(value.tabs[0]?.url.endsWith('…')).toBe(true)
  })

  it('never carries page content, form values, tokens or cookies', () => {
    const value = browserBlockValueOf(
      [
        {
          tab: '1.1.1',
          url: 'https://shop.test/form',
          title: 'Profile',
          hold: { holder: 'person', window: 'hidden', why: 'card', token: 'secret-token' },
        },
      ],
      2,
    )
    const text = JSON.stringify(value)
    expect(text).not.toContain('secret-token')
    expect(text).not.toContain('why')
    expect(Object.keys(value.tabs[0] ?? {}).sort()).toEqual([
      'holder',
      'tab',
      'title',
      'url',
      'window',
    ])
  })

  it('accepts only the exact value shape', () => {
    const good = { tabs: [], used: 0, limit: 8 }
    expect(validate(good)).toMatchObject({ value: good })
    for (const bad of [
      { tabs: [], used: 0, limit: 8, extra: 1 },
      { tabs: [], used: -1, limit: 8 },
      { tabs: [], used: 0, limit: 0 },
      { tabs: [], used: 0, limit: 1.5 },
      { tabs: [], used: 1, limit: 8 },
      { tabs: [], used: 9, limit: 8 },
      {
        tabs: [{ tab: '1', url: 'u'.repeat(2049), title: 't', holder: 'agent' }],
        used: 1,
        limit: 8,
      },
      { tabs: [{ tab: '1', url: 'u', title: 't'.repeat(81), holder: 'agent' }], used: 1, limit: 8 },
      { tabs: [{ tab: '1', url: 'u', title: 't', holder: 'nobody' }], used: 1, limit: 8 },
      { tabs: [{ tab: '1', url: 'u', title: 't', holder: 'person' }], used: 1, limit: 8 },
      {
        tabs: [{ tab: '1', url: 'u', title: 't', holder: 'agent', window: 'shown' }],
        used: 1,
        limit: 8,
      },
      {
        tabs: [{ tab: '1', url: 'u', title: 't', holder: 'person', window: 'shown', why: 'x' }],
        used: 1,
        limit: 8,
      },
    ])
      expect(validate(bad)).toMatchObject({ issues: expect.any(Array) })
  })

  it('declares the block for the model, optional, with one need binding', () => {
    expect(executionBrowserBlock).toMatchObject({
      kind: 'supplied',
      key: BROWSER_BLOCK_KEY,
      consumers: ['model'],
      required: false,
      disclosure: 'plain',
      carriesPrevious: false,
      volatility: 'stable',
      recovery: 'persisted',
    })
    expect(BROWSER_BLOCK_KEY).toBe('execution.browser')
    expect(executionBrowserBindings).toHaveLength(1)
    expect(executionBrowserBindings[0]?.need).toMatchObject({
      name: 'execution.browser-for-model',
      consumer: 'model',
      necessity: 'optional',
    })
  })
})
