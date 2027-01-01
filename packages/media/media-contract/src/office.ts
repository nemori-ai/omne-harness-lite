type OfficeType = Readonly<{ kind: 'word' | 'excel' | 'powerpoint'; hasMacros: boolean }>

const OFFICE_TYPES: Readonly<Record<string, OfficeType>> = {
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': {
    kind: 'word',
    hasMacros: false,
  },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': {
    kind: 'excel',
    hasMacros: false,
  },
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': {
    kind: 'powerpoint',
    hasMacros: false,
  },
  'application/vnd.ms-word.document.macroenabled.12': { kind: 'word', hasMacros: true },
  'application/vnd.ms-excel.sheet.macroenabled.12': { kind: 'excel', hasMacros: true },
  'application/vnd.ms-powerpoint.presentation.macroenabled.12': {
    kind: 'powerpoint',
    hasMacros: true,
  },
}
const MAIN_PART: Readonly<Record<OfficeType['kind'], string>> = {
  word: 'word/document.xml',
  excel: 'xl/workbook.xml',
  powerpoint: 'ppt/presentation.xml',
}
export const OFFICE_MEDIA_TYPES = Object.keys(OFFICE_TYPES)

export const officeKindOf = (mediaType: string): OfficeType['kind'] | undefined =>
  OFFICE_TYPES[mediaType]?.kind

type OfficeZipPart = Readonly<{ name: string; compressedBytes: number; bytes: number }>
/** A range of the package the check asks for; it is handed the bytes of that range. */
type Wanted = Readonly<{ offset: number; length: number }>
type Reading<T> = Generator<Wanted, T, Uint8Array>

/** The end record and the comment after it fit in this many bytes at the end of a package. */
const TAIL_BYTES = 22 + 65_535
/** A central directory larger than this is not one an Office application writes: the check does not read it. */
const DIRECTORY_MAX_BYTES = 64 * 1024 * 1024

const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

/** The entries of one unambiguous ZIP directory of `size` bytes, read range by range, without inflation. */
function* officeDirectory(size: number): Reading<readonly OfficeZipPart[] | undefined> {
  if (size < 22) return undefined
  if (viewOf(yield { offset: 0, length: 4 }).getUint32(0, true) !== 0x04034b50) return undefined
  const tailStart = Math.max(0, size - TAIL_BYTES)
  const tail = yield { offset: tailStart, length: size - tailStart }
  const view = viewOf(tail)
  let end = tail.length - 22
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end -= 1
  if (end < 0 || end + 22 + view.getUint16(end + 20, true) !== tail.length) return undefined
  const count = view.getUint16(end + 10, true)
  const directoryBytes = view.getUint32(end + 12, true)
  const directory = view.getUint32(end + 16, true)
  if (
    view.getUint16(end + 4, true) !== 0 ||
    view.getUint16(end + 6, true) !== 0 ||
    view.getUint16(end + 8, true) !== count ||
    count === 0 ||
    count === 65535 ||
    directory + directoryBytes !== tailStart + end ||
    directoryBytes > DIRECTORY_MAX_BYTES
  )
    return undefined
  const entries = yield { offset: directory, length: directoryBytes }
  const at = viewOf(entries)
  const names = new Set<string>()
  const parts: OfficeZipPart[] = []
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let next = 0
  try {
    for (let index = 0; index < count; index += 1) {
      if (next + 46 > directoryBytes || at.getUint32(next, true) !== 0x02014b50) return undefined
      const flags = at.getUint16(next + 8, true)
      const method = at.getUint16(next + 10, true)
      const compressed = at.getUint32(next + 20, true)
      const length = at.getUint16(next + 28, true)
      const extra = at.getUint16(next + 30, true)
      const comment = at.getUint16(next + 32, true)
      const local = at.getUint32(next + 42, true)
      if (
        next + 46 + length + extra + comment > directoryBytes ||
        (flags & 1) !== 0 ||
        (method !== 0 && method !== 8) ||
        at.getUint16(next + 34, true) !== 0 ||
        local + 30 > directory
      )
        return undefined
      const header = viewOf(yield { offset: local, length: 30 })
      if (header.getUint32(0, true) !== 0x04034b50) return undefined
      const name = decoder.decode(entries.subarray(next + 46, next + 46 + length))
      if (
        !name ||
        name.startsWith('/') ||
        name.includes('\\') ||
        name.includes('\0') ||
        name
          .split('/')
          .some(part => ['.', '..', '__proto__', 'constructor', 'prototype'].includes(part)) ||
        names.has(name)
      )
        return undefined
      const localLength = header.getUint16(26, true)
      const localExtra = header.getUint16(28, true)
      const data = local + 30 + localLength + localExtra
      if (
        data + compressed > directory ||
        header.getUint16(6, true) !== flags ||
        header.getUint16(8, true) !== method ||
        decoder.decode(yield { offset: local + 30, length: localLength }) !== name
      )
        return undefined
      const expanded = at.getUint32(next + 24, true)
      if (expanded === 0xffffffff || compressed === 0xffffffff) return undefined
      names.add(name)
      parts.push({ name, compressedBytes: compressed, bytes: expanded })
      next += 46 + length + extra + comment
    }
  } catch {
    return undefined
  }
  return next === directoryBytes ? parts : undefined
}

function* officeMatches(mediaType: string, size: number): Reading<boolean> {
  const type = OFFICE_TYPES[mediaType]
  const parts = type === undefined ? undefined : yield* officeDirectory(size)
  if (type === undefined || parts === undefined) return false
  const names = new Set(parts.map(part => part.name))
  return (
    names.has('[Content_Types].xml') &&
    names.has('_rels/.rels') &&
    names.has(MAIN_PART[type.kind]) &&
    (type.hasMacros || !parts.some(part => part.name.toLowerCase().endsWith('vbaproject.bin')))
  )
}

/** Checks OOXML identity of bytes in hand; renderer resource limits belong to the reader. */
export function officePackageMatches(mediaType: string, bytes: Uint8Array): boolean {
  const reading = officeMatches(mediaType, bytes.byteLength)
  for (let step = reading.next(); ;) {
    if (step.done === true) return step.value
    const { offset, length } = step.value
    step = reading.next(bytes.subarray(offset, offset + length))
  }
}

/** The same check over a package of `size` bytes kept elsewhere: `read` answers one range. */
export async function officePackageMatchesAt(
  mediaType: string,
  size: number,
  read: (offset: number, length: number) => Promise<Uint8Array>,
): Promise<boolean> {
  const reading = officeMatches(mediaType, size)
  for (let step = reading.next(); ;) {
    if (step.done === true) return step.value
    const { offset, length } = step.value
    step = reading.next(await read(offset, length))
  }
}
