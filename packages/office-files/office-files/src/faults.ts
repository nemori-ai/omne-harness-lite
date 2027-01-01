import type { OfficePackage } from './package.ts'
import { attributeOf, BadXml, readXml, xmlText } from './xml.ts'
import { unpacked } from './zip.ts'

/** Cells that stand in no row, and rows that do not go on from the one before: no program for sheets opens that. */
function sheetFaults(source: string): string | undefined {
  const within: string[] = []
  let [row, fault] = [0, undefined as string | undefined]
  readXml(source, {
    open(tag) {
      const parent = within.at(-1)
      within.push(tag.name)
      // Where a control stands is told in tags called `row` too: only these hold cells.
      const isAstray = parent === 'worksheet' || parent === 'row' || parent === 'sheetData'
      if (tag.name === 'c' && parent !== 'row' && isAstray) fault ??= 'a cell outside a row'
      if (tag.name !== 'row' || !isAstray) return
      const number = Number(attributeOf(tag, 'r') ?? row + 1)
      if (parent !== 'sheetData' || number <= row) fault ??= 'rows out of order'
      row = number
    },
    close: () => void within.pop(),
  })
  return fault
}

/** What keeps a file from being opened: parts that are pointed at and missing, or are not what they should be. */
export function faultsOf(pack: OfficePackage): readonly string[] {
  const faults: string[] = []
  for (const [name, entry] of pack.entries) {
    try {
      if (/\.rels$/iu.test(name)) {
        const from = name.replace(/_rels\/([^/]*)\.rels$/iu, '$1')
        for (const { type, target, isOutside } of pack.relationsOf(from))
          if (!isOutside && type !== 'hyperlink' && pack.nameOf(target) === undefined)
            faults.push(`${from === '' ? 'the file' : from}: ${target} is missing`)
      } else if (/\.xml$/iu.test(name)) {
        const bytes = unpacked(entry)
        if (bytes === undefined) faults.push(`${name}: cannot be unpacked`)
        else if (/worksheets\/[^/]+$/iu.test(name)) {
          const fault = sheetFaults(xmlText(bytes))
          if (fault !== undefined) faults.push(`${name}: ${fault}`)
        } else readXml(xmlText(bytes), {})
      }
    } catch (error) {
      if (!(error instanceof BadXml)) throw error
      faults.push(`${name}: ${error.message}`)
    }
  }
  return faults
}
