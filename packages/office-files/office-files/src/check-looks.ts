import { slidePaths } from './powerpoint.ts'
import type { Finding } from './check.ts'
import type { OfficePackage } from './package.ts'
import type { Reading } from './reading.ts'
import { partOf } from './excel.ts'
import { below, branches, child, treeOf, valueOf, type Branch } from './tree.ts'
import { attributeOf } from './xml.ts'

const NOTHING = '<none/>'
const isOn = (of: Branch | undefined, otherwise = false) => {
  const value = valueOf(of, 'val')
  return of === undefined ? otherwise : !['0', 'false'].includes(value ?? '1')
}

/** What who reads a chart misses in it. */
function missedIn(source: string): readonly string[] {
  const all = [...below(treeOf(source))]
  const chart = all.find(({ name }) => name === 'chart')
  const plot = chart === undefined ? undefined : child(chart, 'plotArea')
  if (chart === undefined || plot === undefined) return []
  const inPlot = [...below(plot)]
  const series = inPlot.filter(({ name }) => name === 'ser').length
  const has = (name: string) => inPlot.some(each => each.name === name && isOn(each))
  // A chart of one series that says nothing of a title is shown with the name of that series.
  const isNamedBySeries = series === 1 && !isOn(child(chart, 'autoTitleDeleted'))
  const isPie = branches(plot).some(({ name }) => /^(?:pie|doughnut|ofPie)/u.test(name))
  const isTold = isPie ? has('showCatName') : series < 2 || has('showSerName')
  const axes = branches(plot).filter(each => each.name === 'valAx' && !isOn(child(each, 'delete')))
  const isMeasured = (axis: Branch) =>
    child(axis, 'title') !== undefined ||
    child(axis, 'dispUnits') !== undefined ||
    /[%¥$€£元万亿]|"/u.test(attributeOf(child(axis, 'numFmt') ?? axis, 'formatCode') ?? '')
  return [
    ...(child(chart, 'title') === undefined && !isNamedBySeries ? ['a title'] : []),
    ...(axes.every(isMeasured) ? [] : ['the unit of its numbers']),
    ...(child(chart, 'legend') === undefined && !isTold ? ['a legend'] : []),
  ]
}

export function bareCharts(pack: OfficePackage, reading: Reading): readonly Finding[] {
  return reading.sections.flatMap(({ lines }) =>
    lines.flatMap(({ at, chartPart }) => {
      const missed = chartPart === undefined ? [] : missedIn(pack.text(chartPart) ?? NOTHING)
      return missed.length === 0 ? [] : [{ at, says: `a chart without ${missed.join(', ')}` }]
    }),
  )
}

/** Fonts that come with Windows or with Office on a Mac, or that other programs put one of the same width for. */
const COMMON = new Set(
  (
    'microsoft sans serif,ms sans serif,lucida sans unicode,aptos,aptos display,aptos narrow,arial,arial black,arial narrow,book antiqua,calibri,calibri light,cambria,cambria math,candara,century gothic,comic sans ms,consolas,constantia,corbel,courier,courier new,garamond,georgia,helvetica,impact,lucida console,palatino linotype,segoe ui,symbol,tahoma,times,times new roman,trebuchet ms,verdana,webdings,wingdings,wingdings 2,wingdings 3,' +
    'simsun,nsimsun,simhei,kaiti,fangsong,dengxian,microsoft yahei,microsoft yahei ui,microsoft jhenghei,pmingliu,mingliu,ms gothic,ms mincho,ms pgothic,ms pmincho,yu gothic,yu gothic light,yu mincho,meiryo,malgun gothic,batang,gulim,' +
    '宋体,新宋体,黑体,楷体,仿宋,等线,等线 light,微软雅黑,微软雅黑 light,新細明體,細明體,微軟正黑體,ms 明朝,ms ゴシック,ms pゴシック,ms p明朝,游ゴシック,游ゴシック light,游明朝,맑은 고딕,돋움,굴림,바탕'
  ).split(','),
)
const FONTS = /^(?:latin|ea|cs|rFonts|name|rFont)$/u

function fontsIn(source: string, fonts: Set<string>, isIn: (tag: Branch) => boolean): void {
  for (const each of below(treeOf(source))) {
    if (!FONTS.test(each.name) || !isIn(each)) continue
    const names = ['typeface', 'val', 'w:ascii', 'w:hAnsi', 'w:eastAsia'].map(attribute =>
      attributeOf(each, attribute),
    )
    for (const name of names) if (name !== undefined && !/^(?:\+|$)/u.test(name)) fonts.add(name)
  }
}

const EFFECTS: Readonly<Record<string, string>> = {
  anim: 'animation',
  animEffect: 'animation',
  animMotion: 'animation',
  animScale: 'animation',
  transition: 'a transition',
  scene3d: '3D',
  sp3d: '3D',
  glow: 'glow',
  reflection: 'a reflection',
  relIds: 'a SmartArt diagram',
  sparklineGroup: 'sparklines',
  slicerList: 'slicers',
}
const effectsIn = (source: string) => [
  ...new Set(
    [...below(treeOf(source))].flatMap(({ name }) =>
      Object.hasOwn(EFFECTS, name) ? [EFFECTS[name]!] : [],
    ),
  ),
]

/** What another program, or another computer, may show in another way. */
export function otherwiseShown(
  pack: OfficePackage,
  functions: ReadonlyMap<string, string>,
): readonly Finding[] {
  const fonts = new Set<string>()
  const relations = pack.relationsOf(pack.main)
  const styles = partOf(relations, 'styles')
  const places: (readonly [at: string, path: string])[] =
    pack.kind === 'powerpoint'
      ? slidePaths(pack).map((path, index) => [`第 ${String(index + 1)} 张`, path])
      : [['', pack.main]]
  const found: Finding[] = []
  const effects = new Map<string, readonly string[]>()
  for (const [at, path] of places) {
    const source = pack.text(path) ?? NOTHING
    fontsIn(source, fonts, () => true)
    for (const effect of effectsIn(source))
      effects.set(effect, [...(effects.get(effect) ?? []), at])
  }
  for (const [effect, [at, ...others]] of effects)
    found.push({
      at: at!,
      says: `${effect}${others.length === 0 ? '' : `, as in ${String(others.length)} more place${others.length === 1 ? '' : 's'}`}`,
    })
  if (pack.kind === 'excel' && styles !== undefined)
    fontsIn(pack.text(styles) ?? NOTHING, fonts, () => true)
  for (const [name, at] of functions)
    found.push({ at, says: `${name}: a function that older and other programs may not know` })
  for (const font of fonts)
    if (!COMMON.has(font.normalize('NFKC').toLowerCase()))
      found.push({ at: '', says: `the font ${font}, which not every computer has` })
  return found
}
