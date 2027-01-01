import { saidOf } from './excel-hanging.ts'
import type { Thing } from './facts.ts'
import type { OfficePackage } from './package.ts'
import {
  below,
  branches,
  child,
  saidBy,
  treeOf,
  valueOf,
  wordsIn,
  type Branch,
  type Kept,
} from './tree.ts'
import type { Strand, Unit } from './units.ts'
import { readWord } from './word.ts'
import { attributeOf } from './xml.ts'

const NOTHING = '<none/>'
/** What Word notes for itself while somebody writes, and what a program may leave out of it. */
const ITS_OWN: Kept = {
  without: new Set([
    'proofErr',
    'lastRenderedPageBreak',
    'bookmarkStart',
    'bookmarkEnd',
    'noProof',
    'lang',
    'rPrChange',
    'pPrChange',
    'tblPrChange',
    'trPrChange',
    'tcPrChange',
    'sectPrChange',
  ]),
  attribute: (_tag, name, value) =>
    /^w:rsid|^w14:|^w:hint$|^(?:\w+:)?id$/u.test(name) && name !== 'r:id' ? undefined : value,
}
const BOXED = new Set(['txbxContent', 'Fallback'])
const HUNG: Readonly<Record<string, string>> = { drawing: '图片', pict: '图片', object: '嵌入对象' }

type Notes = Readonly<{ said(kind: string, id: string): string }>

function unitOf(paragraph: Branch, at: string, around: string, notes: Notes, linked: Kept): Unit {
  const words: string[] = []
  const runs: { looks: string; length: number }[] = []
  const hung: { what: string; said: string }[] = []
  const say = (text: string, looks: string) => {
    words.push(text)
    const last = runs.at(-1)
    if (last?.looks === looks) last.length += text.length
    else if (text !== '') runs.push({ looks, length: text.length })
  }
  const walk = (of: Branch, looks: string): void => {
    for (const each of branches(of)) {
      if (each.name === 'pPr' || each.name === 'rPr' || BOXED.has(each.name)) continue
      if (each.name === 'r') {
        const own = child(each, 'rPr')
        walk(each, own === undefined ? '' : saidBy(own, ITS_OWN))
      } else if (each.name === 't') say(wordsIn(each), looks)
      else if (each.name === 'delText') say(wordsIn(each), looks)
      else if (each.name === 'instrText') say(`{${wordsIn(each).trim()}}`, looks)
      else if (['tab', 'br', 'cr', 'noBreakHyphen', 'softHyphen', 'ptab'].includes(each.name))
        say(saidBy(each, ITS_OWN), looks)
      else if (each.name === 'sym') say(saidBy(each, ITS_OWN), looks)
      else if (each.name === 'oMath') say(saidBy(each, ITS_OWN), looks)
      else if (['ins', 'del', 'moveFrom', 'moveTo'].includes(each.name)) {
        say(`<${each.name}>`, looks)
        walk(each, looks)
        say('</>', looks)
      } else if (each.name === 'hyperlink' || each.name === 'fldSimple') {
        const { attributes, name, start } = each
        say(saidBy({ attributes, name, start, inside: [] }, linked), looks)
        walk(each, looks)
      } else if (HUNG[each.name] !== undefined) {
        const isChart = [...below(each)].some(({ name }) => name === 'chart')
        hung.push({ what: isChart ? '图表' : HUNG[each.name]!, said: saidBy(each, linked) })
      } else if (/^(?:footnote|endnote|comment)Reference$/u.test(each.name)) {
        const kind = each.name.replace('Reference', '')
        const what = { footnote: '脚注', endnote: '尾注', comment: '批注' }[kind]!
        hung.push({ what, said: notes.said(kind, attributeOf(each, 'w:id') ?? '') })
      } else walk(each, looks)
    }
  }
  walk(paragraph, '')
  const own = child(paragraph, 'pPr')
  const shape =
    own === undefined
      ? ''
      : saidBy(own, { ...ITS_OWN, without: new Set([...ITS_OWN.without!, 'sectPr', 'rPr']) })
  return {
    at,
    words: words.join(''),
    looks: [around, shape, ...runs.map(({ looks, length }) => `${String(length)}${looks}`)].join(
      '\n',
    ),
    manner: [around, shape, ...new Set(runs.map(({ looks }) => looks))].join('\n'),
    hung,
  }
}

