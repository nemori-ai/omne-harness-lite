import type { Access } from '@omne-harness/legal-identity'
import type { WorkspaceNames } from '@omne-harness/workspace-contract'
import type { MentionPorts } from './ports.ts'

export type Reach<P> = Readonly<{
  files: NonNullable<ReturnType<MentionPorts<P>['files']>>
  names: WorkspaceNames<P>
  asksFirst: boolean
}>

const ABSENT = Object.freeze({ kind: 'absent' as const })
const read = <T>(value: T) => ({ kind: 'read' as const, value })
const NO_NAMES = Object.freeze({
  matches: [],
  isAll: true,
  next: null,
  isWalked: false,
  holding: () => new Set<string>(),
})

/** Workspaces with nothing in them: a session that may not read files sees no more, and is not told why. */
const NOTHING: Reach<unknown> = Object.freeze({
  files: {
    look: async () => ABSENT,
    read: async () => ABSENT,
    list: async () => read({ entries: [], skipped: [], next: null }),
  },
  names: {
    find: async () => read(NO_NAMES),
    known: async () => read(new Set<string>()),
    readable: async () => read(new Set<never>()),
  },
  asksFirst: false,
})

/** What the session reaches by its file tools now. Null: it cannot be told. */
export async function reachOf<P>(
  ports: Pick<MentionPorts<P>, 'files' | 'names' | 'mayRead'>,
  access: Access<P>,
): Promise<Reach<P> | null> {
  const [files, names] = [ports.files(), ports.names()]
  const may =
    files === undefined || names === undefined ? 'unavailable' : await ports.mayRead(access)
  if (may === 'unavailable' || files === undefined || names === undefined) return null
  return may === false ? (NOTHING as Reach<P>) : { files, names, asksFirst: may === 'asks-first' }
}
