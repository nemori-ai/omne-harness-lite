// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'
import { strToU8 } from 'fflate'
import { officeArchive } from '../src/model/office-archive.ts'
import { officePrintCopy, readOffice } from '../src/model/office-preview.ts'
import { docxFixture, xlsxFixture, pptxFixture } from './fixtures/office.ts'

const WORD = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const SHEET = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const SLIDES = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'

it('reads Word text and tables without network access', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No network'))
  try {
    const result = await readOffice(docxFixture(), WORD)
    expect(result.kind).toBe('word')
    if (result.kind !== 'word') return
    const paper = document.createElement('template')
    paper.innerHTML = result.pages
    expect(paper.content.textContent).toContain('Office fixture report')
    expect(paper.content.querySelector('table')?.textContent).toContain('42')
    expect(fetch).not.toHaveBeenCalled()
  } finally {
    fetch.mockRestore()
  }
})

it('keeps worksheet identity, row/column positions and cached formula values', async () => {
  const result = await readOffice(xlsxFixture(), SHEET)
  expect(result.kind).toBe('sheets')
  if (result.kind !== 'sheets') return
  expect(result.sheets.map(s => s.name)).toEqual(['Results', '第二张表'])
  expect(result.sheets[0]?.rows[2]).toEqual(['', '42', '42'])
  expect(result.sheets[0]?.columns).toBe(3)
})

it('renders separate PowerPoint slides into inert SVG images', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No network'))
  try {
    const result = await readOffice(await pptxFixture(), SLIDES)
    expect(result.kind).toBe('slides')
    if (result.kind !== 'slides') return
    expect(result.slides).toHaveLength(2)
    expect(decodeURIComponent(result.slides[0] ?? '')).toContain('First slide with image')
    expect(decodeURIComponent(result.slides[1] ?? '')).toContain('Second slide')
    expect(result.slides.every(s => s.startsWith('data:image/svg+xml;'))).toBe(true)
    expect(fetch).not.toHaveBeenCalled()
  } finally {
    fetch.mockRestore()
  }
})

it('rejects active content, external resources and inflated directory claims before rendering', () => {
  expect(() =>
    officeArchive(docxFixture({ 'word/vbaProject.bin': new Uint8Array([1]) }), 'word/document.xml'),
  ).toThrow(/宏/)
  expect(() =>
    officeArchive(
      docxFixture({
        'word/_rels/document.xml.rels': strToU8(
          '<Relationships><Relationship TargetMode="External" Type="image" Target="https://tracker.invalid/pixel"/></Relationships>',
        ),
      }),
      'word/document.xml',
    ),
  ).toThrow(/外部资源/)
  expect(() =>
    officeArchive(
      docxFixture({ 'word/document.xml': strToU8('<!DOCTYPE x [<!ENTITY x "bad">]><x/>') }),
      'word/document.xml',
    ),
  ).toThrow(/活动内容/)
  const bomb = docxFixture(),
    data = new DataView(bomb.buffer, bomb.byteOffset, bomb.byteLength)
  for (let at = 0; at < bomb.length - 46; at++)
    if (data.getUint32(at, true) === 0x02014b50) {
      data.setUint32(at + 24, 100 * 1024 * 1024, true)
      break
    }
  expect(() => officeArchive(bomb, 'word/document.xml')).toThrow(/预算/)
})

it('prints every worksheet and slide, escapes cell text, and refuses oversized complete exports', async () => {
  const sheets = await readOffice(xlsxFixture(), SHEET)
  if (sheets.kind !== 'sheets') throw new Error('Expected worksheets')
  const workbook = officePrintCopy(sheets)
  expect(workbook).toContain('Results')
  expect(workbook).toContain('第二张表')
  expect(workbook).toContain('<td>42</td>')
  const deck = await readOffice(await pptxFixture(), SLIDES)
  if (deck.kind !== 'slides') throw new Error('Expected slides')
  const presentation = officePrintCopy(deck)
  expect(presentation.match(/class="office-print-page"/g)).toHaveLength(2)
  expect(presentation).toContain('break-after:page')
  expect(() =>
    officePrintCopy({ kind: 'slides', slides: Array.from({ length: 101 }, () => deck.slides[0]!) }),
  ).toThrow(/100 页/)
  expect(() =>
    officePrintCopy({
      kind: 'sheets',
      sheets: [{ name: 'large', columns: 201, rows: Array.from({ length: 100 }, () => []) }],
    }),
  ).toThrow(/20,000/)
  expect(
    officePrintCopy({
      kind: 'sheets',
      sheets: [{ name: '<script>', columns: 1, rows: [['<img onerror="bad">']] }],
    }),
  ).not.toContain('<img onerror')
})

it('checks fflate directory facts before expanding highly compressed or unsafe entries', () => {
  expect(() =>
    officeArchive(
      docxFixture({ 'word/media/oversized.bin': new Uint8Array(100000) }),
      'word/document.xml',
    ),
  ).toThrow(/预算/)
  expect(() =>
    officeArchive(docxFixture({ '../outside.xml': strToU8('<x/>') }), 'word/document.xml'),
  ).toThrow(/路径/)
  expect(() =>
    officeArchive(docxFixture({ 'word/__proto__/x.xml': strToU8('<x/>') }), 'word/document.xml'),
  ).toThrow(/路径/)
})
