import { describe, expect, it } from 'vitest'
import { readableSnippet } from '../src/model/search-snippet.ts'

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

  it('leaves a mark in the middle of a line, and a match that is only marks, as they are', () => {
    expect(readableSnippet({ before: 'a - b ', match: '``', after: ' c' })).toEqual({
      before: 'a - b ',
      match: '``',
      after: ' c',
    })
  })
})
