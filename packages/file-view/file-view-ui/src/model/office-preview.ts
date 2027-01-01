import { officeArchive } from './office-archive.ts'
import { wordPageMarkup } from './preview-document.ts'

type OfficeType = Readonly<{ kind: 'word' | 'sheets' | 'slides'; hasMacros: boolean }>
const OPEN = 'application/vnd.openxmlformats-officedocument'
const OFFICE_TYPES: Readonly<Record<string, OfficeType>> = {
  [`${OPEN}.wordprocessingml.document`]: { kind: 'word', hasMacros: false },
  [`${OPEN}.spreadsheetml.sheet`]: { kind: 'sheets', hasMacros: false },
  [`${OPEN}.presentationml.presentation`]: { kind: 'slides', hasMacros: false },
  'application/vnd.ms-word.document.macroenabled.12': { kind: 'word', hasMacros: true },
  'application/vnd.ms-excel.sheet.macroenabled.12': { kind: 'sheets', hasMacros: true },
  'application/vnd.ms-powerpoint.presentation.macroenabled.12': { kind: 'slides', hasMacros: true },
}
const MAIN_PART: Readonly<Record<OfficeType['kind'], string>> = {
  word: 'word/document.xml',
  sheets: 'xl/workbook.xml',
  slides: 'ppt/presentation.xml',
}
export type WorksheetCell = Readonly<{ value: string; formula?: string; numeric?: boolean }>
export type WorksheetView = Readonly<{
  name: string
  columns: number
  rows: readonly (readonly string[])[]
  cells?: Readonly<Record<string, WorksheetCell>>
}>

export type OfficeView =
  | Readonly<{ kind: 'word'; pages: string; styles: string }>
  | Readonly<{
      kind: 'sheets'
      sheets: readonly WorksheetView[]
    }>
  | Readonly<{ kind: 'slides'; slides: readonly string[] }>

