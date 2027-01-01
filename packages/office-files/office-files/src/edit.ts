import { editedSheet, type CellContent, type CellEdit, type CellRefusal } from './edit-excel.ts'
import { textEdits, type TextEdit, type TextRefusal } from './edit-text.ts'
import { workbookOf } from './excel.ts'
import { BadPart, openPackage, type OfficePackage } from './package.ts'
import { readPowerPoint } from './powerpoint.ts'
import { isXmlText, spliced, type Splice } from './splice.ts'
import { columnNumber } from './table-rows.ts'
import { readWord } from './word.ts'
import { attributeOf, BadXml, readXml } from './xml.ts'
import { repacked, type PackageLimits, type Unreadable } from './zip.ts'

/** A cell of a workbook gets other content; a text in one place of a document or a slide another wording. */
export type Edit = CellChange | TextEdit
type CellChange = Readonly<{ at: string }> & CellContent
/** `other-kind`: cells are changed in workbooks alone, wordings in the other two. */
export type EditRefusal = CellRefusal | TextRefusal | 'other-kind'
export type Refused = Readonly<{ at: string; why: EditRefusal }>
/** Every edit is made, or none. */
export type Edited = Readonly<{ bytes: Uint8Array }> | Readonly<{ refused: readonly Refused[] }>

const COLUMNS = 16_384
const ROWS = 1_048_576
const CELL_MOST = 32_767
const FORMULA_MOST = 8_192

function isWritable(content: CellContent): boolean {
  if ('formula' in content) {
    const { formula } = content
    return formula.trim() !== '' && formula.length <= FORMULA_MOST && isXmlText(formula)
  }
  const { value } = content
  if (typeof value === 'number') return Number.isFinite(value)
  return typeof value !== 'string' || (value.length <= CELL_MOST && isXmlText(value))
}

type Placed = Readonly<{ at: string; edit: CellEdit; path: string }>
type Sheets = ReturnType<typeof workbookOf>['sheets']

function placed(sheets: Sheets, { at, ...content }: CellChange): Placed | Refused {
  const mark = at.lastIndexOf('!')
  const sheet = sheets.find(({ name }) => name === at.slice(0, Math.max(0, mark)))
  const [, letters, digits] = /^([A-Z]{1,3})([1-9]\d{0,6})$/u.exec(at.slice(mark + 1)) ?? []
  const [column, row] = [columnNumber(letters ?? ''), Number(digits)]
  if (sheet === undefined || letters === undefined || column > COLUMNS || row > ROWS)
    return { at, why: 'not-found' }
  if (!isWritable(content)) return { at, why: 'not-writable' }
  return { at, edit: { row, column, content }, path: sheet.path }
}

/** The order of calculation without cells that hold no formula any more. Undefined: none is left in it. */
function chainWithout(source: string, gone: ReadonlySet<string>): string | undefined {
  const splices: Splice[] = []
  let sheet = ''
  let said = ''
  let left = 0
  readXml(source, {
    open(tag) {
      if (tag.name !== 'c') return
      sheet = attributeOf(tag, 'i') ?? sheet
      if (gone.has(`${sheet}!${attributeOf(tag, 'r') ?? ''}`)) {
        splices.push({ start: tag.start, end: tag.end, text: '' })
        return
      }
      left += 1
      if (attributeOf(tag, 'i') === undefined && said !== sheet) {
        const whole = source.slice(tag.start, tag.end)
        const text = whole.replace(/\s*\/?>$/u, mark => ` i="${sheet}"${mark}`)
        splices.push({ start: tag.start, end: tag.end, text })
      }
      said = sheet
    },
  })
  return left === 0 ? undefined : spliced(source, splices)
}

