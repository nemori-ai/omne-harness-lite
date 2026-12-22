// @module-tag source-text
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { BUILTIN_LAYER, cssRules, normalise, valueOf } from './design-gates/css-text.ts'

/** Where the stylesheet puts things: the page under test draws no boxes, so the rendering tests cannot see it. */
const RULES = cssRules(readFileSync(new URL('../src/page/styles.css', import.meta.url), 'utf8'))

const RAIL = ".shell-navigation-content[data-expanded='false']"
const EXPANDED = ".shell-navigation-content[data-expanded='true']"
const NARROW = ".shell-front[data-layout='narrow'] > .shell-sidebar"

/** The value of `property` in the one rule with this selector, inside these at-rules. */
function value(selector: string, property: string, context: readonly string[] = []): string {
  const found = RULES.filter(
    rule =>
      rule.selector === normalise(selector) &&
      rule.context.filter(part => part !== BUILTIN_LAYER).join() === context.join(),
  )
  expect(found, selector).toHaveLength(1)
  return normalise(valueOf(found[0]!, property) ?? '')
}

describe('外壳的版式：侧栏底部（OD-22）', () => {
  it('utility 段的页面是安静的项（来源 `.shell-utility-nav`）：展开时排成两列，每列和最宽的那一项一样宽，同一列的项从同一条竖线开始；窄条里收成一列', () => {
    expect(value('.shell-utility-nav', 'gap')).toBe('1px')
    expect(value(`${EXPANDED} .shell-utility-nav`, 'display')).toBe('grid')
    expect(value(`${EXPANDED} .shell-utility-nav`, 'grid-template-columns')).toBe(
      normalise('repeat(2, minmax(max-content, 1fr))'),
    )
    expect(value(`${RAIL} .shell-utility-nav`, 'flex-direction')).toBe('column')
  })

  it('一项是图标加名字（来源 `.shell-utility-button`）：字与图标隔 8，每一项的图标都从导航的图标列那样的内边距开始，末尾收到 8', () => {
    const ITEM = `${EXPANDED} .shell-utility-nav > .shell-nav-link`
    expect(value(ITEM, 'width')).toBe('auto')
    expect(value(ITEM, 'gap')).toBe(normalise('calc(var(--spacing) * 2)'))
    expect(value(ITEM, 'min-height')).toBe('var(--omne-control-height)')
    expect(value(ITEM, 'padding-inline')).toBe(
      normalise(
        'calc((var(--omne-nav-row-height) - var(--omne-icon-label)) / 2) calc(var(--spacing) * 2)',
      ),
    )
    expect(RULES.some(rule => rule.selector === normalise(`${ITEM}:first-child`))).toBe(false)
  })

  it('选中的一格画的是导航行选中时的那一种底', () => {
    expect(
      value(".shell-utility-nav > .shell-nav-link[data-selected='true']", 'background-color'),
    ).toBe('var(--omne-selected)')
  })

  it('最后一行左右两头各一样，底边对齐：左边的通知往上长，「外观」不跟着挪', () => {
    expect(value('.shell-footer-row', 'justify-content')).toBe('space-between')
    expect(value('.shell-footer-row', 'align-items')).toBe('flex-end')
  })
})

describe('外壳的版式：家那一行在两态里不动（UR-0055）', () => {
  it('一个高度，家在顶上：展开时折叠钮在它旁边，窄条里在它下面；两态都不另给高度与上边距', () => {
    expect(value('.shell-brand-row', 'align-items')).toBe('flex-start')
    expect(value('.shell-brand-row', 'padding')).toBe(normalise('var(--omne-space-inline) 0'))
    expect(value('.shell-brand-row', 'min-height')).toBe(
      normalise(
        'calc( var(--omne-control-height) * 2 + var(--omne-space-inline) * 3 + var(--omne-space-block) )',
      ),
    )
    const rail = ".shell-sidebar[data-labels='hidden'] .shell-brand-row"
    expect(value(rail, 'justify-content')).toBe('flex-start')
    expect(
      RULES.some(
        rule =>
          rule.selector === normalise(rail) &&
          rule.declarations.some(d => /min-height|padding/.test(d.property)),
      ),
    ).toBe(false)
  })
})

