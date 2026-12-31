import { inflateSync } from 'fflate'

/** Why a file cannot be read: it asks for a password, it is no whole package, or it is more than is unpacked here. */
export type Unreadable = 'encrypted' | 'damaged' | 'too-large'

export type PackageLimits = Readonly<{
  /** Parts in one package. */
  entries: number
  /** Bytes of all its parts, unpacked. */
  expandedBytes: number
}>

export type ZipEntry = Readonly<{
  name: string
  method: 0 | 8
  crc: number
  /** Its bytes as they are packed. */
  packed: Uint8Array
  expandedBytes: number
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

const isPlainName = (name: string) =>
  name !== '' &&
  !name.includes('\0') &&
  !name
    .split('/')
    .some((step, index) => step === '..' || step === '.' || (step === '' && index === 0))

/** The entries of a ZIP package in the order of its directory, or why there are none to read. Nothing is unpacked. */
export function readZip(
  bytes: Uint8Array,
  limits: PackageLimits,
): ReadonlyMap<string, ZipEntry> | Unreadable {
  if (COMPOUND_FILE.every((byte, index) => bytes[index] === byte))
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).includes(ENCRYPTED_NAME)
      ? 'encrypted'
      : 'damaged'
  if (bytes.byteLength < END_BYTES) return 'damaged'
  const view = viewOf(bytes)
  const end = endOf(view)
  if (end < 0) return 'damaged'
  const count = view.getUint16(end + 10, true)
  let at = view.getUint32(end + 16, true)
  if (count > limits.entries) return 'too-large'
  const entries = new Map<string, ZipEntry>()
  const decoder = new TextDecoder('utf-8')
  let expanded = 0
  for (let index = 0; index < count; index += 1) {
    if (at + DIRECTORY_BYTES > end || view.getUint32(at, true) !== DIRECTORY) return 'damaged'
    const nameBytes = view.getUint16(at + 28, true)
    const next =
      at +
      DIRECTORY_BYTES +
      nameBytes +
      view.getUint16(at + 30, true) +
      view.getUint16(at + 32, true)
    if (next > end) return 'damaged'
    const written = decoder.decode(
      bytes.subarray(at + DIRECTORY_BYTES, at + DIRECTORY_BYTES + nameBytes),
    )
    // Some older programs part the steps of a name with backslashes, and Excel takes them.
    const name = written.replaceAll('\\', '/')
    const isEncrypted = (view.getUint16(at + 8, true) & 1) === 1
    if (isEncrypted) return 'encrypted'
    const method = view.getUint16(at + 10, true)
    const packedBytes = view.getUint32(at + 20, true)
    const expandedBytes = view.getUint32(at + 24, true)
    const local = view.getUint32(at + 42, true)
    if ((method !== 0 && method !== 8) || !isPlainName(name) || entries.has(name)) return 'damaged'
    if (local + LOCAL_BYTES > end || view.getUint32(local, true) !== LOCAL) return 'damaged'
    const from =
      local + LOCAL_BYTES + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
    if (from + packedBytes > end) return 'damaged'
    expanded += expandedBytes
    if (expanded > limits.expandedBytes) return 'too-large'
    const packed = bytes.subarray(from, from + packedBytes)
    entries.set(name, { name, method, crc: view.getUint32(at + 16, true), packed, expandedBytes })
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

/** The bytes of one part, never more than its entry says; undefined when they are not what the entry says. */
export function unpacked(entry: ZipEntry): Uint8Array | undefined {
  if (entry.method === 0)
    return entry.packed.byteLength === entry.expandedBytes ? entry.packed : undefined
  try {
    const bytes = inflateSync(entry.packed, { out: new Uint8Array(entry.expandedBytes) })
    return bytes.byteLength === entry.expandedBytes && crcOf(bytes) === entry.crc
      ? bytes
      : undefined
  } catch {
    return undefined
  }
}
