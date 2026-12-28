import { describe, expect, it } from 'vitest'
import { readableSnippet, shownSnippet } from '../src/model/search-snippet.ts'

describe('a hit is shown as the words a person read', () => {
  it('takes out headings, code marks, emphasis, list marks and links, and keeps the words', () => {
    expect(
      readableSnippet({
        before: '## ',
        match: '迁移说明',
        after:
          '\n这一次把配置从 `config.json` 搬到 **settings.toml**，见[说明](https://x.test)：\n1. 先读',
      }),
    ).toEqual({
      before: '',
      match: '迁移说明',
      after: '\n这一次把配置从 config.json 搬到 settings.toml，见说明：\n先读',
    })
  })

  it('reads each piece of a snippet that marks several words', () => {
    const { before, match, after, rest } = readableSnippet({
      before: 'a **',
      match: 'b',
      after: '** c\n',
      rest: [
        { match: '- d', after: ' `' },
        { match: '`', after: '`\n' },
      ],
    })
    expect([before, match, after]).toEqual(['a ', 'b', ' c\n'])
    expect(rest).toEqual([
      { match: 'd', after: ' ' },
      { match: '`', after: '\n' },
    ])
  })

  it('is shown in a few lines: only what stands next to each word it was found by (C7)', () => {
    const long = '长'.repeat(100)
    const rest = [
      { match: '改成', after: '了' },
      { match: '四成', after: long },
    ]
    const near = shownSnippet({ before: '', match: '触发线', after: long, rest })
    expect(near.after).toBe(`${'长'.repeat(24)}…${'长'.repeat(24)}`)
    expect(near.rest).toEqual([rest[0], { match: '四成', after: `${'长'.repeat(40)}…` }])
    // Once there is enough to read, the words further on are left to the message itself.
    const full = shownSnippet({
      before: long,
      match: '触发线',
      after: long,
      rest: [{ match: '改成', after: long }, ...rest],
    })
    expect(full.before).toBe(`…${'长'.repeat(40)}`)
    expect(full.rest).toEqual([{ match: '改成', after: `${'长'.repeat(40)}…` }])
    const short = { before: 'a ', match: 'b', after: ' c' }
    expect(shownSnippet(short)).toEqual({ ...short, rest: [] })
    expect(shownSnippet({ ...short, after: '😀'.repeat(60) }).after).toBe(`${'😀'.repeat(40)}…`)
  })

  it('leaves a mark in the middle of a line, and a match that is only marks, as they are', () => {
    expect(readableSnippet({ before: 'a - b ', match: '``', after: ' c' })).toEqual({
      before: 'a - b ',
      match: '``',
      after: ' c',
    })
  })
})
