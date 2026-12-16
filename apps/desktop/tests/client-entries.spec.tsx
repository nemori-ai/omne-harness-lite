// @vitest-environment happy-dom
// Every name this application hands the code of a plugin says what kind of thing it is and what it takes (C106).
import * as ui from '@omne-harness/ui-kit'
import { expect, it } from 'vitest'
import { GIVEN_ENTRIES } from '../src/page/handed.ts'

const KINDS = ['part', 'function', 'value', 'type', 'object']

const entryOf = (name: string) => GIVEN_ENTRIES.find(entry => entry.name === name)

it('交给插件代码的每个名字查得到种类与声明', () => {
  const held = Object.keys(ui as Readonly<Record<string, unknown>>).map(name => `ui.${name}`)
  expect(held.length, '界面包交出了名字').toBeGreaterThan(200)
  const wrong: string[] = []
  for (const name of [...held, 'ui', 'React']) {
    const entry = entryOf(name)
    if (entry === undefined) {
      wrong.push(`${name}: 查不到`)
      continue
    }
    if (!KINDS.includes(entry.kind)) wrong.push(`${name}: 种类 ${entry.kind} 不是五种之一`)
    if (entry.says.trim() === '') wrong.push(`${name}: 没有声明`)
  }
  expect(wrong).toEqual([])
  console.log(`${String(GIVEN_ENTRIES.length)} 个名字，各有种类与声明`)
})

it('自述里凡不是类型的名字，运行时都真的在；类型只是说法，没有值', () => {
  const held = new Set(Object.keys(ui as Readonly<Record<string, unknown>>).map(n => `ui.${n}`))
  const under = GIVEN_ENTRIES.filter(entry => entry.name.startsWith('ui.'))
  const absent = under.filter(entry => entry.kind !== 'type' && !held.has(entry.name))
  expect(absent.map(entry => entry.name), '说有值却取不到').toEqual([])
  const valued = under.filter(entry => entry.kind === 'type' && held.has(entry.name))
  expect(valued.map(entry => entry.name), '说是类型却有值').toEqual([])
  expect(under.length - held.size, '类型的条数').toBeGreaterThan(0)
})

it('一个件说得出它收哪些属性，一个值说得出它是什么', () => {
  expect(entryOf('ui.Button')?.kind).toBe('part')
  expect(entryOf('ui.Button')?.says).toContain('variant')
  expect(entryOf('ui.AGE_TICK_MS')).toEqual({ name: 'ui.AGE_TICK_MS', kind: 'value', says: '30000' })
  expect(entryOf('React')?.kind).toBe('object')
})
