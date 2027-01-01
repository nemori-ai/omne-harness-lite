import { crc32 } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { matchesMediaType, officePackageMatchesAt } from '@omne-harness/media-contract'

function archive(names: readonly string[], flags = 0): Uint8Array {
  const local: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const name of names) {
    const path = Buffer.from(name)
    const data = Buffer.from('<root/>')
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(flags, 6)
    header.writeUInt32LE(crc32(data), 14)
    header.writeUInt32LE(data.length, 18)
    header.writeUInt32LE(data.length, 22)
    header.writeUInt16LE(path.length, 26)
    local.push(header, path, data)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50)
    entry.writeUInt16LE(20, 4)
    entry.writeUInt16LE(20, 6)
    entry.writeUInt16LE(flags, 8)
    entry.writeUInt32LE(crc32(data), 16)
    entry.writeUInt32LE(data.length, 20)
    entry.writeUInt32LE(data.length, 24)
    entry.writeUInt16LE(path.length, 28)
    entry.writeUInt32LE(offset, 42)
    central.push(entry, path)
    offset += header.length + path.length + data.length
  }
  const directory = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(names.length, 8)
  end.writeUInt16LE(names.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...local, directory, end])
}

const base = ['[Content_Types].xml', '_rels/.rels']
const types = [
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'word/document.xml'],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xl/workbook.xml'],
  [
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'ppt/presentation.xml',
  ],
] as const

describe('Office publication verifies the package without extracting it', () => {
  it.each(types)(
    'accepts a %s package and refuses a different Office document type',
    (type, main) => {
      expect(matchesMediaType(type, archive([...base, main]), null)).toBe(true)
      expect(matchesMediaType(type, archive([...base, 'other.xml']), null)).toBe(false)
      expect(matchesMediaType(type, new Uint8Array([0x50, 0x4b, 3, 4]), null)).toBe(false)
    },
  )

  it('refuses encryption, macros, traversal, duplicate entries and truncated directories', () => {
    const [type, main] = types[0]
    for (const bytes of [
      archive([...base, main], 1),
      archive([...base, main, 'word/vbaProject.bin']),
      archive([...base, main, '../outside']),
      archive([...base, main, main]),
      archive([...base, main]).slice(0, -1),
    ])
      expect(matchesMediaType(type, bytes, null)).toBe(false)
  })
})

describe('a package with macros comes in as what it is', () => {
  it.each([
    ['application/vnd.ms-word.document.macroenabled.12', 'word/document.xml', types[0][0]],
    ['application/vnd.ms-excel.sheet.macroenabled.12', 'xl/workbook.xml', types[1][0]],
    [
      'application/vnd.ms-powerpoint.presentation.macroenabled.12',
      'ppt/presentation.xml',
      types[2][0],
    ],
  ])(
    '%s takes its macros, and the type without them refuses the same bytes',
    (type, main, plain) => {
      const bytes = archive([...base, main, `${main.split('/')[0]!}/vbaProject.bin`])
      expect(matchesMediaType(type, bytes, null)).toBe(true)
      expect(matchesMediaType(plain, bytes, null)).toBe(false)
      expect(matchesMediaType(type, archive([...base, 'other.xml']), null)).toBe(false)
    },
  )
})

describe('the check of a package kept elsewhere reads ranges, not the whole', () => {
  it('answers as the check of the bytes in hand, and reads only the ends, the directory and the headers', async () => {
    const [type, main] = types[0]
    const padding = 'p'.repeat(200_000)
    const cases = [
      archive([...base, main]),
      archive([...base, main, padding.slice(0, 50)]),
      archive([...base, 'other.xml']),
      archive([...base, main], 1),
      archive([...base, main, 'word/vbaProject.bin']),
      archive([...base, main, main]),
      archive([...base, main]).slice(0, -1),
      new Uint8Array([0x50, 0x4b, 3, 4]),
      new Uint8Array(0),
    ]
    for (const bytes of cases) {
      const reads: number[] = []
      const read = async (offset: number, length: number) => {
        reads.push(length)
        return bytes.slice(offset, offset + length)
      }
      expect(await officePackageMatchesAt(type, bytes.byteLength, read)).toBe(
        matchesMediaType(type, bytes, null),
      )
    }
    const big = new Uint8Array(4_000_000)
    const small = archive([...base, main])
    big.set(small.subarray(0, 30 + 19 + 7 + 30 + 11 + 7 + 30 + 17 + 7))
    const lengths: number[] = []
    await officePackageMatchesAt(type, big.byteLength, async (offset, length) => {
      lengths.push(length)
      return big.slice(offset, offset + length)
    })
    expect(Math.max(...lengths)).toBeLessThanOrEqual(22 + 65_535)
  })
})
