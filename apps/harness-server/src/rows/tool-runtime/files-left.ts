import {
  scopeRoots,
  segmentsBelow,
  type ExcludedRoot,
  type FileEffect,
  type FilesScope,
} from '@omne-harness/execution-environment-contract'
import { hostPathStyle } from '@omne-harness/execution-environment-host-local'
import type { ToolCallRoot } from '@omne-harness/tool-contract'

/** A root of a call, and why its tenant may not work there now; without `lost` it may. */
export type AskedRoot = Readonly<{ root: ToolCallRoot; lost?: string }>

/** What a call may still touch when some of its roots are lost: what they let is gone, and their directories are out, except where another root lies deeper in them. Never wider than what it is pinned to. */
export function filesLeft(pinned: FilesScope, asked: readonly AskedRoot[]): FilesScope {
  if (asked.every(({ lost }) => lost === undefined)) return pinned
  const standing = asked.filter(({ lost }) => lost === undefined).map(({ root }) => root)
  const out = asked.flatMap(({ root: { path }, lost }): ExcludedRoot[] =>
    lost === undefined || standing.some(root => root.path === path)
      ? []
      : [{ root: path, below: 'deepest', why: lost }],
  )

  function left(effect: FileEffect): readonly string[] | undefined {
    const lets = standing.map(({ files }) => scopeRoots(files ?? pinned, effect))
    const given = scopeRoots(pinned, effect)
    if (given !== undefined) return given.filter(path => lets.some(each => each?.includes(path)))
    return lets.includes(undefined) ? undefined : [...new Set(lets.flatMap(each => each ?? []))]
  }

  const [read, write] = [left('read'), left('write')]
  const isIn = (root: string, path: string) =>
    (segmentsBelow(root, path, hostPathStyle())?.length ?? 0) > 0
  // A side with no limit lists no root, so what lies in one left out and stands is named.
  const excluding = (effect: FileEffect, side: readonly string[] | undefined) => [
    ...out.map(each => {
      const but = standing.map(({ path }) => path).filter(path => isIn(each.root, path))
      return side === undefined && but.length > 0 ? { ...each, but } : each
    }),
    ...(pinned.except?.[effect] ?? []),
  ]
  return {
    ...(read === undefined ? {} : { read }),
    ...(write === undefined ? {} : { write }),
    except: { read: excluding('read', read), write: excluding('write', write) },
  }
}
