import type { Finding } from './check.ts'
import { withoutBlanks } from './excel-cells.ts'
import { partOf, workbookOf } from './excel.ts'
import type { CellFact, SheetFacts } from './facts.ts'
import type { OfficePackage } from './package.ts'
import type { Reading } from './reading.ts'
import { below, branches, child, treeOf } from './tree.ts'
import { attributeOf, readTags } from './xml.ts'

const NOTHING = '<none/>'

/** What keeps another program from opening a file that Microsoft Office opens. */
export function shutElsewhere({
  kind,
  main,
  relationsOf,
  text,
}: OfficePackage): readonly Finding[] {
  const notes = relationsOf(main).find(({ type }) => type === 'notesMaster')
  if (kind !== 'powerpoint' || notes === undefined) return []
  let isListed = false
  readTags(text(main) ?? NOTHING, { opened: { notesMasterId: () => void (isListed = true) } })
  if (isListed) return []
  return [
    {
      at: '',
      says: `Keynote opens no file whose notes master is not listed: in ${main}, put <p:notesMasterIdLst><p:notesMasterId r:id="${notes.id}"/></p:notesMasterIdLst> right after </p:sldMasterIdLst>`,
    },
  ]
}

const JOINED =
  /"(<>|[<>]=?|=)"&((?:(?:'(?:[^']|'')+'|[^\s'"!(),;&<>=+*/^-]+)!)?\$?[A-Z]{1,3}\$?\d+)(?![\w(:.])/gu
/** The number format comes first in the looks of a cell, before what is told in tags. */
const HAS_WORDS = /^[^<]*"[^"]+"/u
const isNumber = ({ content, hasFormula, stored }: CellFact) =>
  (hasFormula ? stored : content)?.startsWith('n:') === true

function joinedConditions(sheets: readonly SheetFacts[]): readonly Finding[] {
  const cells = new Map(sheets.map(sheet => [withoutBlanks(sheet.name), sheet.cells]))
  const found = new Map<string, { at: string; says: string; times: number }>()
  for (const { name, cells: own } of sheets)
    for (const [place, { content, hasFormula }] of own) {
      if (!hasFormula) continue
      for (const [joined, , cell] of content.matchAll(JOINED)) {
        const cut = cell!.lastIndexOf('!')
        const sheet =
          cut < 0 ? name : cell!.slice(0, cut).replace(/^'|'$/gu, '').replace(/''/gu, "'")
        const taken = cells.get(withoutBlanks(sheet))?.get(cell!.slice(cut + 1).replaceAll('$', ''))
        if (taken === undefined || !isNumber(taken) || !HAS_WORDS.test(taken.looks)) continue
        const known = found.get(`${name}\n${joined}`)
        if (known !== undefined) known.times += 1
        else found.set(`${name}\n${joined}`, { at: `${name}!${place}`, says: joined, times: 1 })
      }
    }
  return [...found.values()].map(({ at, says, times }) => ({
    at,
    says: `${says}${times === 1 ? '' : `, in ${String(times)} formulas`}: Numbers compares with what that cell shows, not with its number, and counts wrong; give the cell a number format without words`,
  }))
}

function formulaRules(pack: OfficePackage): readonly Finding[] {
  return workbookOf(pack).sheets.flatMap(({ name, path }) => {
    const areas: string[] = []
    let area = ''
    readTags((path === '' ? undefined : pack.text(path)) ?? NOTHING, {
      opened: {
        conditionalFormatting: tag => void (area = attributeOf(tag, 'sqref') ?? ''),
        cfRule(tag) {
          if (attributeOf(tag, 'type') === 'expression' && !areas.includes(area)) areas.push(area)
        },
      },
    })
    return areas.length === 0
      ? []
      : [
          {
            at: `${name}!${areas[0]!}`,
            says: `colors that a formula decides${areas.length === 1 ? '' : `, as in ${String(areas.length - 1)} more places`}: Numbers leaves them out; what they tell has to stand in words too`,
          },
        ]
  })
}

const STUCK = /(?<![\w.])(?:TEXT|N)\(/u
function stuckValues(sheets: readonly SheetFacts[]): readonly Finding[] {
  for (const { name, cells } of sheets)
    for (const [place, { content, hasFormula }] of cells)
      if (hasFormula && STUCK.test(content.replace(/"[^"]*"/gu, '""')))
        return [
          {
            at: `${name}!${place}`,
            says: 'TEXT and N: Numbers keeps the last value and calculates it no more',
          },
        ]
  return []
}

function singledOut(pack: OfficePackage, reading: Reading): readonly Finding[] {
  return reading.sections.flatMap(({ lines }) =>
    lines.flatMap(({ at, chartPart }) => {
      const source = chartPart === undefined ? undefined : pack.text(chartPart)
      if (source === undefined) return []
      const all = [...below(treeOf(source))]
      const isByHand = all.some(each => each.name === 'dLbl' && child(each, 'tx') !== undefined)
      const bars = all.filter(({ name }) => name === 'barChart')
      const series = bars.flatMap(each => branches(each).filter(({ name }) => name === 'ser'))
      const isColored = series.some(each => {
        const colored = branches(each).filter(({ name }) => name === 'dPt').length
        const points = [...below(child(each, 'val') ?? each)].filter(({ name }) => name === 'pt')
        return colored > 0 && (series.length > 1 || colored < points.length)
      })
      return [
        ...(isByHand
          ? [
              {
                at,
                says: 'labels written by hand: Keynote shows another number in their place; let each label show its value',
              },
            ]
          : []),
        ...(isColored
          ? [
              {
                at,
                says: 'a bar with a color of its own: Keynote colors it like the others; put it into a series of its own',
              },
            ]
          : []),
      ]
    }),
  )
}

function wordedNumbers(pack: OfficePackage): readonly Finding[] {
  const relations = pack.relationsOf(pack.main)
  const textOf = (path: string | undefined) =>
    (path === undefined ? undefined : pack.text(path)) ?? NOTHING
  const used = new Set<string>()
  for (const path of [pack.main, partOf(relations, 'styles')])
    readTags(textOf(path), {
      opened: { numId: tag => void used.add(attributeOf(tag, 'w:val') ?? '') },
    })
  const worded = new Map<string, string>()
  const found = new Set<string>()
  let [abstract, list] = ['', '']
  readTags(textOf(partOf(relations, 'numbering')), {
    opened: {
      abstractNum: tag => void (abstract = attributeOf(tag, 'w:abstractNumId') ?? ''),
      lvlText(tag) {
        const says = attributeOf(tag, 'w:val') ?? ''
        if (/%\d/u.test(says) && /\p{L}/u.test(says) && !worded.has(abstract))
          worded.set(abstract, says)
      },
      num: tag => void (list = attributeOf(tag, 'w:numId') ?? ''),
      abstractNumId(tag) {
        const says = worded.get(attributeOf(tag, 'w:val') ?? '')
        if (used.has(list) && says !== undefined) found.add(says)
      },
    },
  })
  return [...found].map(says => ({
    at: '',
    says: `automatic numbers such as ${says}: Pages shows the number without the words`,
  }))
}

/** What is known to come out in another way in one other program, by having been opened there. */
export function otherwiseElsewhere(
  pack: OfficePackage,
  sheets: readonly SheetFacts[],
  reading: Reading,
): readonly Finding[] {
  if (pack.kind === 'word') return wordedNumbers(pack)
  return pack.kind === 'excel'
    ? [...joinedConditions(sheets), ...formulaRules(pack), ...stuckValues(sheets)]
    : singledOut(pack, reading)
}
