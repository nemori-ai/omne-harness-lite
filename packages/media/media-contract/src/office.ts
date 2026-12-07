const OFFICE_PARTS: Readonly<Record<string, string>> = {
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'word/document.xml',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xl/workbook.xml',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation':
    'ppt/presentation.xml',
}
export const OFFICE_MEDIA_TYPES = Object.keys(OFFICE_PARTS)

type OfficeZipPart = Readonly<{ name: string; compressedBytes: number; bytes: number }>

/** Read one unambiguous ZIP directory without inflation or resource-budget policy. */
function readOfficeDirectory(bytes: Uint8Array): readonly OfficeZipPart[] | undefined {
  if (bytes.length < 22) return undefined
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(0, true) !== 0x04034b50) return undefined
  let end = bytes.length - 22
  const floor = Math.max(0, end - 65535)
  while (end >= floor && view.getUint32(end, true) !== 0x06054b50) end -= 1
  if (end < floor || end + 22 + view.getUint16(end + 20, true) !== bytes.length) return undefined
  const count = view.getUint16(end + 10, true)
  const size = view.getUint32(end + 12, true)
  let at = view.getUint32(end + 16, true)
  if (
    view.getUint16(end + 4, true) !== 0 ||
    view.getUint16(end + 6, true) !== 0 ||
    view.getUint16(end + 8, true) !== count ||
    count === 0 ||
    count === 65535 ||
    at + size !== end
  )
    return undefined
  const directory = at
  const names = new Set<string>()
  const parts: OfficeZipPart[] = []
  const decoder = new TextDecoder('utf-8', { fatal: true })
  try {
    for (let index = 0; index < count; index += 1) {
      if (at + 46 > end || view.getUint32(at, true) !== 0x02014b50) return undefined
      const flags = view.getUint16(at + 8, true)
      const method = view.getUint16(at + 10, true)
      const compressed = view.getUint32(at + 20, true)
      const length = view.getUint16(at + 28, true)
      const extra = view.getUint16(at + 30, true)
      const comment = view.getUint16(at + 32, true)
      const local = view.getUint32(at + 42, true)
      if (
        at + 46 + length + extra + comment > end ||
        (flags & 1) !== 0 ||
        (method !== 0 && method !== 8) ||
        view.getUint16(at + 34, true) !== 0 ||
        local + 30 > directory ||
        view.getUint32(local, true) !== 0x04034b50
      )
        return undefined
      const name = decoder.decode(bytes.subarray(at + 46, at + 46 + length))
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
      const localLength = view.getUint16(local + 26, true)
      const localExtra = view.getUint16(local + 28, true)
      const data = local + 30 + localLength + localExtra
      if (
        data + compressed > directory ||
        view.getUint16(local + 6, true) !== flags ||
        view.getUint16(local + 8, true) !== method ||
        decoder.decode(bytes.subarray(local + 30, local + 30 + localLength)) !== name
      )
        return undefined
      const expanded = view.getUint32(at + 24, true)
      if (expanded === 0xffffffff || compressed === 0xffffffff) return undefined
      names.add(name)
      parts.push({ name, compressedBytes: compressed, bytes: expanded })
      at += 46 + length + extra + comment
    }
  } catch {
    return undefined
  }
  return at === end ? parts : undefined
}

/** Checks OOXML identity; renderer resource limits belong to the reader. */
export function officePackageMatches(mediaType: string, bytes: Uint8Array): boolean {
  const main = OFFICE_PARTS[mediaType]
  const parts = main === undefined ? undefined : readOfficeDirectory(bytes)
  if (parts === undefined) return false
  const names = new Set(parts.map(part => part.name))
  return (
    names.has('[Content_Types].xml') &&
    names.has('_rels/.rels') &&
    names.has(main!) &&
    !parts.some(part => part.name.toLowerCase().endsWith('vbaproject.bin'))
  )
}
