import type { Context } from '@deepseek-ai/cordis'
import type { Externals } from './external-live.ts'
import type { ExternalStart } from './external-rows.ts'
import type { RowSpec } from './loader.ts'
import type { ResolvedTree } from './plugin-tree.ts'
import type { LoadedRow } from './readiness.ts'
import type { rowOrder } from './row-order.ts'
import type { RunServeOptions } from './run.ts'
import type { RowSupervision } from './shutdown.ts'
import { treeDirectoryFile } from './startup-directory.ts'
import { pluginRows } from './types.ts'

/** What a started process serves with: its rows, the external rows it mounted, and the file it keeps. */
export function servingOf(
  given: Readonly<{
    registry: RowSupervision
    root: Context
    rows: readonly RowSpec[]
    loaded: readonly LoadedRow[]
    order: ReturnType<typeof rowOrder>
    tree: ResolvedTree
    external: ExternalStart
    externals: Externals
    options: RunServeOptions
  }>,
) {
  return {
    externals: given.externals,
    registry: given.registry,
    root: given.root,
    rows: given.rows,
    loaded: given.loaded,
    order: given.order,
    named: given.tree.named ?? [],
    external: given.external,
    directoryFile:
      given.options.role === 'storage' ? treeDirectoryFile(pluginRows(given.tree.rows)) : undefined,
  }
}
