import { isAbsolute } from 'node:path'
import { z } from 'zod'
import type { RowSpec } from './loader.ts'
import type { PluginRow, TreeRow } from './types.ts'
import { sessionStorageRowConfigSchema } from './rows/session-storage/config.ts'
import { prepareTenantDirectory } from './rows/session-storage/initialize.ts'

const storageLocationSchema = z.object({
  storageRoot: z.string().refine(isAbsolute),
})

export function prepareStartupDirectory(rows: readonly RowSpec[]): void {
  const session = rows.find(
    spec => spec.row.id === 'session-storage' && spec.implementation === 'real',
  )
  if (session === undefined) return
  const storage = rows.find(spec => spec.row.id === 'storage' && spec.implementation === 'real')
  if (storage === undefined) throw new Error('real directory requires a real storage row')
  const { directoryFile } = sessionStorageRowConfigSchema.parse(session.row.config)
  const { storageRoot } = storageLocationSchema.parse(storage.row.config)
  prepareTenantDirectory({ storageRoot, directoryFile })
}

/** The directory file the tree names, when it assembles a real session storage. */
export function treeDirectoryFile(rows: readonly TreeRow[]): string | undefined {
  const session = rows.find(row => row.id === 'session-storage' && row.plugin !== 'stubPlugin')
  if (session === undefined) return undefined
  return sessionStorageRowConfigSchema.parse(session.config).directoryFile
}

/** Prepares the tenant directory from the tree alone: the daemon runs this before it starts children. */
export function prepareTreeDirectory(rows: readonly PluginRow[]): void {
  const directoryFile = treeDirectoryFile(rows)
  if (directoryFile === undefined) return
  const storage = rows.find(row => row.id === 'storage' && row.plugin !== 'stubPlugin')
  if (storage === undefined) throw new Error('real directory requires a real storage row')
  const { storageRoot } = storageLocationSchema.parse(storage.config)
  prepareTenantDirectory({ storageRoot, directoryFile })
}
