import {
  excludedRoots,
  scopeRoots,
  type FilesScope,
} from '@omne-harness/execution-environment-contract'
import { canonicalHostPath } from '@omne-harness/execution-environment-host-local'
import { relativePath, ROOT_PATH, type RelativePath } from '@omne-harness/workspace-contract'
import { isAbsolute, relative, sep } from 'node:path'

export type ScopeLines = Readonly<{
  opens: readonly RelativePath[]
  shuts: readonly RelativePath[]
}>

/** Where the reads of a scope open and shut in an instance, by the path from its root. What lies elsewhere is left out. */
export async function scopeLines(root: string, files: FilesScope): Promise<ScopeLines> {
  const top = (await canonicalHostPath(root, true)) ?? root
  const placed = async (path: string): Promise<readonly RelativePath[]> => {
    const below = relative(top, (await canonicalHostPath(path, true)) ?? path)
    if (below === '') return [ROOT_PATH]
    if (isAbsolute(below) || below.split(sep)[0] === '..') return []
    const found = relativePath(below.split(sep).join('/'))
    return found === null ? [] : [found]
  }
  const all = async (paths: readonly string[]) => (await Promise.all(paths.map(placed))).flat()
  const out = excludedRoots(files, 'read')
  const given = out.flatMap(each => (each.below === 'deepest' ? (each.but ?? []) : []))
  const [opens, shuts] = await Promise.all([
    all([...(scopeRoots(files, 'read') ?? []), ...given]),
    all(out.map(each => each.root)),
  ])
  return { opens, shuts }
}
