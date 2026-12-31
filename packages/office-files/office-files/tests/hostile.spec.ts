import { readOffice } from '@omne-harness/office-files'
import { unzipSync, zipSync } from 'fflate'
import { expect, it } from 'vitest'
import {
  document,
  packed,
  paragraph,
  relations,
  sheetXml,
  workbook,
} from '@omne-harness/office-files/testing'
import { LIMITS } from './said.ts'

const answer = (bytes: Uint8Array, limits = LIMITS) => {
  const reading = readOffice(bytes, limits)
  return typeof reading === 'string' ? reading : 'read'
}
const good = document(paragraph('正文'))

it('answers damaged for bytes that are no whole package', () => {
  expect(answer(good)).toBe('read')
  expect(answer(new Uint8Array())).toBe('damaged')
  expect(answer(good.subarray(0, good.length - 30))).toBe('damaged')
  expect(answer(zipSync({ 'a.txt': new Uint8Array(3) }))).toBe('damaged')
  for (let at = 0; at < good.length; at += 7) {
    const bytes = Uint8Array.from(good)
    bytes[at]! ^= 0xff
    expect(['read', 'damaged', 'encrypted', 'too-large']).toContain(answer(bytes))
  }
})

it('answers encrypted for a file that asks for a password', () => {
  const bytes = new Uint8Array(4096)
  bytes.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
  expect(answer(bytes)).toBe('damaged')
  bytes.set(Buffer.from('EncryptedPackage', 'utf16le'), 2048)
  expect(answer(bytes)).toBe('encrypted')
})

it('does not unpack more than it is let, whatever the package says of itself', () => {
  const bomb = document(paragraph('x'), { 'word/big.xml': ' '.repeat(3_000_000) })
  expect(answer(bomb, { ...LIMITS, expandedBytes: 1_000_000 })).toBe('too-large')
  expect(answer(good, { ...LIMITS, entries: 2 })).toBe('too-large')
  const lying = Uint8Array.from(document(paragraph('正文'.repeat(500))))
  const view = new DataView(lying.buffer)
  for (let at = 0; at < lying.length - 46; at += 1)
    if (view.getUint32(at, true) === 0x02014b50) view.setUint32(at + 24, 5, true)
  expect(answer(lying)).toBe('damaged')
})

it('stops when a small file says too much: one long text named from many cells', () => {
  const cells = Array.from(
    { length: 3000 },
    (_, row) => `<row r="${String(row + 1)}"><c r="A${String(row + 1)}" t="s"><v>0</v></c></row>`,
  )
  const bytes = workbook(
    [['表', `<worksheet><sheetData>${cells.join('')}</sheetData></worksheet>`]],
    {
      'xl/_rels/workbook.xml.rels': relations(
        ['s0', 'worksheet', 'worksheets/sheet1.xml'],
        ['t', 'sharedStrings', 'sharedStrings.xml'],
      ),
      'xl/sharedStrings.xml': `<sst><si><t>${'长'.repeat(30_000)}</t></si></sst>`,
    },
  )
  expect(bytes.length).toBeLessThan(40_000)
  expect(answer(bytes)).toBe('too-large')
})

it('takes no DOCTYPE, no unknown entity and no nesting without end', () => {
  const body = (xml: string) => packed('word', { 'word/document.xml': xml })
  expect(answer(body('<!DOCTYPE a [<!ENTITY b "c">]><w:document>&b;</w:document>'))).toBe('damaged')
  expect(answer(body('<w:document><w:p><w:r><w:t>&b;</w:t></w:r></w:p></w:document>'))).toBe(
    'damaged',
  )
  expect(answer(body('<a>'.repeat(5000) + '</a>'.repeat(5000)))).toBe('damaged')
  expect(answer(body('<w:document><w:p></w:document>'))).toBe('damaged')
})

it('takes no part whose name steps out of the package or stands twice', () => {
  const sheet = sheetXml([[1]])
  expect(answer(workbook([['表', sheet]], { '../../etc/passwd': 'x' }))).toBe('damaged')
  expect(answer(workbook([['表', sheet]], { '..\\..\\etc\\passwd': 'x' }))).toBe('damaged')
  expect(answer(workbook([['表', sheet]], { 'xl\\workbook.xml': 'x' }))).toBe('damaged')
})

it('takes the names older programs write: with backslashes, and in another case', () => {
  const parts = unzipSync(workbook([['表', sheetXml([['旧']])]]))
  const old = Object.entries(parts).map(([name, bytes]) => [
    name.toLowerCase().replaceAll('/', '\\'),
    bytes,
  ])
  expect(answer(zipSync(Object.fromEntries(old)))).toBe('read')
})
