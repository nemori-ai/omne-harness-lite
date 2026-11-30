// @module-tag source-text
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

const SHEET = readFileSync(
  join(import.meta.dirname, '..', 'src', 'patterns', 'loading-state.css'),
  'utf8',
)

const declarationsOf = (selector: string): string => {
  const start = SHEET.indexOf(`${selector} {`)
  if (start === -1) throw new Error(`loading-state.css has no rule for ${selector}`)
  return SHEET.slice(start, SHEET.indexOf('}', start)).replace(/\s+/g, ' ')
}

describe('加载件晚一个入场才显示（L4）', () => {
  it('一个加载状态在一个 enter 之内是看不见的，之后才到达；快的过程什么都不显示', () => {
    expect(declarationsOf('.omne-loading-state')).toContain(
      'animation: omne-fade-up var(--omne-motion-enter) var(--omne-motion-ease-enter) var(--omne-motion-enter) both;',
    )
  })
})
