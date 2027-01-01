import { readOffice } from '@omne-harness/office-files'
import { document, paragraph } from '@omne-harness/office-files/testing'
import { unzipSync, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { LIMITS, said } from './said.ts'

const answer = (bytes: Uint8Array, limits = LIMITS) => {
  const reading = readOffice(bytes, limits)
  return typeof reading === 'string' ? reading : 'read'
}
const parts = unzipSync(document(paragraph('正文')))
const count = Object.keys(parts).length
const size = Object.values(parts).reduce((sum, { byteLength }) => sum + byteLength, 0)
const MAIN = 'word/document.xml'

/** Where the directory of a package tells of its main part. */
function toldAt(bytes: Uint8Array): number {
  const all = Buffer.from(bytes)
  for (let at = all.indexOf('PK\x01\x02'); at >= 0; at = all.indexOf('PK\x01\x02', at + 1))
    if (all.toString('utf8', at + 46, at + 46 + all.readUInt16LE(at + 28)) === MAIN) return at
  throw new Error('no main part')
}

type Write = (view: DataView, told: number, local: number) => void
function changed(level: 0 | 6, write: Write): Uint8Array {
  const bytes = zipSync(parts, { level })
  const view = new DataView(bytes.buffer)
  const told = toldAt(bytes)
  write(view, told, view.getUint32(told + 42, true))
  return bytes
}

describe.each([
  ['stored as they are', 0],
  ['packed', 6],
] as const)('parts %s', (_, level) => {
  it('are read when they are what the package says', () => {
    expect(said(changed(level, () => {}))).toEqual(['第 1 段 | 正文'])
  })

  it.each<[what: string, write: Write, answer?: string]>([
    ['no entry where the next is told of', (view, told) => view.setUint32(told, 0, true)],
    ['a name that runs out of the directory', (v, told) => v.setUint16(told + 28, 60_000, true)],
    ['more beside a name than there is', (v, told) => v.setUint16(told + 30, 60_000, true)],
    ['a note longer than the directory', (v, told) => v.setUint16(told + 32, 60_000, true)],
    ['a way of packing nobody asked for', (view, told) => view.setUint16(told + 10, 12, true)],
    ['another sum than its bytes have', (view, told) => view.setUint32(told + 16, 7, true)],
    [
      'one byte less than it has',
      (v, at) => v.setUint32(at + 24, v.getUint32(at + 24, true) - 1, true),
    ],
    [
      'one byte more than it has',
      (v, at) => v.setUint32(at + 24, v.getUint32(at + 24, true) + 1, true),
    ],
    ['bytes past the end', (view, told) => view.setUint32(told + 20, 1_000_000, true)],
    ['a place past the end', (view, told) => view.setUint32(told + 42, 1_000_000, true)],
    ['a place where nothing begins', (v, _told, local) => v.setUint32(local, 0, true)],
    ['a password', (view, told) => view.setUint16(told + 8, 1, true), 'encrypted'],
  ])('are not read when the package says %s', (_what, write, expected = 'damaged') => {
    expect(answer(changed(level, write))).toBe(expected)
  })
})

it('reads no package whose directory lies past its end, or whose last entry runs out of it', () => {
  const bytes = zipSync(parts)
  const end = bytes.length - 22
  const past = Uint8Array.from(bytes)
  new DataView(past.buffer).setUint32(end + 16, 1_000_000, true)
  expect(answer(past)).toBe('damaged')
  const last = Buffer.from(bytes).lastIndexOf('PK\x01\x02')
  new DataView(bytes.buffer).setUint16(last + 32, 1, true)
  expect(answer(bytes)).toBe('damaged')
})

it('reads a package with a comment as long as there can be, and with more beside its names', () => {
  const plain = zipSync(
    Object.fromEntries(
      Object.entries(parts).map(([name, bytes]) => [
        name,
        [bytes, { extra: { 0x7777: new Uint8Array(9) }, comment: '旁注' }] as const,
      ]),
    ) as never,
  )
  const bytes = new Uint8Array(plain.length + 65_535)
  bytes.set(plain)
  new DataView(bytes.buffer).setUint16(plain.length - 2, 65_535, true)
  expect(said(bytes)).toEqual(['第 1 段 | 正文'])
})

it('reads as many parts and as many bytes as it is let, and not one more', () => {
  const bytes = zipSync(parts)
  const limits = { ...LIMITS, entries: count, expandedBytes: size }
  expect(answer(bytes, limits)).toBe('read')
  expect(answer(bytes, { ...limits, entries: count - 1 })).toBe('too-large')
  expect(answer(bytes, { ...limits, expandedBytes: size - 1 })).toBe('too-large')
})

it.each(['', '/a', './a', 'a/./b', 'a/.', '../a', 'a/..', 'a\0b'])(
  'takes no part named %j',
  name => {
    expect(answer(zipSync({ ...parts, [name]: new Uint8Array(1) }))).toBe('damaged')
  },
)

it.each(['.a', 'a..b', 'a/..b', 'a/b.', 'a//b', 'a/', '...'])('takes one named %j', name => {
  expect(answer(zipSync({ ...parts, [name]: new Uint8Array(0) }))).toBe('read')
})
