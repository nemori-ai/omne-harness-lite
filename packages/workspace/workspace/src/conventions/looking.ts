import type { Access } from '@omne-harness/legal-identity'
import {
  CODE_CONVENTION,
  CONVENTION_BOUNDS,
  conventionStanding,
  declarationOver,
  pathBelow,
  pathSegments,
  readDeclarations,
  relativePath,
  saidOf,
  type ConventionHere,
  type ConventionProposal,
  type DeclaredConvention,
  type RelativePath,
  type StockedConvention,
  type WorkspaceConventions,
} from '@omne-harness/workspace-contract'
import { unavailable } from '../gate.ts'
import { rootOf, type Root } from '../instance-place.ts'
import { turns } from '../turns.ts'
import type { ConventionsDependencies } from './dependencies.ts'
import { readBothSaid, readDeclared } from './settings-files.ts'

const LOOKS_AT_ONCE = 32

type Candidate = Omit<ConventionProposal, 'path'>

const isName = (sign: string): boolean => {
  const path = relativePath(sign)
  return path !== null && pathSegments(path).length === 1
}

export function createLooking<P>({
  instances,
  contents,
  interpretations,
  stock,
}: ConventionsDependencies<P>) {
  const inTurn = turns(LOOKS_AT_ONCE)
  const isThere = (root: Root, path: RelativePath, kind?: 'directory'): Promise<boolean> =>
    inTurn(() => contents.stat({ ...root, path })).then(
      looked => looked.kind === 'read' && (kind === undefined || looked.value.kind === kind),
      () => false,
    )

  async function stockedNow(access: Access<P>): Promise<readonly StockedConvention[]> {
    const listed = await stock.list(access).catch(() => null)
    return listed?.kind === 'read' ? listed.stocked : []
  }

  async function standings(
    { tenant }: Access<P>,
    root: Root,
    declared: readonly DeclaredConvention[],
    stocked: readonly StockedConvention[],
  ): Promise<readonly ConventionHere[]> {
    return Promise.all(
      declared.map(async ({ path, convention, writtenIn }) => {
        const said = { convention, isThere: await isThere(root, path, 'directory') }
        const standing = conventionStanding({ kind: 'declared', ...said }, name =>
          interpretations.presentFor(tenant, name),
        ) as ConventionHere['standing']
        const from = stocked.find(each => each.convention === convention) ?? null
        return {
          path,
          isThere: said.isThere,
          writtenIn,
          standing,
          stocked: standing.kind === 'not-installed' ? from : null,
        }
      }),
    )
  }

  /** What is installed comes first. A plugin the person switched off or changed is not theirs to be offered. */
  function candidates(
    { tenant }: Access<P>,
    stocked: readonly StockedConvention[],
  ): readonly Candidate[] {
    const here = [...(interpretations.all(tenant) ?? [])].map(([convention, interpretation]) => ({
      convention,
      interpretation,
      from: null,
    }))
    const offered = stocked.flatMap(
      ({ convention, interpretation, plugin, version, standing }): readonly Candidate[] =>
        (standing === 'absent' || standing === 'held') &&
        interpretations.presentFor(tenant, convention).kind === 'none'
          ? [{ convention, interpretation, from: { plugin, version } }]
          : [],
    )
    return [...here, ...offered]
  }

  async function looksLike(root: Root, path: RelativePath, { interpretation }: Candidate) {
    const signs = (interpretation.signs ?? []).filter(isName)
    const found = await Promise.all(signs.map(sign => isThere(root, pathBelow(path, sign))))
    return found.includes(true)
  }

  async function proposals(
    root: Root,
    declared: readonly DeclaredConvention[],
    lookedAt: readonly RelativePath[],
    among: readonly Candidate[],
  ): Promise<readonly ConventionProposal[]> {
    const found = await Promise.all(
      lookedAt.flatMap(path => {
        const over = declarationOver(declared, path)
        if (over?.path === path) return []
        return among
          .filter(({ convention }) => convention !== over?.convention)
          .map(async each => ((await looksLike(root, path, each)) ? [{ path, ...each }] : []))
      }),
    )
    return found.flat()
  }

  const read: WorkspaceConventions<P>['read'] = async (access, at, asked) => {
    const place = await rootOf(instances, access, at)
    if (place.kind !== 'root') return place
    const { root } = place
    const [said, stocked] = await Promise.all([readDeclared(contents, root), stockedNow(access)])
    if (said.kind === 'unreadable' || said.kind === 'file-refused')
      return { kind: 'read', declared: said, proposed: [] }
    if (said.kind !== 'read') return said
    const lookedAt = [...new Set(asked)].flatMap(text => relativePath(text) ?? [])
    const [directories, proposed] = await Promise.all([
      standings(access, root, said.declared.slice(0, CONVENTION_BOUNDS.declared), stocked),
      proposals(root, said.declared, lookedAt, candidates(access, stocked)),
    ])
    return {
      kind: 'read',
      declared: { kind: 'read', directories, total: said.declared.length },
      proposed,
    }
  }
  const of: WorkspaceConventions<P>['of'] = async (access, at) => {
    const place = await rootOf(instances, access, at)
    if (place.kind !== 'root') return place
    const { root } = place
    const [named, said] = await Promise.all([
      contents.spelled({ ...root, path: at.path }),
      readBothSaid(contents, root),
    ])
    if (named.kind !== 'read') return unavailable('contents')
    if (said.kind !== 'said') return said
    const path = named.value
    const each = saidOf(said.texts, path, said.spelled)
    const all = readDeclarations(said.texts, said.spelled)
    if (each.kind !== 'read') return each
    if (all.kind !== 'read') return all
    const declared = all.declared.filter(
      one => one.path === path && one.convention !== CODE_CONVENTION,
    )
    const [here = null] = await standings(access, root, declared, await stockedNow(access))
    return { kind: 'read', path, shared: each.shared.said, local: each.local.said, here }
  }

  return { read, of }
}
