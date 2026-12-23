import { describe, expect, it } from 'vitest'
import { keptSites, siteOf } from '@omne-harness/browser'

describe('the site something kept belongs to', () => {
  it.each([
    ['.x.com', 'x.com'],
    ['www.xiaohongshu.com', 'xiaohongshu.com'],
    ['https://www.google.co.jp/search', 'google.co.jp'],
    ['someone.github.io', 'someone.github.io'],
    ['127.0.0.1', '127.0.0.1'],
    ['http://127.0.0.1:8080', '127.0.0.1'],
    ['localhost', 'localhost'],
  ])('of %s is %s', (text, site) => {
    expect(siteOf(text)).toBe(site)
  })
})

describe('the sites a login state is kept for', () => {
  it('are each listed once, with how they came to have something kept', () => {
    expect(
      keptSites({
        domains: ['.x.com', 'x.com', '.doubleclick.net', 'news.test', '.shop.test'],
        origins: ['https://x.com', 'https://www.shop.test', 'https://only-storage.test'],
        used: new Map([
          ['x.com', 'then'],
          ['news.test', null],
          ['gone.test', 'then'],
        ]),
      }),
    ).toEqual([
      { site: 'doubleclick.net', how: 'other', usedAt: null },
      { site: 'news.test', how: 'used', usedAt: null },
      { site: 'only-storage.test', how: 'opened', usedAt: null },
      { site: 'shop.test', how: 'opened', usedAt: null },
      { site: 'x.com', how: 'used', usedAt: 'then' },
    ])
  })
})
