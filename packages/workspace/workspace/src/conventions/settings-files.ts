import {
  LOCAL_SETTINGS,
  SHARED_SETTINGS,
  WRITE_BOUNDS,
  type ContentVersion,
  type SettingsFile,
  type SettingsTexts,
  type UnreadableSettings,
  type WorkspaceContents,
} from '@omne-harness/workspace-contract'
import { unavailable, type Unavailable } from '../gate.ts'
import { INSTANCE_REPLACED, type Root } from '../instance-place.ts'

export const FILE_OF = { shared: SHARED_SETTINGS, local: LOCAL_SETTINGS } as const

export type SettingsRead =
  | Readonly<{ kind: 'read'; text: string; version: ContentVersion }>
  | Readonly<{ kind: 'read'; text: null; version: 'absent' }>
type Unread = UnreadableSettings | Unavailable | typeof INSTANCE_REPLACED

/** Its byte order mark stays in the text: what is written back begins as the file does. */
function textOf(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return null
  }
}

export async function readSettings(
  contents: Pick<WorkspaceContents, 'read'>,
  root: Root,
  of: SettingsFile,
): Promise<SettingsRead | Unread> {
  const file = FILE_OF[of]
  const unreadable = (reason: string) => ({ kind: 'unreadable', file, reason }) as const
  const range = { from: 0, bytes: WRITE_BOUNDS.contentBytes }
  const read = await contents
    .read({ ...root, path: file }, range)
    .catch(() => unavailable('contents'))
  switch (read.kind) {
    case 'absent':
      return { kind: 'read', text: null, version: 'absent' }
    case 'refused':
      return unreadable(read.reason)
    case 'replaced':
      return INSTANCE_REPLACED
    case 'unavailable':
      return read
    case 'read': {
      const { part, bytes, version } = read.value
      if (part.byteLength < bytes) return unreadable('too-large')
      const text = textOf(part)
      return text === null ? unreadable('it is not UTF-8') : { kind: 'read', text, version }
    }
  }
}

export async function readBothTexts(
  contents: Pick<WorkspaceContents, 'read'>,
  root: Root,
): Promise<Readonly<{ kind: 'texts'; texts: SettingsTexts }> | Unread> {
  const [shared, local] = await Promise.all([
    readSettings(contents, root, 'shared'),
    readSettings(contents, root, 'local'),
  ])
  if (shared.kind !== 'read') return shared
  if (local.kind !== 'read') return local
  return { kind: 'texts', texts: { shared: shared.text, local: local.text } }
}
