import { strToU8, zipSync } from 'fflate'

export { wholeBook, wholeDeck, wholeText } from './testing-whole.ts'

export type Parts = Readonly<Record<string, string>>

const TYPES = {
  word: [
    'word/document.xml',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
  ],
  excel: [
    'xl/workbook.xml',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml',
  ],
  powerpoint: [
    'ppt/presentation.xml',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml',
  ],
} as const
const RELATION = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

export const escaped = (text: string): string =>
  text
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')

export type Relation = readonly [id: string, type: string, target: string, mode?: string]

/** Relations of one part: type, target, and `External` where it points out of the package. */
export const relations = (...targets: readonly Relation[]) =>
  `<Relationships>${targets.map(([id, type, target, mode]) => `<Relationship Id="${id}" Type="${RELATION}/${type}" Target="${target}"${mode === undefined ? '' : ` TargetMode="${mode}"`}/>`).join('')}</Relationships>`

export function packed(
  kind: keyof typeof TYPES,
  parts: Parts,
  mainType: string = TYPES[kind][1],
): Uint8Array {
  const [main] = TYPES[kind]
  const all: Parts = {
    '[Content_Types].xml': `<Types><Override PartName="/${main}" ContentType="${mainType}"/></Types>`,
    '_rels/.rels': relations(['rId1', 'officeDocument', main]),
    ...parts,
  }
  return zipSync(
    Object.fromEntries(Object.entries(all).map(([name, text]) => [name, strToU8(text)])),
  )
}

export type MadeCell = string | number | Readonly<{ f: string; v?: string | number }>

const cellXml = (cell: MadeCell, at: string) => {
  if (typeof cell === 'number') return `<c r="${at}"><v>${String(cell)}</v></c>`
  if (typeof cell === 'string')
    return cell === '' ? '' : `<c r="${at}" t="inlineStr"><is><t>${escaped(cell)}</t></is></c>`
  const value = cell.v === undefined ? '' : `<v>${escaped(String(cell.v))}</v>`
  return `<c r="${at}"${typeof cell.v === 'string' ? ' t="str"' : ''}><f>${escaped(cell.f)}</f>${value}</c>`
}

export const sheetXml = (rows: readonly (readonly MadeCell[])[], after = ''): string =>
  `<worksheet><sheetData>${rows
    .map(
      (cells, row) =>
        `<row r="${String(row + 1)}">${cells.map((cell, column) => cellXml(cell, `${String.fromCharCode(65 + column)}${String(row + 1)}`)).join('')}</row>`,
    )
    .join('')}</sheetData>${after}</worksheet>`

export function workbook(
  sheets: readonly (readonly [name: string, xml: string])[],
  parts: Parts = {},
): Uint8Array {
  return packed('excel', {
    'xl/workbook.xml': `<workbook><sheets>${sheets.map(([name], index) => `<sheet name="${escaped(name)}" r:id="s${String(index)}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': relations(
      ...sheets.map(
        (_, index) =>
          [`s${String(index)}`, 'worksheet', `worksheets/sheet${String(index + 1)}.xml`] as const,
      ),
    ),
    ...Object.fromEntries(
      sheets.map(([, xml], index) => [`xl/worksheets/sheet${String(index + 1)}.xml`, xml]),
    ),
    ...parts,
  })
}

export const paragraph = (text: string, style?: string): string =>
  `<w:p>${style === undefined ? '' : `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>`}<w:r><w:t>${escaped(text)}</w:t></w:r></w:p>`

export function document(
  body: string,
  parts: Parts = {},
  more: readonly Relation[] = [],
): Uint8Array {
  return packed('word', {
    'word/document.xml': `<w:document><w:body>${body}</w:body></w:document>`,
    'word/styles.xml':
      '<w:styles><w:style w:styleId="H1"><w:name w:val="heading 1"/></w:style></w:styles>',
    'word/_rels/document.xml.rels': relations(['st', 'styles', 'styles.xml'], ...more),
    ...parts,
  })
}

export const shape = (name: string, ...texts: readonly string[]): string =>
  `<p:sp><p:nvSpPr><p:cNvPr id="1" name="${escaped(name)}"/></p:nvSpPr><p:txBody>${texts.map(text => `<a:p><a:r><a:t>${escaped(text)}</a:t></a:r></a:p>`).join('')}</p:txBody></p:sp>`

export function slides(made: readonly string[], parts: Parts = {}): Uint8Array {
  return packed('powerpoint', {
    'ppt/presentation.xml': `<p:presentation><p:sldIdLst>${made.map((_, index) => `<p:sldId r:id="s${String(index)}"/>`).join('')}</p:sldIdLst></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': relations(
      ...made.map(
        (_, index) =>
          [`s${String(index)}`, 'slide', `slides/slide${String(index + 1)}.xml`] as const,
      ),
    ),
    ...Object.fromEntries(
      made.map((xml, index) => [
        `ppt/slides/slide${String(index + 1)}.xml`,
        xml.startsWith('<p:sld') ? xml : `<p:sld>${xml}</p:sld>`,
      ]),
    ),
    ...parts,
  })
}
