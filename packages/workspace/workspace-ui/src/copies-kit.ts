import type { TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { Reader } from '@omne-harness/shell-contract'
import type {
  WorkspaceCopyBody,
  WorkspaceOwnCopyBody,
  WorkspaceProtocol,
} from '@omne-harness/workspace-protocol'
import { DONE, notDone, type Told } from './model/commits.ts'
import { CopiesBook, type WorkspaceAt } from './model/copies-book.ts'
import { isClosed } from './model/copy-stages.ts'
import { CopyActs } from './model/copy-acts.ts'
import type { SessionOpening, SessionTitles } from './ports.ts'
import type { CopiesDoing } from './view/copies-section.tsx'

type Given = Readonly<{
  client: ClientOf<WorkspaceProtocol>
  isServed: () => boolean
  scope: () => string | undefined
  opening: Reader<SessionOpening>
  titles: Reader<SessionTitles>
  side: string
}>
type Place = Readonly<{ workspace: string; instance: string }>
type Made = Readonly<{ session: string }> | Readonly<{ why: string }>

/** New sessions, one for each thing that needs one: until that is done it is the same session, asked again too. */
export function sessionsFor(given: Pick<Given, 'scope' | 'opening' | 'side'>) {
  const begun = new Map<string, { readonly operation: string; session: string | null }>()
  return {
    async of(id: string, place: Place): Promise<Made> {
      const one = begun.get(id) ?? { operation: crypto.randomUUID(), session: null }
      begun.set(id, one)
      if (one.session !== null) return { session: one.session }
      const [scope, opener] = [given.scope(), given.opening.get()]
      if (scope === undefined || opener === undefined) return { why: '现在开不了新会话' }
      const made = await opener.make({ scope, ...place, operation: one.operation })
      if (made.kind !== 'made') return { why: made.reason }
      one.session = made.session
      return { session: made.session }
    },
    /** What it was made for is done: only now the person is taken to it. */
    show(id: string): void {
      const session = begun.get(id)?.session ?? null
      begun.delete(id)
      if (session !== null) given.opening.get()?.show(session, given.side)
    },
  }
}
export type CopiesKit = CopiesDoing & Readonly<{ sessions: ReturnType<typeof sessionsFor> }>

const NOT_TOLD = '现在说不出是哪个会话在用它，稍后再试'

export function copiesKit(given: Given): CopiesKit {
  const { client, isServed, opening, titles } = given
  const book = new CopiesBook(client)
  const acts = new CopyActs(client)
  const sessions = sessionsFor(given)

  async function sessionOf(at: WorkspaceAt, { copy, session }: WorkspaceOwnCopyBody) {
    if (session !== null) return session
    await book.readCopiesAgain(at)
    const read = book.copies(at)
    const now = read.kind === 'read' ? read.value.copies.find(each => each.copy === copy) : null
    return now?.kind === 'own' ? now.session : null
  }

  /** A new session works in it and has it from then on; a closed one is had back first. */
  async function handOver(at: WorkspaceAt, copy: WorkspaceOwnCopyBody): Promise<Told> {
    const of = () => ({ ...at, copy: copy.copy, operation: crypto.randomUUID() })
    if (isClosed(copy)) {
      const back = await acts.commit({ name: 'bring-back-copy', body: of() })
      if (!back.changed) return back
    }
    const made = await sessions.of(copy.copy, { workspace: at.workspace, instance: copy.copy })
    return 'why' in made
      ? notDone('continue-copy', made.why)
      : acts.commit({ name: 'continue-copy', body: { ...of(), session: made.session } })
  }

  /** The session it goes on in, if it is there; else a new one. The person is taken there once it is so. */
  async function goOn(tenant: TenantId, workspace: string, copy: WorkspaceCopyBody) {
    if (copy.kind !== 'own') return
    const at = { tenant, workspace }
    let there: string | null = null
    await acts.do(copy.copy, {
      name: 'continue-copy',
      async run() {
        const session = await sessionOf(at, copy)
        if (session === null) return notDone('continue-copy', NOT_TOLD, 'caution')
        if (isClosed(copy) || session.isArchived) return handOver(at, copy)
        there = session.session
        return DONE
      },
      over(isDone) {
        if (there !== null) opening.get()?.show(there, given.side)
        else if (isDone) sessions.show(copy.copy)
        return book.readCopiesAgain(at)
      },
    })
  }

  return { book, acts, isServed, goOn, sessions, opening, titles }
}
