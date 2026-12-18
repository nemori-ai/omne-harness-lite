/** The steps of writing a retrieved file through the main process, one channel each. */
export const SAVE_IPC = {
  begin: 'omne:save:begin',
  write: 'omne:save:write',
  end: 'omne:save:end',
  keep: 'omne:save:keep',
  discard: 'omne:save:discard',
} as const

/** The most one write carries: a page of a read is far less. */
export const MAX_SAVE_PART_BYTES = 4 * 1024 * 1024
const MAX_NAME_CHARACTERS = 255

export type SaveBegin = Readonly<{ name: string; bytes: number }>
export type SaveAnswer =
  | Readonly<{ kind: 'begun'; id: string }>
  | Readonly<{ kind: 'cancelled' }>
  | Readonly<{ kind: 'written' }>
  | Readonly<{ kind: 'ended'; digest: string }>
  | Readonly<{ kind: 'done' }>
  | Readonly<{ kind: 'failed'; reason: string }>

/** What the page may ask of the main process to write a file it retrieves, and nothing else. */
export interface SaveBridge {
  begin(this: void, input: SaveBegin): Promise<SaveAnswer>
  write(this: void, id: string, part: Uint8Array): Promise<SaveAnswer>
  end(this: void, id: string): Promise<SaveAnswer>
  keep(this: void, id: string): Promise<SaveAnswer>
  discard(this: void, id: string): Promise<SaveAnswer>
}

export function saveBegin(raw: unknown): SaveBegin | undefined {
  if (!raw || typeof raw !== 'object') return
  const { name, bytes } = raw as Record<string, unknown>
  if (typeof name !== 'string' || name.length === 0 || name.length > MAX_NAME_CHARACTERS) return
  if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 0) return
  return { name, bytes }
}

export const saveId = (raw: unknown): string | undefined =>
  typeof raw === 'string' && /^[0-9a-f-]{36}$/u.test(raw) ? raw : undefined

export const savePart = (raw: unknown): Uint8Array | undefined =>
  raw instanceof Uint8Array && raw.byteLength <= MAX_SAVE_PART_BYTES ? raw : undefined

/** A name the save dialog offers: no folders and no characters a file system refuses. */
export const savedName = (name: string): string =>
  [...name]
    .map(char => (char.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(char) ? '_' : char))
    .join('')
    .replace(/^\.+/u, '') || '附件'
