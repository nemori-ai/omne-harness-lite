import { deflateSync, inflateSync } from 'fflate'

/** Why a file cannot be read: it asks for a password, it is no whole package, or it is more than is unpacked here. */
export type Unreadable = 'encrypted' | 'damaged' | 'too-large'

export type PackageLimits = Readonly<{
  entries: number
  expandedBytes: number
}>

export type ZipEntry = Readonly<{
  name: string
  method: 0 | 8
  crc: number
  packed: Uint8Array
  expandedBytes: number
  inDirectory: Uint8Array
}>

const END = 0x06054b50
const DIRECTORY = 0x02014b50
const LOCAL = 0x04034b50
const END_BYTES = 22
const DIRECTORY_BYTES = 46
const LOCAL_BYTES = 30
const COMMENT_MOST = 65_535
const COMPOUND_FILE = [0xd0, 0xcf, 0x11, 0xe0]
/** `EncryptedPackage` as a compound file names the stream that holds one. */
const ENCRYPTED_NAME = Buffer.from('EncryptedPackage', 'utf16le')

const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

function endOf(view: DataView): number {
  const last = view.byteLength - END_BYTES
  for (let at = last; at >= Math.max(0, last - COMMENT_MOST); at -= 1)
    if (view.getUint32(at, true) === END) return at
  return -1
}

/** No name that is empty, starts at a root, or has a step that is no folder of the package. */
const isPlainName = (name: string) => !/^$|^\/|\0|(?:^|\/)\.{1,2}(?:\/|$)/u.test(name)

function packedFrom(view: DataView, local: number, end: number): number | undefined {
  if (local + LOCAL_BYTES > end || view.getUint32(local, true) !== LOCAL) return undefined
  return local + LOCAL_BYTES + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
}

const decoder = new TextDecoder()
function entryAt(
  bytes: Uint8Array,
  view: DataView,
  at: number,
  end: number,
): Readonly<{ entry: ZipEntry; next: number }> | Unreadable {
  if (at + DIRECTORY_BYTES > end || view.getUint32(at, true) !== DIRECTORY) return 'damaged'
  const named = at + DIRECTORY_BYTES
  const nameEnd = named + view.getUint16(at + 28, true)
  const next = nameEnd + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)
  if (next > end) return 'damaged'
  const isEncrypted = (view.getUint16(at + 8, true) & 1) === 1
  if (isEncrypted) return 'encrypted'
  // Some older programs part the steps of a name with backslashes, and Excel takes them.
  const name = decoder.decode(bytes.subarray(named, nameEnd)).replaceAll('\\', '/')
  const method = view.getUint16(at + 10, true)
  const from = packedFrom(view, view.getUint32(at + 42, true), end)
  const to = (from ?? Infinity) + view.getUint32(at + 20, true)
  if ((method !== 0 && method !== 8) || !isPlainName(name) || to > end) return 'damaged'
  const crc = view.getUint32(at + 16, true)
  const expandedBytes = view.getUint32(at + 24, true)
  const [packed, inDirectory] = [bytes.subarray(from, to), bytes.subarray(at, next)]
  return { entry: { name, method, crc, packed, expandedBytes, inDirectory }, next }
}

/** The entries of a ZIP package in the order of its directory, or why there are none to read. Nothing is unpacked. */
export function readZip(
  bytes: Uint8Array,
  limits: PackageLimits,
): ReadonlyMap<string, ZipEntry> | Unreadable {
  if (COMPOUND_FILE.every((byte, index) => bytes[index] === byte))
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).includes(ENCRYPTED_NAME)
      ? 'encrypted'
      : 'damaged'
  const view = viewOf(bytes)
  const end = endOf(view)
  if (end < 0) return 'damaged'
  const count = view.getUint16(end + 10, true)
  if (count > limits.entries) return 'too-large'
  const entries = new Map<string, ZipEntry>()
  let at = view.getUint32(end + 16, true)
  let expanded = 0
  for (let index = 0; index < count; index += 1) {
    const found = entryAt(bytes, view, at, end)
    if (typeof found === 'string') return found
    const { entry, next } = found
    if (entries.has(entry.name)) return 'damaged'
    expanded += entry.expandedBytes
    if (expanded > limits.expandedBytes) return 'too-large'
    entries.set(entry.name, entry)
    at = next
  }
  return entries
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1
  return value
})

export function crcOf(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

const inflated = ({ packed, expandedBytes }: ZipEntry): Uint8Array | undefined => {
  try {
    return inflateSync(packed, { out: new Uint8Array(expandedBytes) })
  } catch {
    return undefined
  }
}

/** The bytes of one part, never more than its entry says; undefined when they are not what the entry says. */
export function unpacked(entry: ZipEntry): Uint8Array | undefined {
  const bytes = entry.method === 0 ? entry.packed : inflated(entry)
  return bytes?.byteLength === entry.expandedBytes && crcOf(bytes) === entry.crc ? bytes : undefined
}

const HAS_SIZES_AFTER = 8

function localOf(told: Uint8Array, nameBytes: number): Uint8Array {
  const local = new Uint8Array(LOCAL_BYTES + nameBytes)
  local.set(told.subarray(6, 28), 4)
  local.set(told.subarray(28, 30), 26)
  local.set(told.subarray(DIRECTORY_BYTES, DIRECTORY_BYTES + nameBytes), LOCAL_BYTES)
  viewOf(local).setUint32(0, LOCAL, true)
  return local
}

/** A package with other bytes in some of its parts, or without them. The others are put back as they were packed. */
export function repacked(
  entries: ReadonlyMap<string, ZipEntry>,
  changed: ReadonlyMap<string, Uint8Array | undefined>,
): Uint8Array {
  const parts: Uint8Array[] = []
  const directory: Uint8Array[] = []
  let at = 0
  for (const entry of entries.values()) {
    const bytes = changed.get(entry.name)
    if (bytes === undefined && changed.has(entry.name)) continue
    const packed = bytes === undefined ? entry.packed : deflateSync(bytes)
    const told = Uint8Array.from(entry.inDirectory)
    const view = viewOf(told)
    view.setUint16(8, view.getUint16(8, true) & ~HAS_SIZES_AFTER, true)
    if (bytes !== undefined) {
      view.setUint16(10, 8, true)
      view.setUint32(16, crcOf(bytes), true)
      view.setUint32(24, bytes.byteLength, true)
    }
    view.setUint32(20, packed.byteLength, true)
    view.setUint32(42, at, true)
    const local = localOf(told, view.getUint16(28, true))
    parts.push(local, packed)
    directory.push(told)
    at += local.byteLength + packed.byteLength
  }
  const size = directory.reduce((sum, { byteLength }) => sum + byteLength, 0)
  const end = new Uint8Array(END_BYTES)
  const view = viewOf(end)
  view.setUint32(0, END, true)
  view.setUint16(8, directory.length, true)
  view.setUint16(10, directory.length, true)
  view.setUint32(12, size, true)
  view.setUint32(16, at, true)
  return new Uint8Array(Buffer.concat([...parts, ...directory, end]))
}
