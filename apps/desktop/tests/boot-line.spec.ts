// @module-tag source-text
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

const page = (file: string): string =>
  readFileSync(join(import.meta.dirname, '..', 'src', 'page', file), 'utf8')
const kit = readFileSync(
  join(
    import.meta.dirname,
    '..',
    '..',
    '..',
    'packages',
    'frontend',
    'ui-kit',
    'src',
    'patterns',
    'loading-state.css',
  ),
  'utf8',
)

const animationOf = (sheet: string, selector: string): string | undefined => {
  const start = sheet.indexOf(`${selector} {`)
  if (start === -1) return undefined
  const rule = sheet.slice(start, sheet.indexOf('}', start)).replace(/\s+/g, ' ')
  return /animation: ([^;]+);/.exec(rule)?.[1]
}

describe('启动时的「正在连接」（L4）', () => {
  it('页面自带的那一行与共用的加载件晚同一个入场才显示，快的启动两样都看不到', () => {
    expect(page('index.html')).toContain('<p class="booting">正在连接……</p>')
    const late = animationOf(kit, '.omne-loading-state')
    expect(late).toContain('var(--omne-motion-enter) both')
    expect(animationOf(page('styles.css'), '.booting')).toBe(late)
  })
})
