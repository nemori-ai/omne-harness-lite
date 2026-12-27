import type {
  WorkspaceCopyBody,
  WorkspaceLandingBody,
  WorkspaceOwnCopyBody,
} from '@omne-harness/workspace-protocol'
import type { CopiesBook, WorkspaceAt } from './copies-book.ts'
import type { FileRoot } from './file-tree.ts'
import { isClosed, isUnderWay } from './copy-stages.ts'
import type { Reading } from './reading.ts'

/** One instance a session works in, or the one its copy was made of, with the copies made of it. */
export type SourceNow = Readonly<{
  at: WorkspaceAt
  source: string
  name: string
  copies: readonly WorkspaceCopyBody[]
  landings: Reading<Readonly<{ landings: readonly WorkspaceLandingBody[]; next: number | null }>>
  behind: string | null
}>

type Root = Pick<FileRoot, 'at' | 'name'>
type Source = Omit<SourceNow, 'landings' | 'behind'>

/** The instances to look at: each root of the session, what it is a copy of, and never one twice. */
export function sourcesOf(book: CopiesBook, roots: readonly Root[]): readonly Source[] {
  const found = new Map<string, Source>()
  for (const { at, name } of roots) {
    const { tenant, workspace, instance } = at
    const read = book.copies(at)
    const all = read.kind === 'read' ? read.value.copies : []
    const own = all.find(({ copy }) => copy === instance)
    for (const source of [instance, ...(own === undefined ? [] : [own.source])]) {
      if (found.has(source)) continue
      const copies = all.filter(copy => copy.source === source)
      const called = source === instance ? name : (book.nameOf(at, source) ?? '原来的目录')
      found.set(source, { at: { tenant, workspace }, source, name: called, copies })
    }
  }
  return [...found.values()]
}

const behindOf = (reading: Reading<unknown>): string | null =>
  reading.kind === 'read' ? reading.behind : null

/** With what landed in each. One no copy is made of now and nothing landed in is left out. */
export const sourcesNow = (book: CopiesBook, roots: readonly Root[]): readonly SourceNow[] =>
  sourcesOf(book, roots)
    .map(source => ({
      ...source,
      landings: book.landings(source.at, source.source),
      behind: book.behind(source.at) ?? behindOf(book.copies(source.at)),
    }))
    .filter(
      ({ copies, landings }) =>
        copies.some(copy => !isClosed(copy)) ||
        (landings.kind === 'read' && landings.value.landings.length > 0),
    )

export const countUnderWay = (sources: readonly SourceNow[]): number =>
  sources.reduce((sum, { copies }) => sum + copies.filter(isUnderWay).length, 0)

const isBuilt = ({ kind, ...stage }: WorkspaceOwnCopyBody['stage']): boolean =>
  kind !== 'building' && !('as' in stage && stage.as.why === 'not-built')

/** Whether one of them was made for work this session sent out, and could be worked in. */
export const hasSentOut = (sources: readonly SourceNow[], session: string): boolean =>
  sources.some(({ copies }) =>
    copies.some(
      copy => copy.kind === 'own' && copy.session?.dispatchedBy === session && isBuilt(copy.stage),
    ),
  )
