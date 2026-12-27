import {
  because,
  LOCAL_SETTINGS,
  readCopySettings,
  SHARED_SETTINGS,
  WRITE_BOUNDS,
  type CheckpointId,
  type Checkpoints,
  type CopySettingsRead,
  type InstanceId,
  type WorkspaceContents,
} from '@omne-harness/workspace-contract'
import type { WorkspaceStore } from '../store.ts'
import type { Places } from './places.ts'
import { Hindered, kept, readIn } from './trouble.ts'

export type SettingsDependencies = Readonly<{
  store: Pick<WorkspaceStore, 'copy'>
  contents: Pick<WorkspaceContents, 'read'>
  places: Places
}>

type Of = Readonly<{ tenant: string; workspace: string; source: InstanceId }>

const textOf = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

/** What is written there belongs to the machine, so it is taken from where a person can have written it: from what is no copy. */
async function localText(deps: SettingsDependencies, of: Of): Promise<string | null> {
  let source = of.source
  for (;;) {
    const above = readIn(await deps.store.copy(source))
    if (above === null) break
    source = above.origin.source
  }
  const found = await deps.places.find(of.tenant, of.workspace, source)
  if (found.kind !== 'place') return null
  const range = { from: 0, bytes: WRITE_BOUNDS.contentBytes }
  const read = await deps.contents.read({ ...found.place.root, path: LOCAL_SETTINGS }, range)
  if (read.kind === 'read') return textOf(read.value.part)
  if (read.kind === 'absent') return null
  throw new Hindered('now', `${LOCAL_SETTINGS}: ${'reason' in read ? read.reason : read.kind}`)
}

/** The shared ones as they are in this checkpoint: what is about to be written decides what it is checked by. */
export async function settingsIn(
  deps: SettingsDependencies,
  checkpoints: Pick<Checkpoints, 'read'>,
  checkpoint: CheckpointId,
  of: Of,
): Promise<CopySettingsRead> {
  const shared = kept(
    await checkpoints.read(checkpoint, SHARED_SETTINGS, WRITE_BOUNDS.contentBytes),
  )
  if (shared.kind === 'link' || shared.kind === 'too-large')
    return {
      kind: 'unreadable',
      file: SHARED_SETTINGS,
      reason: because('not-readable', shared.kind),
    }
  return readCopySettings({
    shared: shared.kind === 'file' ? textOf(shared.bytes) : null,
    local: await localText(deps, of),
  })
}
