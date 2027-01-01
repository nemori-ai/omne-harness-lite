import { canonicals, type Canon } from './canonical.ts'
import type { Thing } from './facts.ts'
import type { OfficePackage, Relation } from './package.ts'
import { oneLine } from './reading.ts'
import { attributeOf, readTags } from './xml.ts'
import { crcOf, unpacked } from './zip.ts'

const NOTHING = '<none/>'
const CACHED = new Set(['numCache', 'strCache', 'multiLvlStrCache', 'extLst', 'style'])
const isXml = (path: string) => /\.(?:xml|vml|rels)$/iu.test(path)

/** What a part says with all it hangs on, and not by which names they are kept. */
export function saidOf(pack: OfficePackage, path: string, depth = 0): string {
  const entry = pack.entries.get(pack.nameOf(path) ?? '')
  if (entry === undefined) return 'missing'
  if (!isXml(path))
    return `${String(entry.expandedBytes)}:${String(crcOf(unpacked(entry) ?? new Uint8Array()))}`
  return canonicals(pack.text(path)!, (_, within) => within.length === 0, linked(pack, path, depth))
    .map(({ said }) => said)
    .join('')
}

function linked(pack: OfficePackage, path: string, depth: number): Canon {
  const byId = new Map(pack.relationsOf(path).map(relation => [relation.id, relation]))
  return {
    without: CACHED,
    attribute(_tag, name, value) {
      if (/^(?:id|uid)$/u.test(name) || name.endsWith(':uid')) return undefined
      if (!name.includes(':')) return value
      const to = byId.get(value)
      if (to === undefined) return value
      if (to.isOutside) return to.target
      return depth > 3 ? 'deeper' : saidOf(pack, to.target, depth + 1)
    },
  }
}

export const only =
  (...kept: readonly string[]): NonNullable<Canon['attribute']> =>
  (_tag, name, value) =>
    kept.includes(name) && !(name === 'headerRowCount' && value === '1') ? value : undefined
/** Of these a program writes much that is its own: what is compared is what a person set up. */
const TOLD_OF: Readonly<Record<string, Canon>> = {
  table: {
    without: new Set(['extLst', 'tableStyleInfo', 'autoFilter', 'sortState']),
    attribute: only('displayName', 'ref', 'name', 'headerRowCount', 'totalsRowCount'),
  },
  pivotTable: {
    without: new Set(['extLst', 'items', 'rowItems', 'colItems', 'formats', 'pivotTableStyleInfo']),
    attribute: (tag, name, value) =>
      value === 'sum'
        ? undefined
        : only('name', 'ref', 'axis', 'fld', 'x', 'subtotal')(tag, name, value),
  },
  externalLink: {
    without: new Set(['extLst', 'sheetDataSet', 'definedNames', 'alternateUrls']),
    attribute: only('val'),
  },
}
export function ofKind(pack: OfficePackage, type: string, path: string): string {
  const canon = TOLD_OF[type]
  if (canon === undefined) return saidOf(pack, path)
  const to = type === 'externalLink' ? pack.relationsOf(path).map(({ target }) => target) : []
  const all = canonicals(pack.text(path) ?? NOTHING, (_, within) => within.length === 0, canon)
  return [...to, ...all.map(({ said }) => said)].join(' ')
}

/** Where a drawing stands and what it is, without what a program adds by itself. */
function drawnSaid(what: string, said: string): string {
  if (what === '图表')
    return said.slice(0, said.indexOf('<graphicFrame')) + said.slice(said.indexOf('<chart '))
  return said.replace(
    /<ln><prstDash val="solid"><\/><\/>| macro=""|<clientData[^>]*><\/>|<cNvPr [^>]*><\/>/gu,
    '',
  )
}

const ANCHORS = new Set(['twoCellAnchor', 'oneCellAnchor', 'absoluteAnchor'])
const DRAWN: readonly (readonly [RegExp, string])[] = [
  [/<chart /u, '图表'],
  [/<pic>/u, '图片'],
  [/<(?:sp|cxnSp|grpSp)[ >]/u, '形状'],
]

/** How many shapes with words in them one drawing holds: reading counts them one by one. */
const wordedShapes = (said: string): number =>
  said
    .split(/<sp[ >]/u)
    .slice(1)
    .filter(each => /<t[^>]*>\s*[^<\s]/u.test(each)).length

/** What a relation of a sheet brings: drawings, comments, tables and the like. */
export function hanging(pack: OfficePackage, name: string, relation: Relation): readonly Thing[] {
  const things: Thing[] = []
  const { type, target, isOutside } = relation
  if (isOutside) return things
  const source = () => pack.text(target) ?? NOTHING
  if (type === 'drawing') {
    const counts = new Map<string, number>()
    for (const { said } of canonicals(source(), tag => ANCHORS.has(tag), linked(pack, target, 0))) {
      const boxes = wordedShapes(said)
      const what = boxes > 0 ? '文本框' : (DRAWN.find(([says]) => says.test(said))?.[1] ?? '形状')
      const count = (counts.get(what) ?? 0) + 1
      counts.set(what, count + Math.max(0, boxes - 1))
      things.push({
        at: `${name} › ${what} ${String(count)}`,
        what,
        said: drawnSaid(what, said),
      })
    }
  } else if (type === 'comments') {
    let at = ''
    let said = ''
    readTags(source(), {
      opened: {
        comment(tag) {
          at = attributeOf(tag, 'ref') ?? ''
          said = ''
        },
      },
      text(value, within) {
        if (within.at(-1) === 't') said += value
      },
      closed: {
        comment: () =>
          void things.push({ at: `${name}!${at}`, what: 'comment', said: oneLine(said) }),
      },
    })
  } else if (type === 'vmlDrawing') {
    const controls = source().match(/ObjectType="(?!Note")\w+"/gu) ?? []
    controls.forEach((said, index) =>
      things.push({ at: `${name} › 控件 ${String(index + 1)}`, what: 'control', said }),
    )
  } else if (!['printerSettings', 'ctrlProp', 'control'].includes(type))
    things.push({
      at: `${name} › ${calledBy(pack, type, target)}`,
      what: type,
      said: ofKind(pack, type, target),
    })
  return things
}

const CALLED: Readonly<Record<string, string>> = { table: '表格', pivotTable: '透视表' }
function calledBy(pack: OfficePackage, type: string, path: string): string {
  const called = CALLED[type]
  if (called === undefined) return type
  let name = ''
  readTags(pack.text(path) ?? NOTHING, {
    opened: {
      table: tag => void (name = attributeOf(tag, 'displayName') ?? ''),
      pivotTableDefinition: tag => void (name = attributeOf(tag, 'name') ?? ''),
    },
  })
  return `${called} ${name}`.trim()
}
