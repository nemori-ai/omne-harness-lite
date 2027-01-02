// What a program can say of a result: what stands in it, what is wrong with it, and what else changed. Never a model.
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const TREE = process.env.OFFICE_TREE
if (TREE === undefined) throw new Error('OFFICE_TREE names the tree whose measures are used')
const from = path => import(pathToFileURL(join(TREE, path)).href)
const office = await from('packages/office-files/office-files/dist/index.js')
const { createOfficeLayout } = await from('packages/office-files/office-files-engine/dist/index.js')
const { systemTime } = await from('packages/assembly/time-source/dist/index.js')
const { unzipSync } = createRequire(join(TREE, 'packages/office-files/office-files/package.json'))(
  'fflate',
)

const LIMITS = { entries: 10_000, expandedBytes: 256 * 1024 * 1024, saidCharacters: 20_000_000 }
const layout = createOfficeLayout(
  {
    ...LIMITS,
    fileBytes: 50_000_000,
    concurrency: 2,
    timeMs: 120_000,
    memoryMegabytes: 2_048,
    images: 8,
    dpi: 144,
    heapMegabytes: 1_024,
    idleMs: 1_000,
  },
  systemTime(),
)
export const closeMeasures = () => layout.close()
const signal = new AbortController().signal

export function linesOf(bytes) {
  const reading = office.readOffice(bytes, LIMITS)
  if (typeof reading === 'string') return undefined
  return reading.sections
    .flatMap(({ lines }) => lines.map(office.written))
    .map(line => {
      const tab = line.indexOf('\t')
      return { at: line.slice(0, tab), text: line.slice(tab + 1) }
    })
}
export const textIn = lines => lines.map(({ at, text }) => `${at}\t${text}`).join('\n')
/** Whether a number stands at a place as a value; a formula is followed by the value kept with it. */
export const numberAt = (lines, number, at = '') =>
  lines.some(
    line =>
      line.at.startsWith(at) &&
      line.text
        .split(/\||→/u)
        .some(cell => Math.abs(Number(cell.replace(/[,，元\s]/gu, '')) - number) < 0.5),
  )
export const charts = (lines, at) =>
  lines.some(line => line.at.startsWith(at) && line.text.startsWith('chart'))
/** Whether a range in a column of one text takes in these rows. */
export const between = (text, column, first, last) =>
  text.split(',').some(part => {
    const rows = [...part.matchAll(/\$[A-Z]+\$(\d+)/gu)].map(([, row]) => Number(row))
    return part.includes(column) && Math.min(...rows) <= first && Math.max(...rows) >= last
  })

/** The lines of a workbook once the one cell that holds a number holds another, and all is counted anew. */
export async function editedThenCounted(bytes, lines, was, now) {
  for (const { at, text } of lines) {
    const [, sheet, column, row] = /^(.+)!([A-Z]+)(\d+)(?::.*)?$/u.exec(at) ?? []
    if (sheet === undefined || text.startsWith('=')) continue
    const offset = text.split(' | ').findIndex(cell => Number(cell) === was)
    if (offset < 0 || column.length > 1) continue
    const place = `${sheet}!${String.fromCharCode(column.charCodeAt(0) + offset)}${row}`
    const edited = office.editOffice(bytes, [{ at: place, value: now }], LIMITS)
    if (!('bytes' in edited)) continue
    const counted = await layout.recounted({ bytes: edited.bytes, base: bytes }, signal)
    return 'none' in counted ? undefined : linesOf(counted.bytes)
  }
  return undefined
}

const troublesOf = bytes =>
  office
    .checkOffice({ bytes }, LIMITS)
    .checks.filter(each => each.weight === 'trouble')
    .flatMap(each =>
      ('found' in each ? each.found : []).map(({ at, says }) => `${at} ${says}`.trim()),
    )

/** What holds of every result, whatever was asked. */
export async function measured({ bytes, base, meant, isNew }) {
  const lines = linesOf(bytes)
  if (lines === undefined) return { lines: undefined }
  const before = base === undefined ? [] : troublesOf(base)
  const troubles = troublesOf(bytes).filter(each => !before.includes(each))
  const [seen, seenBefore] = await Promise.all(
    [bytes, base].map(each =>
      each === undefined ? undefined : layout.seen({ bytes: each, part: {} }, signal),
    ),
  )
  const said = each =>
    each === undefined || 'none' in each
      ? []
      : each.found.map(({ at, says }) => `${at} ${says}`.trim())
  // A page that moved on is the same page: what was wrong on it was there before.
  const wherever = each => each.replace(/^第 \d+ [张页]/u, '')
  const old = new Set(said(seenBefore).map(wherever))
  const compared =
    base === undefined || meant === undefined || isNew
      ? undefined
      : office.compareOffice({ now: bytes, base, isNew: false, meant, at: Date.now() }, LIMITS)
  const files = unzipSync(bytes)
  return {
    lines,
    text: textIn(lines),
    parts: Object.entries(files)
      .filter(([name]) => name.endsWith('.xml'))
      .map(([, part]) => new TextDecoder().decode(part))
      .join('\n'),
    troubles,
    faults: said(seen).filter(each => !old.has(wherever(each))),
    unseen: seen !== undefined && 'none' in seen ? seen.said : undefined,
    pages: seen === undefined || 'none' in seen ? undefined : seen.pages,
    pictures: seen === undefined || 'none' in seen ? [] : seen.pictures.map(({ bytes }) => bytes),
    beyond:
      compared === undefined
        ? undefined
        : compared.kind === 'beyond'
          ? compared.beyond.map(({ at, what, how }) => `${at} ${what} ${how}`)
          : compared.kind === 'within'
            ? []
            : [compared.kind],
  }
}