/** The properties of a table, a row and a cell stand with the first paragraph after them. */
const AROUND = new Set(['tblPr', 'tblGrid', 'trPr', 'tcPr', 'sdtPr'])

function unitsOf(
  root: Branch,
  at: (start: number) => string,
  notes: Notes,
  linked: Kept,
): readonly Unit[] {
  const units: Unit[] = []
  let around = ''
  for (const each of below(root, ({ name }) => name === 'Fallback')) {
    if (AROUND.has(each.name)) around += saidBy(each, ITS_OWN)
    if (each.name !== 'p') continue
    units.push(unitOf(each, at(each.start), around, notes, linked))
    around = ''
  }
  return units
}

const BESIDE: Readonly<Record<string, string>> = {
  header: '页眉',
  footer: '页脚',
  footnotes: '脚注',
  endnotes: '尾注',
}

export type WordFacts = Readonly<{ strands: readonly Strand[]; things: readonly Thing[] }>

export function wordFacts(pack: OfficePackage): WordFacts {
  const places = new Map<string, string>()
  readWord(
    pack,
    Infinity,
    (path, at, _pieces, start) => void places.set(`${path}\n${String(start)}`, at),
  )
  const relations = pack.relationsOf(pack.main).filter(({ isOutside }) => !isOutside)
  const treeAt = (path: string | undefined) =>
    treeOf((path === undefined ? undefined : pack.text(path)) ?? NOTHING)
  const partOf = (type: string) => relations.find(each => each.type === type)?.target
  const noted = new Map(
    [...below(treeAt(partOf('comments')))]
      .filter(({ name }) => name === 'comment')
      .map((each): [string, string] => [
        `comment ${attributeOf(each, 'w:id') ?? ''}`,
        `${attributeOf(each, 'w:author') ?? ''}:${wordsIn(each).trim()}`,
      ]),
  )
  const notes: Notes = { said: (kind, id) => noted.get(`${kind} ${id}`) ?? '' }
  const linkedIn = (path: string): Kept => {
    const byId = new Map(pack.relationsOf(path).map(each => [each.id, each]))
    return {
      without: new Set([...ITS_OWN.without!, ...BOXED]),
      attribute(tag, name, value) {
        const to = name.startsWith('r:') ? byId.get(value) : undefined
        if (to !== undefined) return to.isOutside ? to.target : saidOf(pack, to.target)
        return tag === 'docPr' || tag === 'cNvPr' ? undefined : ITS_OWN.attribute!(tag, name, value)
      },
    }
  }
  const strandOf = (
    path: string,
    name: string,
    isBeside: boolean,
    tree = treeAt(path),
  ): Strand => ({
    name,
    isBeside,
    units: unitsOf(
      tree,
      start => places.get(`${path}\n${String(start)}`) ?? name,
      notes,
      linkedIn(path),
    ),
  })
  const body = treeAt(pack.main)
  const counts = new Map<string, number>()
  const beside = relations.flatMap(({ type, target }) => {
    const name = BESIDE[type]
    if (name === undefined) return []
    const count = (counts.get(type) ?? 0) + 1
    counts.set(type, count)
    return [strandOf(target, `${name} ${String(count)}`, true)]
  })
  return {
    strands: [strandOf(pack.main, '', false, body), ...beside],
    things: [
      ...setUp(body),
      ...stylesOf(treeAt(partOf('styles')), body),
      ...listsOf(treeAt(partOf('numbering')), body),
      ...kept(pack),
    ],
  }
}

