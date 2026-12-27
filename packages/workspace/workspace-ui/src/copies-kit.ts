import type { TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { Reader } from '@omne-harness/shell-contract'
import type { WorkspaceCopyBody, WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import { CopiesBook, isClosed } from './model/copies-book.ts'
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

/** A new session for one thing. When what it was opened for could not be done, asked again it is the same session. */
export function sessionsFor(given: Pick<Given, 'scope' | 'opening' | 'side'>, acts: CopyActs) {
  const opened = new Map<string, string>()
  return {
    async open(id: string, place: Place, notDone: string): Promise<string | null> {
      const known = opened.get(id)
      if (known !== undefined) return known
      const [scope, opener] = [given.scope(), given.opening.get()]
      if (scope === undefined || opener === undefined) {
        acts.refuse(id, `${notDone}：现在开不了新会话`)
        return null
      }
      const made = await opener.open({ scope, in: place, side: given.side })
      if (made.kind === 'opened') opened.set(id, made.session)
      else acts.refuse(id, `${notDone}：${made.reason}`)
      return made.kind === 'opened' ? made.session : null
    },
    done: (id: string) => void opened.delete(id),
  }
}
export type CopiesKit = CopiesDoing & Readonly<{ sessions: ReturnType<typeof sessionsFor> }>

export function copiesKit(given: Given): CopiesKit {
  const { client, isServed, opening, titles } = given
  const book = new CopiesBook(client)
  const acts = new CopyActs(client)
  const sessions = sessionsFor(given, acts)

  /** The session it goes on in, if it is there; else a new one that works in it and has it from then on. */
  async function goOn(tenant: TenantId, workspace: string, copy: WorkspaceCopyBody) {
    const id = copy.copy
    const at = { tenant, workspace }
    const operation = (): string => crypto.randomUUID()
    if (copy.kind !== 'own') return
    const { session } = copy
    const scope = given.scope()
    if (!isClosed(copy) && session?.isArchived === false && scope !== undefined) {
      const shown = await opening.get()?.open({
        scope,
        in: { session: session.session },
        side: given.side,
      })
      if (shown?.kind === 'not-opened') acts.refuse(id, `打不开用它的会话：${shown.reason}`)
      return
    }
    if (isClosed(copy)) {
      const body = { ...at, copy: id, operation: operation() }
      const isBack = await acts.send(id, { name: 'bring-back-copy', body })
      await book.readCopiesAgain(at)
      if (!isBack) return
    }
    const to = await sessions.open(id, { workspace, instance: id }, '没有接着做')
    if (to === null) return
    const body = { ...at, copy: id, session: to, operation: operation() }
    if (await acts.send(id, { name: 'continue-copy', body })) sessions.done(id)
    await book.readCopiesAgain(at)
  }

  return { book, acts, isServed, goOn, sessions, opening, titles }
}
