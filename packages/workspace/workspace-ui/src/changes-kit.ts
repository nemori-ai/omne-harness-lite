import type { ClientOf } from '@omne-harness/sdk/core'
import type { Reader } from '@omne-harness/shell-contract'
import type { WorkspaceLandingBody, WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import { CopiesBook } from './model/copies-book.ts'
import { CopyActs } from './model/copy-acts.ts'
import { asideText } from './model/file-saving.ts'
import type { FileReads } from './model/file-reads.ts'
import { FilesViewChoice } from './model/files-view-choice.ts'
import type { LandingMove } from './model/landing-words.ts'
import type { SourceNow } from './model/session-copies.ts'
import type { TextStore } from './model/tree-memory.ts'
import type { DoingReader, SessionOpening } from './ports.ts'
import type { ChangesKit } from './view/changes-view.tsx'

type Given = Readonly<{
  client: ClientOf<WorkspaceProtocol>
  reads: FileReads
  isServed: () => boolean
  store: (() => TextStore) | undefined
  scope: () => string | undefined
  doing: Reader<DoingReader>
  opening: Reader<SessionOpening>
  side: string
}>

/** What the changes of a session are read from and acted on with, one for all sessions of the module. */
export function changesKit(given: Given): ChangesKit {
  const { client, reads, isServed, store, doing, opening } = given
  const book = new CopiesBook(client)
  const acts = new CopyActs(client)

  async function move(name: LandingMove, { landing }: WorkspaceLandingBody, now: SourceNow) {
    const { at, source } = now
    const body = { ...at, landing, operation: crypto.randomUUID() }
    if (name !== 'sort-out-landing') {
      await acts.send(landing, { name, body })
      return book.readAgain(at, source)
    }
    const scope = given.scope()
    const opener = opening.get()
    if (scope === undefined || opener === undefined)
      return acts.refuse(landing, '没有交给会话处理：现在开不了新会话')
    const opened = await opener.open({
      scope,
      in: { workspace: at.workspace, instance: source },
      side: given.side,
    })
    if (opened.kind !== 'opened') return acts.refuse(landing, `没有交给会话处理：${opened.reason}`)
    await acts.send(landing, { name, body: { ...body, session: opened.session } })
    return book.readAgain(at, source)
  }

  return {
    copies: book,
    isServed,
    views: new FilesViewChoice(store),
    doing: () => doing.get(),
    landings: {
      book,
      acts,
      move: (name, landing, now) => void move(name, landing, now),
      readAside: ({ at, source }, id) => asideText(reads, { ...at, instance: source }, id),
    },
  }
}