const setUp = (body: Branch): readonly Thing[] =>
  [...below(body)]
    .filter(({ name }) => name === 'sectPr')
    .map((each, index) => ({
      at: `版面 ${String(index + 1)}`,
      what: 'page setup',
      said: saidBy(each, {
        ...ITS_OWN,
        without: new Set(['headerReference', 'footerReference', ...ITS_OWN.without!]),
      }),
    }))

const STYLED = new Set(['pStyle', 'rStyle', 'tblStyle'])
/** The styles the text uses, and those they are made from. */
function stylesOf(styles: Branch, body: Branch): readonly Thing[] {
  const all = new Map(
    [...below(styles)]
      .filter(({ name }) => name === 'style')
      .map(each => [attributeOf(each, 'w:styleId') ?? '', each]),
  )
  const defaults = [...below(styles)].find(({ name }) => name === 'docDefaults')
  const used = new Set<string>()
  const use = (id: string | undefined): void => {
    if (id === undefined || used.has(id)) return
    used.add(id)
    const style = all.get(id)
    if (style !== undefined) use(valueOf(child(style, 'basedOn')))
  }
  for (const each of all.values())
    if (attributeOf(each, 'w:default') === '1') use(attributeOf(each, 'w:styleId'))
  for (const each of below(body)) if (STYLED.has(each.name)) use(valueOf(each))
  const without = new Set([
    ...ITS_OWN.without!,
    'uiPriority',
    'qFormat',
    'semiHidden',
    'unhideWhenUsed',
    'rsid',
    'link',
    'next',
    'locked',
    'aliases',
  ])
  return [
    ...(defaults === undefined
      ? []
      : [{ at: '默认的样式', what: 'style', said: saidBy(defaults, ITS_OWN) }]),
    ...[...used].flatMap(id => {
      const style = all.get(id)
      if (style === undefined) return []
      return [
        {
          at: `样式 ${valueOf(child(style, 'name')) ?? id}`,
          what: 'style',
          said: saidBy(style, { ...ITS_OWN, without }),
        },
      ]
    }),
  ]
}

function listsOf(numbering: Branch, body: Branch): readonly Thing[] {
  const under = (name: string, id: string) =>
    new Map(
      [...below(numbering)]
        .filter(each => each.name === name)
        .map(each => [attributeOf(each, id) ?? '', each]),
    )
  const [lists, shapes] = [under('num', 'w:numId'), under('abstractNum', 'w:abstractNumId')]
  const used = new Set(
    [...below(body)].filter(({ name }) => name === 'numId').map(each => valueOf(each)!),
  )
  const without = new Set([...ITS_OWN.without!, 'nsid', 'tmpl', 'abstractNumId'])
  return [...used].flatMap(id => {
    const list = lists.get(id)
    if (list === undefined) return []
    const shape = shapes.get(valueOf(child(list, 'abstractNumId')) ?? '')
    const said = [list, ...(shape === undefined ? [] : [shape])].map(each =>
      saidBy(each, { ...ITS_OWN, without }),
    )
    return [{ at: `编号 ${id}`, what: 'numbering', said: said.join('') }]
  })
}

/** What a file is set to, and its macros. */
function kept(pack: OfficePackage): readonly Thing[] {
  const relations = pack.relationsOf(pack.main)
  const settings = relations.find(({ type }) => type === 'settings')?.target
  const macros = relations.find(({ type }) => type === 'vbaProject')?.target
  const tree = treeOf((settings === undefined ? undefined : pack.text(settings)) ?? NOTHING)
  return [
    ...[...below(tree)]
      .filter(({ name }) => name === 'documentProtection' || name === 'trackRevisions')
      .map(each => ({ at: '设置', what: each.name, said: saidBy(each, ITS_OWN) })),
    ...(macros === undefined || pack.nameOf(macros) === undefined
      ? []
      : [{ at: '宏', what: 'macros', said: saidOf(pack, macros) }]),
  ]
}
