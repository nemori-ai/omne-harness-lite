import {
  LOCAL_SETTINGS,
  readDeclarations,
  SHARED_SETTINGS,
  WRITE_BOUNDS,
  type ContentVersion,
  type Declarations,
  type RefusedSettings,
  type SettingsFile,
  type UnreadableSettings,
  type WorkspaceContents,
} from '@omne-harness/workspace-contract'
import { unavailable, type Unavailable } from '../gate.ts'
import { INSTANCE_REPLACED, type Root } from '../instance-place.ts'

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

/** What the two files of an instance declare together. */
export async function readDeclared(
  contents: Pick<WorkspaceContents, 'read'>,
  root: Root,
): Promise<Declarations | Exclude<Unread, UnreadableSettings>> {
  const read = await readBothSettings(contents, root)
  return read.kind === 'both'
    ? readDeclarations({ shared: read.shared.text, local: read.local.text })
    : read
}
