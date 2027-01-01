import { strToU8, zipSync } from 'fflate'

const SCHEMAS = 'http://schemas.openxmlformats.org'
const OFFICE = `${SCHEMAS}/officeDocument/2006/relationships`
const OPEN = 'application/vnd.openxmlformats-officedocument'
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'

type Link = readonly [id: string, type: string, target: string, mode?: string]
const links = (...all: readonly Link[]) =>
  `<Relationships xmlns="${SCHEMAS}/package/2006/relationships">${all.map(([id, type, target, mode]) => `<Relationship Id="${id}" Type="${OFFICE}/${type}" Target="${target}"${mode === undefined ? '' : ` TargetMode="${mode}"`}/>`).join('')}</Relationships>`

/** A package with all that a program for office files asks for, and nothing else. */
function whole(
  main: readonly [path: string, type: string],
  parts: Readonly<Record<string, string>>,
  types: Readonly<Record<string, string>> = {},
): Uint8Array {
  const all = { [main[0]]: main[1], ...types }
  const said: Record<string, string> = {
    '[Content_Types].xml': `<Types xmlns="${SCHEMAS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${Object.entries(
      all,
    )
      .map(([path, type]) => `<Override PartName="/${path}" ContentType="${OPEN}.${type}+xml"/>`)
      .join('')}</Types>`,
    '_rels/.rels': links(['r1', 'officeDocument', main[0]]),
    ...parts,
  }
  return zipSync(
    Object.fromEntries(Object.entries(said).map(([path, text]) => [path, strToU8(HEAD + text)])),
  )
}

/** One sheet with these cells, as they are written in a row. */
export const wholeBook = (cells: string): Uint8Array =>
  whole(
    ['xl/workbook.xml', 'spreadsheetml.sheet.main'],
    {
      'xl/workbook.xml': `<workbook xmlns="${SCHEMAS}/spreadsheetml/2006/main" xmlns:r="${OFFICE}"><sheets><sheet name="表" sheetId="1" r:id="s1"/></sheets></workbook>`,
      'xl/_rels/workbook.xml.rels': links(['s1', 'worksheet', 'worksheets/sheet1.xml']),
      'xl/worksheets/sheet1.xml': `<worksheet xmlns="${SCHEMAS}/spreadsheetml/2006/main"><sheetData><row r="1">${cells}</row></sheetData></worksheet>`,
    },
    { 'xl/worksheets/sheet1.xml': 'spreadsheetml.worksheet' },
  )

/** A text of these paragraphs, and a picture from this address when there is one. */
export const wholeText = (paragraphs: readonly string[], picture?: string): Uint8Array =>
  whole(['word/document.xml', 'wordprocessingml.document.main'], {
    'word/document.xml': `<w:document xmlns:w="${SCHEMAS}/wordprocessingml/2006/main" xmlns:r="${OFFICE}"><w:body>${paragraphs.map(said => `<w:p><w:r><w:t>${said}</w:t></w:r></w:p>`).join('')}${
      picture === undefined
        ? ''
        : `<w:p><w:r><w:drawing><wp:inline xmlns:wp="${SCHEMAS}/drawingml/2006/wordprocessingDrawing"><wp:extent cx="900000" cy="900000"/><wp:docPr id="1" name="p"/><a:graphic xmlns:a="${SCHEMAS}/drawingml/2006/main"><a:graphicData uri="${SCHEMAS}/drawingml/2006/picture"><pic:pic xmlns:pic="${SCHEMAS}/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="0" name="p"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:link="p1"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="900000" cy="900000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`
    }<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>`,
    'word/_rels/document.xml.rels': links(
      ...(picture === undefined ? [] : [['p1', 'image', picture, 'External'] as const]),
    ),
  })

const TREE =
  '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>'
const SPACES = `xmlns:p="${SCHEMAS}/presentationml/2006/main" xmlns:a="${SCHEMAS}/drawingml/2006/main" xmlns:r="${OFFICE}"`

/** Slides of one box each, with these words. */
export function wholeDeck(words: readonly string[]): Uint8Array {
  const at = words.map((_, index) => `ppt/slides/slide${String(index + 1)}.xml`)
  const shown = (said: string) =>
    `<p:sld ${SPACES}><p:cSld><p:spTree>${TREE}<p:sp><p:nvSpPr><p:cNvPr id="2" name="标题 1"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="500000" y="500000"/><a:ext cx="6000000" cy="1000000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:rPr lang="zh-CN" sz="3200"/><a:t>${said}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`
  return whole(
    ['ppt/presentation.xml', 'presentationml.presentation.main'],
    {
      'ppt/presentation.xml': `<p:presentation ${SPACES}><p:sldIdLst>${words.map((_, index) => `<p:sldId id="${String(256 + index)}" r:id="s${String(index)}"/>`).join('')}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
      'ppt/_rels/presentation.xml.rels': links(
        ...words.map(
          (_, index) =>
            [`s${String(index)}`, 'slide', `slides/slide${String(index + 1)}.xml`] as const,
        ),
      ),
      ...Object.fromEntries(words.map((said, index) => [at[index]!, shown(said)])),
    },
    Object.fromEntries(at.map(path => [path, 'presentationml.slide'])),
  )
}
