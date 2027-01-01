import type { Traced } from './edit-text.ts'
import { saidOf } from './excel-hanging.ts'
import type { Thing } from './facts.ts'
import type { OfficePackage, Relation } from './package.ts'
import { readPowerPoint, slidePaths } from './powerpoint.ts'
import { columnLetters } from './table-rows.ts'
import { below, branches, child, saidBy, treeOf, wordsIn, type Branch, type Kept } from './tree.ts'
import type { Strand, Unit } from './units.ts'
import { attributeOf } from './xml.ts'

const NOTHING = '<none/>'
const SHAPES = new Set(['sp', 'pic', 'graphicFrame', 'cxnSp', 'grpSp'])
const ITS_OWN: Kept = {
  without: new Set(['extLst', 'Fallback', 'txBody']),
  attribute: (_tag, name, value) =>
    ['dirty', 'err', 'lang', 'altLang', 'smtClean', 'smtId', 'noProof'].includes(name)
      ? undefined
      : value,
}
const NONE: Branch = { name: '', attributes: '', start: 0, inside: [] }
type Hung = Unit['hung'][number]

/** The words of a text body, paragraph by paragraph, and how they look. */
function wordsOf(bodies: readonly Branch[]): Pick<Unit, 'words' | 'looks' | 'manner'> {
  const words: string[] = []
  const looks: string[] = []
  const manner = new Set<string>()
  for (const body of bodies) {
    for (const each of branches(body)) {
      if (each.name !== 'p') {
        looks.push(saidBy(each, ITS_OWN))
        manner.add(saidBy(each, ITS_OWN))
        continue
      }
      const own = child(each, 'pPr')
      const shape = own === undefined ? '' : saidBy(own, ITS_OWN)
      looks.push(shape)
      manner.add(shape)
      let last: { said: string; length: number } | undefined
      for (const run of branches(each)) {
        if (run.name === 'pPr' || run.name === 'endParaRPr') continue
        const text =
          run.name === 'br'
            ? '\v'
            : run.name === 'r'
              ? wordsIn(child(run, 't') ?? NONE)
              : saidBy(run, ITS_OWN)
        const properties = child(run, 'rPr')
        const said = properties === undefined ? '' : saidBy(properties, ITS_OWN)
        words.push(text)
        if (text === '') continue
        manner.add(said)
        if (last?.said === said) last.length += text.length
        else looks.push(said)
        if (last?.said !== said) last = { said, length: text.length }
        looks[looks.length - 1] = `${String(last.length)}${said}`
      }
      words.push('\n')
    }
  }
  return {
    words: words.join('').trimEnd(),
    looks: looks.join('\n'),
    manner: [...manner].join('\n'),
  }
}

function hungIn(shape: Branch, linked: Kept): readonly Hung[] {
  const all: Hung[] = []
  for (const each of below(shape, ({ name }) => SHAPES.has(name))) {
    if (SHAPES.has(each.name)) continue
    if (each.name === 'blip') all.push({ what: '图片', said: saidBy(each, linked) })
    else if (each.name === 'chart') all.push({ what: '图表', said: saidBy(each, linked) })
    else if (each.name === 'oleObj' || each.name === 'relIds')
      all.push({ what: '嵌入对象', said: saidBy(each, linked) })
    else if (/^(?:video|audio|quickTime)File$/u.test(each.name))
      all.push({ what: '影音', said: saidBy(each, linked) })
  }
  return all
}

function shapeUnits(shape: Branch, at: string, linked: Kept): readonly Unit[] {
  const isPart = ({ name }: Branch) => SHAPES.has(name)
  const table = [...below(shape, isPart)].find(({ name }) => name === 'tbl')
  const own: Kept = {
    ...ITS_OWN,
    without: new Set([...ITS_OWN.without!, 'blip', 'chart', 'oleObj', 'relIds', 'tr', ...SHAPES]),
    attribute: (tag, name, value) =>
      tag === 'cNvPr' && name !== 'descr' && name !== 'hidden'
        ? undefined
        : ITS_OWN.attribute!(tag, name, value),
  }
  const frame = branches(shape)
    .map(each => saidBy(each, own))
    .join('')
  const text = wordsOf(branches(shape).filter(({ name }) => name === 'txBody'))
  const unit: Unit = {
    at,
    words: text.words,
    looks: `${frame}\n${text.looks}`,
    manner: `${frame}\n${text.manner}`,
    hung: hungIn(shape, linked),
  }
  if (table === undefined) return [unit]
  const cells = branches(table)
    .filter(({ name }) => name === 'tr')
    .flatMap((row, rowAt) =>
      branches(row)
        .filter(({ name }) => name === 'tc')
        .map((cell, cellAt): Unit => {
          const said = wordsOf(branches(cell).filter(({ name }) => name === 'txBody'))
          const around = `${saidBy({ ...row, inside: [] })}${saidBy(cell, ITS_OWN)}`
          return {
            at: `${at}!${columnLetters(cellAt + 1)}${String(rowAt + 1)}`,
            words: said.words,
            looks: `${around}\n${said.looks}`,
            manner: `${around}\n${said.manner}`,
            hung: [],
          }
        }),
    )
  return [unit, ...cells]
}

