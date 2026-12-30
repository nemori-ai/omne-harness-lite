import type { Access } from '@omne-harness/legal-identity'
import {
  relativePath,
  type ChangeAuthor,
  type DeclareAsked,
  type FileAt,
  type NotReached,
  type WorkspaceConventions,
  type WriteName,
} from '@omne-harness/workspace-contract'
import { rootOf } from '../instance-place.ts'
import {
  createDeclarationWriting,
  not,
  type Declaring,
  type NotDeclared,
} from './declaration-writing.ts'
import type { ConventionsDependencies } from './dependencies.ts'

export function createDeclaring<P>({
  instances,
  contents,
  writes,
  stock,
}: ConventionsDependencies<P>): Pick<WorkspaceConventions<P>, 'declare' | 'fate'> {
  const writing = createDeclarationWriting({ contents, writes })

  async function reached(
    access: Access<P>,
    at: FileAt,
    name: WriteName,
    asked: DeclareAsked,
    by?: ChangeAuthor,
  ): Promise<Readonly<{ kind: 'reached'; declaring: Declaring<P> }> | NotDeclared | NotReached> {
    const place = await rootOf(instances, access, at)
    if (place.kind !== 'root') return place
    const path = relativePath(at.path)
    if (path === null) return not({ kind: 'refused', reason: 'bad-path' })
    const { root } = place
    const named = await contents.spelled({ ...root, path })
    if (named.kind !== 'read') return not({ kind: 'unavailable' })
    const declaring = { access, at, root, path: named.value, name, asked, by }
    return { kind: 'reached', declaring }
  }

  async function directoryRefusal({ root, path }: Declaring<P>): Promise<NotDeclared | null> {
    const looked = await contents.stat({ ...root, path })
    switch (looked.kind) {
      case 'read':
        if (looked.value.kind === 'directory') return null
        return not({
          kind: 'refused',
          reason: looked.value.kind === 'link' ? 'is-link' : 'not-a-directory',
        })
      case 'absent':
        return not({ kind: 'refused', reason: 'absent' })
      case 'refused':
        return not(looked)
      default:
        return not({ kind: 'unavailable' })
    }
  }

  return {
    async declare(access, at, name, asked, by) {
      const place = await reached(access, at, name, asked, by)
      if (place.kind === 'not-declared') return { ...place, isInstalled: false, aside: [] }
      if (place.kind !== 'reached') return place
      const { declaring } = place
      const refusal = asked.act === 'follow' ? await directoryRefusal(declaring) : null
      if (refusal !== null) return { ...refusal, isInstalled: false, aside: [] }
      const { install } = asked
      if (install !== null) {
        const installed = await stock
          .install(access, name.id, install)
          .catch(() => ({ kind: 'unknown' }) as const)
        if (installed.kind === 'unknown') return { kind: 'unknown', step: 'install' }
        if (installed.kind !== 'installed') return installed
      }
      const answer = await writing.write(declaring)
      const isInstalled = install !== null
      if (answer.kind === 'not-declared') return { ...answer, isInstalled }
      return isInstalled && answer.kind === 'unavailable'
        ? { ...not({ kind: 'unavailable' }), isInstalled, aside: [] }
        : answer
    },

    async fate(access, at, name, asked) {
      const place = await reached(access, at, name, asked)
      if (place.kind === 'not-declared')
        return { kind: 'not-declared', isInstalled: null, aside: [] }
      if (place.kind !== 'reached') return place
      const { declaring } = place
      const fate = await writing.fate(declaring)
      if (fate.kind !== 'not-declared') return fate
      const isInstalled =
        asked.install === null
          ? null
          : await stock.installed(access, name.id, asked.install).catch(() => null)
      return { ...fate, isInstalled }
    },
  }
}
