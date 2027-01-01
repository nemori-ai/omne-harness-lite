import { canonicals, type Canon } from './canonical.ts'
import { only } from './excel-hanging.ts'
import type { Thing } from './facts.ts'

/** A sheet but for its cells, which are most of it and are read on their own. */
function withoutCells(source: string): string {
  const start = source.search(/<(?:[\w.-]+:)?sheetData\s*>/u)
  const last = source.lastIndexOf('sheetData>')
  return start < 0 ? source : source.slice(0, start) + source.slice(last + 'sheetData>'.length)
}

const inOrder = (ranges: string) => ranges.trim().split(/\s+/u).sort().join(' ')

/** What holds for a sheet besides its cells: what may be written into it, how it is shown, printed and kept. */
export function settingsOf(
  name: string,
  source: string,
  ruleLooks: (id: string) => string,
): readonly Thing[] {
  const beside = withoutCells(source)
  const things: Thing[] = []
  const add = (at: string, what: string, said: string) =>
    things.push({ at: `${name}!${at}`, what, said })
  const hang = (at: string, what: string, said: string) =>
    things.push({ at: `${name} › ${at}`, what, said })
  const say = (at: string, what: string, wanted: string, canon: Canon) => {
    for (const each of canonicals(beside, tag => tag === wanted, canon)) hang(at, what, each.said)
  }
  const rules = new Map<string, string[]>()
  const ranged: Canon = {
    attribute: (_tag, attribute, given) => {
      if (['priority', 'id', 'xr:uid'].includes(attribute)) return undefined
      if (attribute === 'dxfId') return ruleLooks(given)
      if (attribute === 'sqref') return inOrder(given)
      return ['0', 'false'].includes(given) ? undefined : given
    },
  }
  for (const wanted of ['dataValidation', 'conditionalFormatting'])
    for (const each of canonicals(beside, tag => tag === wanted, ranged)) {
      const at = /sqref="([^"]*)"/u.exec(each.said)?.[1] ?? ''
      const key = `${wanted} ${at}`
      rules.set(key, [...(rules.get(key) ?? []), each.said])
    }
  for (const [key, all] of rules) {
    const [what, ...at] = key.split(' ')
    const called = what === 'dataValidation' ? 'allowed values' : 'conditional format'
    add(at.join(','), called, all.sort().join(''))
  }
  for (const each of canonicals(beside, (_, within) => within.at(-1) === 'headerFooter'))
    if (each.said !== `<${each.name}></>`)
      hang(
        each.name.endsWith('Header') ? '页眉' : '页脚',
        'header or footer',
        each.said.replace(/(?<=>[^<]*)\s+/gu, ''),
      )
  say('冻结的窗格', 'frozen panes', 'pane', {
    attribute: (_t, n, v) =>
      n === 'activePane' || n === 'topLeftCell' || v === 'split' ? undefined : v,
  })
  say('筛选', 'filter', 'autoFilter', ranged)
  for (const each of canonicals(beside, tag => tag === 'sheetProtection', {
    attribute: only('sheet'),
  }))
    if (each.said.includes('"1"')) hang('保护', 'protection', each.said)
  say('迷你图', 'sparklines', 'sparklineGroup', ranged)
  return things
}
