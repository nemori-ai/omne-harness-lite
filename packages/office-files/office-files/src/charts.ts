import type { OfficePackage } from './package.ts'
import { oneLine } from './reading.ts'
import { readXml } from './xml.ts'

const PLOTS = /^(area|bar|bubble|doughnut|line|ofPie|pie|radar|scatter|stock|surface)(3D)?Chart$/u

const VALUES = ['val', 'xVal', 'yVal', 'bubbleSize']

/** What a chart says in words: what it is, its title, and where each of its series takes its numbers. */
export function chartText(pack: OfficePackage, path: string): string {
  const source = pack.text(path)
  if (source === undefined) return 'chart'
  const within: string[] = []
  const kinds = new Set<string>()
  const ranges: string[] = []
  let title = ''
  let formula = ''
  readXml(source, {
    open({ name }) {
      within.push(name)
      const plot = PLOTS.exec(name)
      if (plot) kinds.add(plot[1]!)
      if (name === 'f') formula = ''
    },
    text(value) {
      const name = within.at(-1)
      if (name === 'f') formula += value
      const isTitle = within.includes('title') && !within.includes('plotArea')
      if ((name === 't' || name === 'v') && isTitle) title += value
    },
    close(name) {
      within.pop()
      if (name === 'f' && VALUES.some(each => within.includes(each))) ranges.push(formula)
    },
  })
  const what = kinds.size === 0 ? 'chart' : `chart (${[...kinds].join(', ')})`
  const said = title === '' ? 'no title' : JSON.stringify(oneLine(title))
  return `${what} ${said}${ranges.length === 0 ? '' : ` of ${[...new Set(ranges)].join(', ')}`}`
}
