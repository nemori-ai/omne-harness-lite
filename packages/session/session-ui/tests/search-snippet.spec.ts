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

  it('leaves a mark in the middle of a line, and a match that is only marks, as they are', () => {
    expect(readableSnippet({ before: 'a - b ', match: '``', after: ' c' })).toEqual({
      before: 'a - b ',
      match: '``',
      after: ' c',
    })
  })
})
