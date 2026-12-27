import type { TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { WorkspaceFileChangeBody, WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import { observeChanges, type ChangeListener, type ObservingPorts } from './observing.ts'

export type FileWatchClient = Pick<ClientOf<WorkspaceProtocol>, 'observe'>
export type WatchedInstance = Readonly<{ tenant: TenantId; workspace: string; instance: string }>

/** With what is known of a change of the files, when a frame tells it. */
export type FileWatchListener = ChangeListener<WorkspaceFileChangeBody>
export type FileWatchPorts = ObservingPorts

/** Says that the files of one instance may have changed. */
export const watchFiles = (
  client: FileWatchClient,
  at: WatchedInstance,
  listener: FileWatchListener,
  ports?: FileWatchPorts,
): (() => void) =>
  observeChanges(
    signal => client.observe['observe-files'](at, { signal }),
    { heard: frame => listener.heard(frame?.change ?? null), behind: listener.behind },
    ports,
  )
