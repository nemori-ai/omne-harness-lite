import type { ClientOf } from '@omne-harness/sdk/core'
import type { Reader } from '@omne-harness/shell-contract'
import type { WorkspaceLandingBody, WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import { createElement } from 'react'
import { CopiesBook } from './model/copies-book.ts'
import { CopyActs } from './model/copy-acts.ts'
import { asideText } from './model/file-saving.ts'
import type { FileReads } from './model/file-reads.ts'
import { FilesViewChoice } from './model/files-view-choice.ts'
import { readBothSides } from './model/landed-files.ts'
import { landingSaid, type LandingMove } from './model/landing-words.ts'
import type { SourceNow } from './model/session-copies.ts'
import type { TextStore } from './model/tree-memory.ts'
import type { ComparesFiles, DoingReader, SessionOpening, SurfacePlace } from './ports.ts'
import { LandingSurface, type LandingReads } from './view/landing-surface.tsx'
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
  surfaces: Reader<SurfacePlace>
  viewer: ComparesFiles
}>

type Opened = Readonly<{ landing: WorkspaceLandingBody; now: SourceNow }>

/** One tab for each landing: pressed again it is the same one, and never that of the file itself. */
function openLanding(place: SurfacePlace | undefined, reads: LandingReads, given: Opened): boolean {
  const { landing, now } = given
  const of = { at: now.at, landing: landing.landing }
  const open = place?.here() ?? null
  return (
    open !== null &&
    open({
      identity: JSON.stringify(['workspace-landing', now.at.workspace, landing.landing]),
      title: landingSaid(landing).name,
      origin: '这一次合进来的改动',
      draw: () => createElement(LandingSurface, { key: of.landing, of, reads }),
      seen: { read: () => null, watch: () => () => undefined },
    }) === 'opened'
  )
}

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

  const landingReads: LandingReads = {
    read: ({ at, landing }) => book.readLanding(at, landing),
    sides: (of, file) => readBothSides(client, { ...of, file }),
    compares: given.viewer,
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
      open(landing, now) {
        if (openLanding(given.surfaces.get(), landingReads, { landing, now })) return
        acts.refuse(landing.landing, '现在没有打开的会话，看不了')
      },
      readAside: ({ at, source }, id) => asideText(reads, { ...at, instance: source }, id),
    },
  }
}