const utf8 = new TextEncoder()
export const partOf = (source: string): Uint8Array =>
  utf8.encode(source.replace(/^(<\?xml[^>]*?encoding=["'])utf-16[^"']*/iu, '$1UTF-8'))
export type Changed = Map<string, Uint8Array | undefined>

export function dropPart(pack: OfficePackage, path: string, changed: Changed): void {
  const without = (part: string, tagName: string, names: (target: string) => boolean) => {
    const source = pack.text(part)!
    const splices: Splice[] = []
    readXml(source, {
      open(tag) {
        const target = attributeOf(tag, tagName === 'Override' ? 'PartName' : 'Target') ?? ''
        if (tag.name === tagName && names(target))
          splices.push({ start: tag.start, end: tag.end, text: '' })
      },
    })
    changed.set(pack.nameOf(part)!, partOf(spliced(source, splices)))
  }
  const last = path.slice(path.lastIndexOf('/') + 1)
  const isIt = (target: string) => target.endsWith(last)
  without('[Content_Types].xml', 'Override', isIt)
  without(pack.relationsPathOf(pack.main), 'Relationship', isIt)
  changed.set(pack.nameOf(path)!, undefined)
}

function editedWorkbook(pack: OfficePackage, edits: readonly CellChange[]): Edited {
  const { sheets } = workbookOf(pack)
  const all = edits.map(edit => placed(sheets, edit))
  const refused = all.flatMap(each => ('why' in each ? [each] : []))
  const bySheet = new Map<string, Placed[]>()
  const met = new Set<string>()
  for (const each of all) {
    if ('why' in each) continue
    if (met.has(each.at)) refused.push({ at: each.at, why: 'twice' })
    met.add(each.at)
    bySheet.set(each.path, [...(bySheet.get(each.path) ?? []), each])
  }
  const changed: Changed = new Map()
  const unformed = new Set<string>()
  for (const [path, here] of bySheet) {
    const edited = editedSheet(
      pack,
      path,
      here.map(({ edit }) => edit),
    )
    if (!('source' in edited)) {
      for (const { edit, why } of edited)
        refused.push({ at: here.find(each => each.edit === edit)!.at, why })
      continue
    }
    changed.set(pack.nameOf(path)!, partOf(edited.source))
    const { id } = sheets.find(sheet => sheet.path === path)!
    for (const place of edited.unformed) unformed.add(`${id}!${place}`)
  }
  if (refused.length > 0) return { refused }
  const chain = pack.relationsOf(pack.main).find(({ type }) => type === 'calcChain')?.target
  const source = chain === undefined ? undefined : pack.text(chain)
  if (chain !== undefined && source !== undefined && unformed.size > 0) {
    const rest = chainWithout(source, unformed)
    if (rest === undefined) dropPart(pack, chain, changed)
    else changed.set(pack.nameOf(chain)!, partOf(rest))
  }
  return { bytes: repacked(pack.entries, changed) }
}

const isCell = (edit: Edit): edit is CellChange => !('from' in edit)

function editedText(pack: OfficePackage, edits: readonly TextEdit[]): Edited {
  const all = textEdits()
  const read = pack.kind === 'word' ? readWord : readPowerPoint
  read(pack, Infinity, all.traced)
  const refused = edits.flatMap(edit => {
    const why = all.change(edit)
    return why === undefined ? [] : [{ at: edit.at, why }]
  })
  if (refused.length > 0) return { refused }
  const changed: Changed = new Map()
  for (const path of all.paths()) {
    const source = pack.text(path)!
    changed.set(pack.nameOf(path)!, partOf(spliced(source, all.splices(path, source))))
  }
  return { bytes: repacked(pack.entries, changed) }
}

/** A file with these places changed and every other part as it was packed, or why not one of them is. */
export function editOffice(
  bytes: Uint8Array,
  edits: readonly Edit[],
  limits: PackageLimits,
): Edited | Unreadable {
  try {
    const pack = openPackage(bytes, limits)
    if (typeof pack === 'string') return pack
    const [cells, texts] = [edits.filter(isCell), edits.filter(edit => 'from' in edit)]
    const others = pack.kind === 'excel' ? texts : cells
    if (others.length > 0) return { refused: others.map(({ at }) => ({ at, why: 'other-kind' })) }
    return pack.kind === 'excel' ? editedWorkbook(pack, cells) : editedText(pack, texts)
  } catch (error) {
    if (error instanceof BadXml || error instanceof BadPart) return 'damaged'
    throw error
  }
}
