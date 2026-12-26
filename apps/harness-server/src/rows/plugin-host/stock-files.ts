import type { Dirent } from 'node:fs'
import { open, readdir, readFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { digestBytes, packageDigest, type PackageReader } from '@omne-harness/assets'
import type { Entry } from '@omne-harness/dynamis'
import { fail, succeed } from '@omne-harness/operation-result'
import { stockEntry, type StockedPlugin, type StockItem } from '@omne-harness/plugin-host-local'

/** Where a release carries them, from the root of the app: `pnpm run stock` puts them there. */
export const SHIPPED_STOCK = fileURLToPath(new URL('../../../stock', import.meta.url))

const MANIFEST = 'plugin.json'
/** What a tenant answers for on its own, and so is not to be had by one word to an agent. */
const ANSWERED_FOR = ['notification.sources'] as const

/** One directory as a plugin to keep in stock; its version is what a tenant would hold. */
export async function stockItemIn(directory: string): Promise<StockItem> {
  const found = await readdir(directory, { recursive: true, withFileTypes: true })
  const files = await Promise.all(
    found
      .filter(entry => entry.isFile())
      .map(async entry => {
        const at = join(entry.parentPath, entry.name)
        const content = await readFile(at)
        return {
          path: relative(directory, at).split(sep).join('/'),
          bytes: content.length,
          digest: digestBytes(content),
        }
      }),
  )
  const sorted = files.sort((one, other) => (one.path < other.path ? -1 : 1))
  const manifestText = await readFile(join(directory, MANIFEST), 'utf8')
  return { version: packageDigest(sorted), manifestText, files: sorted, directory }
}

export const stockEntryOf = (item: StockItem) => stockEntry(item, ANSWERED_FOR)

const NO_FILE = 'ENOENT'
const codeOf = (error: unknown): string | undefined =>
  (error as NodeJS.ErrnoException | undefined)?.code

/** Each plugin of the directory, as it is kept in stock. One that is no such plugin is left out and told of. Null: what is there could not be read, which is not that there is nothing. */
export async function stockIn(
  root: string,
  warn: (line: string) => void,
): Promise<readonly Entry<StockItem>[] | null> {
  let names: Dirent[]
  try {
    names = await readdir(root, { withFileTypes: true })
  } catch (error) {
    if (codeOf(error) === NO_FILE) return []
    warn(`the plugins in stock cannot be read: ${String(error)}`)
    return null
  }
  const entries: Entry<StockItem>[] = []
  for (const each of names) {
    if (!each.isDirectory() || each.name.startsWith('.')) continue
    try {
      const entry = stockEntryOf(await stockItemIn(join(root, each.name)))
      if (entry.key !== each.name) throw new Error(`its manifest names ${entry.key}`)
      entries.push(entry)
    } catch (error) {
      if (![undefined, NO_FILE].includes(codeOf(error))) {
        warn(`the plugin ${each.name} in stock cannot be read: ${String(error)}`)
        return null
      }
      const why = error instanceof Error ? error.message : String(error)
      warn(`the plugin ${each.name} is not kept in stock: ${why}`)
    }
  }
  return entries
}

/** The files of one in stock, as the assets read a package. */
export function packageInStock({ directory, files }: StockedPlugin): PackageReader {
  return {
    manifest: async () => succeed({ entries: files }),
    async open(path, expected) {
      const listed = files.find(file => file.path === path && file.digest === expected)
      if (listed === undefined) return fail('entry-not-found')
      const handle = await open(join(directory, ...path.split('/')), 'r').catch(() => undefined)
      if (handle === undefined) return fail('material-unavailable')
      try {
        const content = new Uint8Array(await handle.readFile())
        return digestBytes(content) === expected ? succeed(content) : fail('material-unavailable')
      } catch {
        return fail('unavailable')
      } finally {
        await handle.close()
      }
    },
  }
}
