import {
  LOCAL_SETTINGS,
  readDeclarations,
  SHARED_SETTINGS,
  WRITE_BOUNDS,
  type ContentVersion,
  type Declarations,
  type RefusedSettings,
  type RelativePath,
  type SettingsFile,
  type Spelled,
  type UnreadableSettings,
  type WorkspaceContents,
} from '@omne-harness/workspace-contract'
import { unavailable, type Unavailable } from '../gate.ts'
import { INSTANCE_REPLACED, type Root } from '../instance-place.ts'
import { turns } from '../turns.ts'

export const FILE_OF = { shared: SHARED_SETTINGS, local: LOCAL_SETTINGS } as const

export type SettingsRead =
  | Readonly<{ kind: 'read'; text: string; version: ContentVersion }>
  | Readonly<{ kind: 'read'; text: null; version: 'absent' }>
type Unread = UnreadableSettings | RefusedSettings | Unavailable | typeof INSTANCE_REPLACED

/** Its byte order mark stays in the text: what is written back begins as the file does. */
function textOf(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return null
  }
}

async function readSettings(
  contents: Pick<WorkspaceContents, 'read'>,
  root: Root,
  of: SettingsFile,
): Promise<SettingsRead | Unread> {
  const file = FILE_OF[of]
  const range = { from: 0, bytes: WRITE_BOUNDS.contentBytes }
  const read = await contents
    .read({ ...root, path: file }, range)
    .catch(() => unavailable('contents'))
  switch (read.kind) {
    case 'absent':
      return { kind: 'read', text: null, version: 'absent' }
    case 'refused':
      return { kind: 'file-refused', file, refused: read.reason }
    case 'replaced':
      return INSTANCE_REPLACED
    case 'unavailable':
      return read
    case 'read': {
      const { part, bytes, version } = read.value
      if (part.byteLength < bytes) return { kind: 'file-refused', file, refused: 'too-large' }
      const text = textOf(part)
      return text === null
        ? { kind: 'unreadable', file, reason: 'it is not UTF-8' }
        : { kind: 'read', text, version }
    }
  }
}

export type BothRead = Readonly<{ kind: 'both' } & Record<SettingsFile, SettingsRead>>

export async function readBothSettings(
  contents: Pick<WorkspaceContents, 'read'>,
  root: Root,
): Promise<BothRead | Unread> {
  const [shared, local] = await Promise.all([
    readSettings(contents, root, 'shared'),
    readSettings(contents, root, 'local'),
  ])
  if (shared.kind !== 'read') return shared
  return local.kind === 'read' ? { kind: 'both', shared, local } : local
}

const NAMES_AT_ONCE = 32

export type BothSaid = Readonly<{
  kind: 'said'
  read: BothRead
  texts: Readonly<Record<SettingsFile, string | null>>
  spelled: Spelled
}>

/** Both files, and the directory each path in them names on the disk. Of more than `most` paths none is looked for: they are not read. */
export async function readBothSaid(
  contents: Pick<WorkspaceContents, 'read' | 'spelled'>,
  root: Root,
  most = Infinity,
): Promise<BothSaid | Unread> {
  const read = await readBothSettings(contents, root)
  if (read.kind !== 'both') return read
  const texts = { shared: read.shared.text, local: read.local.text }
  const written = new Set<RelativePath>()
  const said = readDeclarations(texts, path => (written.add(path), path))
  if (said.kind === 'unreadable') return said
  if (written.size > most)
    return {
      kind: 'unreadable',
      file: SHARED_SETTINGS,
      reason: `more than ${String(most)} directories are declared, with those in ${LOCAL_SETTINGS}`,
    }
  const names = new Map<RelativePath, RelativePath>()
  const inTurn = turns(NAMES_AT_ONCE)
  const found = await Promise.all(
    [...written].map(async path => {
      const name = await inTurn(() => contents.spelled({ ...root, path }))
      if (name.kind === 'read') names.set(path, name.value)
      return name
    }),
  )
  for (const each of found) {
    if (each.kind === 'unavailable') return each
    if (each.kind === 'replaced') return INSTANCE_REPLACED
  }
  return { kind: 'said', read, texts, spelled: path => names.get(path) ?? path }
}

/** What the two files of an instance declare together, by the directories as the disk names them. */
export async function readDeclared(
  contents: Pick<WorkspaceContents, 'read' | 'spelled'>,
  root: Root,
  most?: number,
): Promise<Declarations | Exclude<Unread, UnreadableSettings>> {
  const said = await readBothSaid(contents, root, most)
  return said.kind === 'said' ? readDeclarations(said.texts, said.spelled) : said
}
