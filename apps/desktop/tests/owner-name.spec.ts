import { describe, expect, it } from 'vitest'
import { ownerName } from '../src/page/assembly.tsx'

describe('应用怎样称呼放了东西的模块', () => {
  it('一份插件照插件页的说法写成插件「名字」，换代的后缀不露；别的模块原样放在引号里', () => {
    expect(ownerName('plugin:notes-page')).toBe('插件「notes-page」')
    expect(ownerName('plugin:notes-page~2')).toBe('插件「notes-page」')
    expect(ownerName('session-ui')).toBe('「session-ui」')
  })
})
