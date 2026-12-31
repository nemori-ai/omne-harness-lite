import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { digestBytes, type PackageReader } from '@omne-harness/assets'

type File = Readonly<{ path: string; bytes: Uint8Array }>

/** A package over files read already: what is judged is what was read, whatever happens on disk after. */
export function packageOf(files: readonly File[]): PackageReader {
  const sorted = files
    .map(({ path, bytes }) => ({ path, bytes, digest: digestBytes(bytes) }))
    .sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)))
  return {
    manifest: async () => ({
      ok: {
        entries: sorted.map(({ path, bytes, digest }) => ({ path, bytes: bytes.length, digest })),
      },
    }),
    open: async (path, expected) => {
      const found = sorted.find(each => each.path === path && each.digest === expected)
      return found === undefined ? { failure: 'entry-not-found' } : { ok: found.bytes }
    },
  }
}

export const packageOfTexts = (files: Readonly<Record<string, string>>): PackageReader =>
  packageOf(
    Object.entries(files).map(([path, text]) => ({ path, bytes: new TextEncoder().encode(text) })),
  )

/** Every regular file under a directory; a name that is neither a file nor a directory stops it, as publishing would. */
export async function filesUnder(root: string, prefix = ''): Promise<File[] | string> {
  const found: File[] = []
  const entries = await readdir(join(root, prefix), { withFileTypes: true }).catch(() => null)
  if (entries === null) return `cannot read ${join(root, prefix)}`
  for (const entry of entries) {
    const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`
    if (entry.isDirectory()) {
      const inner = await filesUnder(root, path)
      if (typeof inner === 'string') return inner
      found.push(...inner)
    } else if (entry.isFile()) found.push({ path, bytes: await readFile(join(root, path)) })
    else return `${path} is not a regular file`
  }
  return found
}
