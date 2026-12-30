import { constants, cpSync, mkdirSync, readdirSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import type { WorkspaceMember } from '@omne-harness/repo-toolchain/core/workspace'

// A linked member resolves its imports in the real tree, and would load the unbroken build.
/** The members a sandbox needs as copies: the changed one, that of the tests, and those between. */
export function copiedMembers(
  changed: string,
  tests: string,
  members: readonly WorkspaceMember[],
): string[] {
  const byName = new Map(members.map(member => [member.name, member]))
  const reach = (from: WorkspaceMember, seen = new Set<string>()): Set<string> => {
    for (const name of from.dependencies) {
      const next = byName.get(name)
      if (next === undefined || seen.has(next.path)) continue
      seen.add(next.path)
      reach(next, seen)
    }
    return seen
  }
  const reached = reach(
    members.find(member => member.path === tests) ?? { ...NOTHING, path: tests },
  )
  const between = members.filter(member => reached.has(member.path) && reach(member).has(changed))
  return [...new Set([changed, tests, ...between.map(member => member.path)])].sort()
}

const NOTHING: WorkspaceMember = { path: '', name: '', scripts: {}, dependencies: [] }

/** Lays out the repository at `sandbox`: the named members as copies, everything else as links. */
export function layOut(root: string, sandbox: string, copies: readonly string[]): void {
  rmSync(sandbox, { recursive: true, force: true })
  const lay = (directory: string) => {
    mkdirSync(join(sandbox, directory), { recursive: true })
    for (const name of readdirSync(join(root, directory))) {
      const path = directory === '' ? name : `${directory}/${name}`
      if (path === '.git') continue
      if (copies.includes(path))
        cpSync(join(root, path), join(sandbox, path), {
          recursive: true,
          verbatimSymlinks: true,
          mode: constants.COPYFILE_FICLONE,
        })
      else if (copies.some(copy => copy.startsWith(`${path}/`))) lay(path)
      else symlinkSync(join(root, path), join(sandbox, path))
    }
  }
  lay('')
}
