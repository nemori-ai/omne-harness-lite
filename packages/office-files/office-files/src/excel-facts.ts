import { canonicals } from './canonical.ts'
import { numberKinds } from './excel-formats.ts'
import { readCells, withoutBlanks } from './excel-cells.ts'
import { hanging, ofKind, saidOf } from './excel-hanging.ts'
import { settingsOf } from './excel-settings.ts'
import { partOf, workbookOf } from './excel.ts'
import type { Thing, WorkbookFacts } from './facts.ts'
import { looksOf } from './looks.ts'
import type { OfficePackage } from './package.ts'
import { columnLetters } from './table-rows.ts'
import { readTags } from './xml.ts'

const NOTHING = '<none/>'

function textsOf(source: string) {
  const texts: { text: string; runs: string }[] = []
  let text = ''
  let hasRuns = false
  const runs = canonicals(source, tag => tag === 'si', { without: new Set(['rPh', 'phoneticPr']) })
  readTags(source, {
    opened: {
      si() {
        text = ''
        hasRuns = false
      },
      rPr: () => void (hasRuns = true),
    },
    text(value, within) {
      if (within.at(-1) === 't' && !within.includes('rPh')) text += value
    },
    closed: {
      si: () => void texts.push({ text, runs: hasRuns ? runs[texts.length]!.said : '' }),
    },
  })
  return texts
}

/** Parts of a workbook that say nothing to who reads it, or that are told of where they are used. */
const KNOWN = new Set([
  'worksheet',
  'chartsheet',
  'styles',
  'sharedStrings',
  'theme',
  'calcChain',
  'vbaProject',
  'person',
  'sheetMetadata',
  'customXml',
  'usernames',
  'revisionHeaders',
  'workbookmetadata',
  'docMetadata',
  'pivotCacheDefinition',
  'externalLinkPath',
])

export function workbookFacts(pack: OfficePackage): WorkbookFacts {
  const { sheets, names } = workbookOf(pack)
  const relations = pack.relationsOf(pack.main)
  const textsPath = partOf(relations, 'sharedStrings')
  const texts = textsOf((textsPath === undefined ? undefined : pack.text(textsPath)) ?? NOTHING)
  const looks = looksOf(pack, partOf(relations, 'styles'))
  const kindOf = numberKinds(pack, partOf(relations, 'styles'))
  const isDated = (style: string | undefined) => !['plain', 'percent'].includes(kindOf(style))
  const reading = { texts, looks: looks.cell, isDated }
  const all = sheets.map(({ name, path, state }) => {
    const source = (path === '' ? undefined : pack.text(path)) ?? NOTHING
    const hangs = path === '' ? [] : pack.relationsOf(path)
    const linkOf = (id: string) => hangs.find(each => each.id === id)?.target
    const { cells, merged, links, hiddenRows, hiddenColumns } = readCells(source, reading, linkOf)
    const own: Thing[] = [
      { at: name, what: 'sheet', said: state },
      ...merged.map(at => ({ at: `${name}!${at}`, what: 'merged cells', said: '' })),
      ...links.map(([at, said]) => ({ at: `${name}!${at}`, what: 'link', said })),
      ...hiddenRows.map(([from, to]) => ({
        at: `${name}!${String(from)}:${String(to)}`,
        what: 'hidden rows',
        said: '',
      })),
      ...hiddenColumns.map(([from, to]) => ({
        at: `${name}!${columnLetters(from)}:${columnLetters(to)}`,
        what: 'hidden columns',
        said: '',
      })),
      ...settingsOf(name, source, looks.rule),
      ...hangs.flatMap(relation => hanging(pack, name, relation)),
    ]
    return { facts: { name, cells }, things: own }
  })
  const things: Thing[] = names.map(({ at, text }) => ({
    at,
    what: 'name',
    said: withoutBlanks(text.replace(/^name for /u, '')),
  }))
  for (const { type, target, isOutside } of relations)
    if (!isOutside && !KNOWN.has(type))
      things.push({ at: target, what: type, said: ofKind(pack, type, target) })
  const macros = partOf(relations, 'vbaProject')
  if (macros !== undefined && pack.nameOf(macros) !== undefined)
    things.push({ at: '宏', what: 'macros', said: saidOf(pack, macros) })
  return {
    sheets: all.map(({ facts }) => facts),
    things: [...things, ...all.flatMap(each => each.things)],
  }
}