/** SVGs are shown as images, never mounted as imported DOM. */
function inertSlide(source: string): string {
  const doc = new DOMParser().parseFromString(source, 'image/svg+xml')
  if (doc.querySelector('parsererror')) throw new Error('幻灯片预览无法解码。')
  for (const element of Array.from(doc.querySelectorAll('*'))) {
    if (
      ['script', 'foreignObject', 'iframe', 'object', 'embed', 'audio', 'video'].includes(
        element.localName,
      )
    ) {
      element.remove()
      continue
    }
    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.localName.toLowerCase(),
        value = attribute.value
      if (
        name.startsWith('on') ||
        (name === 'href' &&
          !value.startsWith('#') &&
          !/^data:image\/(?:png|jpeg|webp);base64,/i.test(value)) ||
        (name === 'style' && /@import|expression\(|url\(\s*['"]?(?!#)/i.test(value))
      )
        element.removeAttributeNode(attribute)
    }
  }
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(doc.documentElement))}`
}

export async function readOffice(bytes: Uint8Array, mediaType: string): Promise<OfficeView> {
  const type = OFFICE_TYPES[mediaType]
  if (type === undefined) throw new Error('此 Office 格式不支持离线预览。')
  const checked = officeArchive(bytes, MAIN_PART[type.kind], type.hasMacros)
  if (type.kind === 'word') {
    const body = document.createElement('div'),
      styles = document.createElement('div')
    const { renderAsync } = await import('docx-preview')
    await renderAsync(checked, body, styles, {
      useBase64URL: true,
      ignoreFonts: true,
      ignoreWidth: false,
      ignoreHeight: false,
      inWrapper: true,
      renderAltChunks: false,
      renderComments: false,
    })
    for (const image of body.querySelectorAll('img')) {
      const src = image.getAttribute('src') || ''
      const match = /^data:application\/octet-stream;base64,(.*)$/i.exec(src)
      if (match) {
        const header = atob(match[1]!.slice(0, 24))
        const media = header.startsWith('\x89PNG')
          ? 'png'
          : header.startsWith('\xff\xd8\xff')
            ? 'jpeg'
            : header.startsWith('RIFF') && header.slice(8, 12) === 'WEBP'
              ? 'webp'
              : null
        if (media) image.src = `data:image/${media};base64,${match[1]}`
      }
    }
    return {
      kind: 'word',
      pages: wordPageMarkup(body.innerHTML),
      styles: Array.from(styles.querySelectorAll('style'), style => style.textContent ?? '').join(
        '\n',
      ),
    }
  }
  if (type.kind === 'sheets') {
    const { read, utils } = await import('xlsx')
    const workbook = read(checked, {
      type: 'array',
      cellFormula: true,
      cellHTML: false,
      cellText: true,
      bookVBA: false,
    })
    const sheets = workbook.SheetNames.map(name => {
      const sheet = workbook.Sheets[name]
      if (!sheet) throw new Error('工作表不存在。')
      const range = utils.decode_range(sheet['!ref'] || 'A1')
      if (range.e.r > 9999 || range.e.c > 255 || (range.e.r + 1) * (range.e.c + 1) > 1_000_000)
        throw new Error('工作表范围超出安全预览预算，请用「取回」保存原件。')
      const rows = utils.sheet_to_json<unknown[]>(sheet, {
        header: 1,
        raw: false,
        defval: '',
        blankrows: true,
        range: { s: { r: 0, c: 0 }, e: range.e },
      })
      const cells: Record<string, WorksheetCell> = {}
      for (const [address, cell] of Object.entries(sheet)) {
        if (address.startsWith('!') || typeof cell !== 'object' || cell === null) continue
        cells[address] = {
          value: cell.v === undefined ? '' : String(cell.v),
          ...(typeof cell.f === 'string' ? { formula: cell.f } : {}),
          ...(cell.t === 'n' ? { numeric: true } : {}),
        }
      }
      return {
        name,
        cells,
        columns: range.e.c + 1,
        rows: rows.map(row =>
          Array.from({ length: range.e.c + 1 }, (_, column) => String(row[column] ?? '')),
        ),
      }
    })
    return { kind: 'sheets', sheets }
  }
  const [{ loadPresentation, getSlides }, { renderSlideToSvg }] = await Promise.all([
    import('@office-kit/pptx'),
    import('@office-kit/pptx-preview'),
  ])
  const presentation = await loadPresentation(checked)
  const slides = getSlides(presentation)
  if (slides.length > 500) throw new Error('幻灯片数超出安全预览预算，请用「取回」保存原件。')
  return {
    kind: 'slides',
    slides: slides.map(slide =>
      inertSlide(renderSlideToSvg(presentation, slide, { textLayout: 'svg' })),
    ),
  }
}

export function officeColumn(index: number): string {
  let name = '',
    value = index + 1
  while (value > 0) {
    value -= 1
    name = String.fromCharCode(65 + (value % 26)) + name
    value = Math.floor(value / 26)
  }
  return name
}

/** Build a complete, bounded print copy; never silently truncate a workbook or deck. */
export function officePrintCopy(view: Exclude<OfficeView, { kind: 'word' }>): string {
  const escape = (value: string) =>
    value.replace(
      /[&<>"']/g,
      character =>
        ({
          '&': '&amp;',
          '<': '&lt;',
          '>': '&gt;',
          '"': '&quot;',
          "'": '&#39;',
        })[character]!,
    )
  const pages: string[] = []
  if (view.kind === 'slides') {
    if (view.slides.length > 100) throw new Error('整份幻灯片超过 100 页打印预算，请导出当前页。')
    view.slides.forEach((slide, index) =>
      pages.push(
        `<section class="office-print-page"><h1>幻灯片 ${index + 1}</h1><img alt="幻灯片 ${index + 1}" src="${escape(slide)}"></section>`,
      ),
    )
  } else {
    const cells = view.sheets.reduce((total, sheet) => total + sheet.rows.length * sheet.columns, 0)
    if (cells > 20000) throw new Error('整份工作簿超过 20,000 个单元格打印预算，请导出当前范围。')
    for (const sheet of view.sheets) {
      for (let column = 0; column < sheet.columns; column += 12) {
        for (let row = 0; row < Math.max(1, sheet.rows.length); row += 40) {
          const count = Math.min(12, sheet.columns - column)
          const heading = Array.from(
            { length: count },
            (_, index) => `<th>${officeColumn(column + index)}</th>`,
          ).join('')
          const body = sheet.rows
            .slice(row, row + 40)
            .map(
              (cells, index) =>
                `<tr><th>${row + index + 1}</th>${cells
                  .slice(column, column + count)
                  .map(cell => `<td>${escape(cell)}</td>`)
                  .join('')}</tr>`,
            )
            .join('')
          pages.push(
            `<section class="office-print-page"><h1>${escape(sheet.name)}</h1><p>${officeColumn(column)}${row + 1}–${officeColumn(column + count - 1)}${Math.min(row + 40, sheet.rows.length)}</p><table><thead><tr><th></th>${heading}</tr></thead><tbody>${body}</tbody></table></section>`,
          )
        }
      }
    }
    if (pages.length > 100) throw new Error('整份工作簿超过 100 页打印预算，请导出当前范围。')
  }
  return (
    '<style>.office-print-page{break-after:page}.office-print-page:last-child{break-after:auto}table{border-collapse:collapse;table-layout:fixed;width:100%;font-size:7pt}td,th{border:0.5pt solid silver;padding:2pt;overflow-wrap:anywhere}thead{display:table-header-group}img{max-width:100%;max-height:85vh}</style>' +
    pages.join('')
  )
}