describe('外壳的版式：窄条', () => {
  it('侧栏区的项在窄条里站在列的中线上，别的圆的圆心都在那里', () => {
    expect(value('.shell-sidebar-item[data-rail]', 'display')).toBe('flex')
    expect(value('.shell-sidebar-item[data-rail]', 'justify-content')).toBe('center')
  })

  it('「外观」在窄条里是和导航行一样宽的圆', () => {
    expect(value(`${RAIL} .shell-appearance`, 'width')).toBe('var(--omne-nav-row-height)')
    expect(value(`${RAIL} .shell-appearance`, 'height')).toBe('var(--omne-nav-row-height)')
  })
})

describe('外壳的版式：窄窗口（OD-19）', () => {
  it('窄于 768 时侧栏是页面角上并排的家与抽屉的开关；版式跟外壳画的那一种走，不另用媒体查询（UR-0057）', () => {
    expect(value(NARROW, 'position')).toBe('fixed')
    expect(value(NARROW, 'flex-direction')).toBe('row')
    expect(value(NARROW, 'width')).toBe('auto')
    expect(RULES.some(rule => rule.context.some(part => /76[78]px/u.test(part)))).toBe(false)
  })

  it('登录门与旁边的台也跟这一种走：窄时台在上、门在下，各占整宽', () => {
    expect(value(".shell-stage[data-layout='narrow']", 'grid-template')).toBe('42dvh/minmax(0,1fr)')
    const gate = ".shell-outside[data-staged][data-layout='narrow']"
    expect(value(gate, 'margin-top')).toBe('42dvh')
    expect(value(gate, 'width')).toBe('100%')
  })
})

describe('外壳的版式：侧栏在哪一边都一样（UR-0616、UR-0618）', () => {
  const WIDE = ".shell-front[data-layout='wide']:not([inert])"
  const END = ".shell-front[data-layout='wide'][data-side='end']:not([inert])"
  it('宽窗口的正面露着时，浮层只铺侧栏之外的那一块：侧栏在左让左边，在右让右边，展开与窄条各让各的宽', () => {
    expect(value(`${WIDE}:has(> .shell-sidebar) ~ .shell-float`, 'left')).toBe(
      'var(--omne-sidebar-width)',
    )
    expect(value(`${WIDE}:has(> .shell-sidebar[data-width='rail']) ~ .shell-float`, 'left')).toBe(
      'var(--omne-sidebar-rail-width)',
    )
    expect(value(`${END}:has(> .shell-sidebar) ~ .shell-float`, 'right')).toBe(
      'var(--omne-sidebar-width)',
    )
    expect(value(`${END}:has(> .shell-sidebar) ~ .shell-float`, 'left')).toBe('0')
    expect(value(`${END}:has(> .shell-sidebar[data-width='rail']) ~ .shell-float`, 'right')).toBe(
      'var(--omne-sidebar-rail-width)',
    )
  })

  it('窄窗口的角不随侧栏换边：没有一条规则按侧栏的边挪它', () => {
    expect(
      RULES.some(
        rule =>
          rule.selector.includes("data-layout='narrow'") && rule.selector.includes('data-side'),
      ),
    ).toBe(false)
  })
})

describe('外壳的版式：反面的座位归外壳（UR-0588、UR-0662）', () => {
  it('外壳的反面座位在正面家的那一处；反面那一项自己没放座位时，它画的东西从座位下面开始', () => {
    expect(value('.shell-back-seat', 'position')).toBe('absolute')
    expect(value('.shell-back-seat', 'left')).toBe('var(--omne-space-block)')
    expect(
      value('.shell-back:not(:has(.omne-figure-seat:not(.shell-back-seat)))', 'padding-top'),
    ).toBe(
      normalise(
        'calc(var(--omne-window-inset) + var(--omne-space-block) * 2 + var(--omne-control-height))',
      ),
    )
  })
})
