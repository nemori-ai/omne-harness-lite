import {
  scopeRoots,
  segmentsBelow,
  withinScope,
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

  const below = (root: string, path: string) => segmentsBelow(root, path, hostPathStyle())?.length
  const isIn = (root: string, path: string) => (below(root, path) ?? 0) > 0
  const nearest = (roots: readonly string[], path: string) =>
    Math.min(...roots.map(root => below(root, path) ?? Infinity))
  // A directory let be written inside a root that is lost is lost with it, unless one that stands lies nearer.
  const isLeft = (path: string) =>
    nearest(
      out.map(({ root }) => root),
      path,
    ) >=
    nearest(
      standing.map(root => root.path),
      path,
    )

  // Those that stand inside one that is lost, and could be touched before.
  const inside = (effect: FileEffect) =>
    standing
      .map(({ path }) => path)
      .filter(path => out.some(({ root }) => isIn(root, path)))
      .filter(path => withinScope(pinned, effect, path, hostPathStyle()))

  function left(effect: FileEffect): readonly string[] | undefined {
    const lets = standing.map(({ files }) => scopeRoots(files ?? pinned, effect))
    const given = scopeRoots(pinned, effect)
    if (given === undefined && lets.includes(undefined)) return undefined
    const named = lets.flatMap(each => each ?? [])
    const isLet = (path: string) =>
      lets.includes(undefined) || named.some(root => below(root, path) !== undefined)
    const kept = (given ?? named).filter(path => isLeft(path) && named.includes(path))
    return [...new Set([...kept, ...inside(effect).filter(isLet)])]
  }

  const [read, write] = [left('read'), left('write')]
  // A side with no limit lists no root, so what lies in one left out and stands is named.
  const excluding = (effect: FileEffect, side: readonly string[] | undefined) => [
    ...out.map(each => {
      const but = inside(effect).filter(path => isIn(each.root, path))
      return side === undefined && but.length > 0 ? { ...each, but } : each
    }),
    ...(pinned.except?.[effect] ?? []).map(each => {
      if (each.below === 'all' || each.but === undefined) return each
      const { but, ...rest } = each
      const back = but.filter(isLeft)
      return back.length === 0 ? rest : { ...rest, but: back }
    }),
  ]
  return {
    ...(read === undefined ? {} : { read }),
    ...(write === undefined ? {} : { write }),
    except: { read: excluding('read', read), write: excluding('write', write) },
  }
}
