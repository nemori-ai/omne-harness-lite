import type { TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import { DraftKeeping } from './draft-keeping.ts'
import type { DraftMarks } from './file-drafts.ts'
import type { FileReads } from './file-reads.ts'
import { FileTrails } from './file-trails.ts'
import { watchFiles } from './file-watch.ts'
import { FreshMarks } from './fresh-marks.ts'
import { sharedFileWatch } from './shared-watch.ts'
import type { TextStore } from './tree-memory.ts'

/** What follows the files of the instances looked at here: the record of each is read in one place, and tells what is
 * fresh and what went where. */
export function followedFiles(
  given: Readonly<{
    client: ClientOf<WorkspaceProtocol>
    reads: FileReads
    drafts: DraftMarks
    tenant: () => TenantId | undefined
    store: (() => TextStore) | undefined
  }>,
) {
  const { client, reads, drafts, tenant, store } = given
  const trails = new FileTrails(at => fresh.readOn(at))
  const keeping = new DraftKeeping({ drafts, trails, reads, tenant })
  const fresh: FreshMarks = new FreshMarks(client, store, (at, changes, isPast) => {
    trails.recorded(at, changes, isPast)
    return keeping.settle()
  })
  const watch = sharedFileWatch(client, watchFiles, (at, move) => void trails.said(at, move))
  return { trails, keeping, fresh, watch, stop: keeping.start() }
}
