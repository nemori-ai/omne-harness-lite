import { readdir, readFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { digestBytes, type PackageReader } from '@omne-harness/assets'

export type Files = ReadonlyMap<string, Uint8Array>

/** Every file of the given directories of a package, by its path in the package. */
export async function filesIn(root: URL, directories: readonly string[]): Promise<Files> {
  const top = fileURLToPath(root)
  const files = new Map<string, Uint8Array>()
  for (const directory of directories) {
    const found = await readdir(join(top, directory), { recursive: true, withFileTypes: true })
    for (const entry of found) {
      if (!entry.isFile()) continue
      const at = join(entry.parentPath, entry.name)
      files.set(relative(top, at).split(sep).join('/'), await readFile(at))
    }
  }
  return files
}

/** Files already read, as the assets read a package. */
export function packageOf(files: Files): PackageReader {
  const entries = [...files]
    .map(([path, content]) => ({ path, bytes: content.length, digest: digestBytes(content) }))
    .sort((left, right) => (left.path < right.path ? -1 : 1))
  return {
    manifest: async () => ({ ok: { entries } }),
    async open(path, expected) {
      const content = files.get(path)
      const listed = entries.some(entry => entry.path === path && entry.digest === expected)
      return content === undefined || !listed ? { failure: 'entry-not-found' } : { ok: content }
    },
  }
}