export type SlideFacts = Readonly<{ slides: readonly Strand[]; things: readonly Thing[] }>

const isOf =
  (wanted: string) =>
  ({ type, isOutside }: Relation): boolean =>
    type === wanted && !isOutside

/** The slide itself: whether it is shown, what stands behind everything on it, and what was said of it. */
function slideUnit(
  pack: OfficePackage,
  path: string,
  at: string,
  root: Branch,
  linked: Kept,
): Unit {
  const relations = pack.relationsOf(path)
  const layout = relations.find(({ type }) => type === 'slideLayout')?.target
  const besides = branches(root)
    .flatMap(each =>
      each.name === 'cSld' ? branches(each).filter(({ name }) => name === 'bg') : [each],
    )
    .filter(({ name }) => name !== 'extLst' && !SHAPES.has(name))
  const drawn = [
    layout === undefined ? '' : saidOf(pack, layout, 3),
    ...besides.map(each => saidBy(each, linked)),
  ].join('\n')
  return {
    at,
    words: ['0', 'false'].includes(attributeOf(root, 'show') ?? '') ? 'hidden' : '',
    looks: drawn,
    manner: drawn,
    hung: relations
      .filter(isOf('comments'))
      .map(({ target }) => ({ what: '批注', said: saidOf(pack, target, 3) })),
  }
}

/** What the speaker reads, without the number of the page. */
function notesUnits(
  pack: OfficePackage,
  path: string,
  placeOf: (path: string, shape: Branch) => string | undefined,
): readonly Unit[] {
  const notes = pack.relationsOf(path).find(isOf('notesSlide'))?.target
  if (notes === undefined) return []
  return [...below(treeOf(pack.text(notes) ?? NOTHING))].flatMap((shape): readonly Unit[] => {
    const at = placeOf(notes, shape)
    const isNumber = [...below(shape)].some(
      each => each.name === 'ph' && attributeOf(each, 'type') === 'sldNum',
    )
    if (shape.name !== 'sp' || at === undefined || isNumber) return []
    const said = wordsOf(branches(shape).filter(({ name }) => name === 'txBody'))
    return said.words === '' ? [] : [{ at, ...said, hung: [] }]
  })
}

const NO_SLIDE: Branch = { name: 'sld', attributes: '', start: 0, inside: [] }

export function slideFacts(pack: OfficePackage): SlideFacts {
  const places = new Map<string, string>()
  const keyOf = (path: string, start: number) => `${path}\n${String(start)}`
  const traced: Traced = (path, at, _pieces, start) => {
    const key = keyOf(path, start)
    if (!places.has(key)) places.set(key, at)
  }
  readPowerPoint(pack, Infinity, traced)
  const placeOf = (path: string, { start }: Branch) => places.get(keyOf(path, start))
  const linkedIn = (path: string): Kept => {
    const byId = new Map(pack.relationsOf(path).map(each => [each.id, each]))
    return {
      without: new Set(['extLst']),
      attribute(tag, name, value) {
        const to = name.startsWith('r:') ? byId.get(value) : undefined
        if (to === undefined) return ITS_OWN.attribute!(tag, name, value)
        return to.isOutside ? to.target : saidOf(pack, to.target)
      },
    }
  }
  const slides = slidePaths(pack).map((path, index): Strand => {
    const at = `第 ${String(index + 1)} 张`
    const [root = NO_SLIDE] = branches(treeOf(pack.text(path) ?? NOTHING))
    const linked = linkedIn(path)
    const counts = new Map<string, number>()
    const called = (shape: Branch): string => {
      const place = placeOf(path, shape)
      if (place !== undefined) return place
      const what = shape.name === 'grpSp' ? '组合' : '连接线'
      const count = (counts.get(what) ?? 0) + 1
      counts.set(what, count)
      return `${at} › ${what} ${String(count)}`
    }
    const shapes = [...below(root, ({ name }) => name === 'Fallback')].filter(({ name }) =>
      SHAPES.has(name),
    )
    return {
      name: path,
      isBeside: false,
      units: [
        slideUnit(pack, path, at, root, linked),
        ...shapes.flatMap(shape => shapeUnits(shape, called(shape), linked)),
        ...notesUnits(pack, path, placeOf),
      ],
    }
  })
  const [main] = branches(treeOf(pack.text(pack.main) ?? NOTHING))
  const size = main === undefined ? undefined : child(main, 'sldSz')
  const macros = pack.relationsOf(pack.main).find(({ type }) => type === 'vbaProject')?.target
  return {
    slides,
    things: [
      ...(size === undefined ? [] : [{ at: '页面大小', what: 'page setup', said: saidBy(size) }]),
      ...(macros === undefined || pack.nameOf(macros) === undefined
        ? []
        : [{ at: '宏', what: 'macros', said: saidOf(pack, macros) }]),
    ],
  }
}
