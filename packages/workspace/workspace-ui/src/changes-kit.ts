import type { ClientOf } from '@omne-harness/sdk/core'
import type { Reader } from '@omne-harness/shell-contract'
import type { WorkspaceLandingBody, WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import { createElement } from 'react'
import type { CopiesKit } from './copies-kit.ts'
import { notDone } from './model/commits.ts'
import type { WorkspaceAt } from './model/copies-book.ts'
import { asideText } from './model/file-saving.ts'
import type { FileReads } from './model/file-reads.ts'
import { FilesViewChoice } from './model/files-view-choice.ts'
import { readBothSides } from './model/landed-files.ts'
import { landingSaid, type LandingMove } from './model/landing-words.ts'
import type { TextStore } from './model/tree-memory.ts'
import type { SourceNow } from './model/session-copies.ts'
import type { ComparesFiles, DoingReader, SurfacePlace } from './ports.ts'
import { LandingSurface, type LandingReads, type LandingSeen } from './view/landing-surface.tsx'
import type { ChangesKit } from './view/changes-view.tsx'

type Given = Readonly<{
  client: ClientOf<WorkspaceProtocol>
  reads: FileReads
  copies: CopiesKit
  store: (() => TextStore) | undefined
  doing: Reader<DoingReader>
  surfaces: Reader<SurfacePlace>
  viewer: ComparesFiles
}>

/** One tab for each landing: pressed again it is the same one, and never that of the file itself. */
function openLanding(
  place: SurfacePlace | undefined,
  reads: LandingReads,
  { at, landing }: Readonly<{ at: WorkspaceAt; landing: WorkspaceLandingBody }>,
): boolean {
  const of = { at, landing: landing.landing }
  const open = place?.here() ?? null
  return (
    open !== null &&
    open({
      identity: JSON.stringify(['workspace-landing', at.workspace, landing.landing]),
      title: landingSaid(landing).name,
      origin: '这一次合进来的改动',
      draw: () => createElement(LandingSurface, { key: of.landing, of, reads }),
      seen: { read: () => null, watch: () => () => undefined },
    }) === 'opened'
  )
}

/** What the changes of a session are read from and acted on with, one for all sessions of the module. */
export function changesKit(given: Given): ChangesKit &
  Readonly<{
    /** Opens what one landing brought, known by its record alone. */
    openNamed: (of: LandingSeen) => Promise<'opened' | 'cannot'>
  }> {
  const { client, reads, store, doing } = given
  const { book, acts, isServed, sessions } = given.copies

  async function move(name: LandingMove, { landing }: WorkspaceLandingBody, now: SourceNow) {
    const { at, source } = now
    const body = { ...at, landing, operation: crypto.randomUUID() }
    const over = (): Promise<void> => book.readAgain(at, source)
    if (name !== 'sort-out-landing') return acts.send(landing, { name, body }, over)
    return acts.do(landing, {
      name,
      async run() {
        const place = { workspace: at.workspace, instance: source }
        const made = await sessions.of(landing, place)
        return 'why' in made
          ? notDone(name, made.why)
          : acts.commit({ name, body: { ...body, session: made.session } })
      },
      over(isDone) {
        if (isDone) sessions.show(landing)
        return over()
      },
    })
  }

  const landingReads: LandingReads = {
    read: ({ at, landing }) => book.readLanding(at, landing),
    sides: (of, file) => readBothSides(client, { ...of, file }),
    compares: given.viewer,
  }
  return {
    async openNamed(of) {
      const read = await landingReads.read(of)
      if (read.kind !== 'read') return 'cannot'
      const { landing } = read.value
      const isOpen = openLanding(given.surfaces.get(), landingReads, { at: of.at, landing })
      return isOpen ? 'opened' : 'cannot'
    },
    copies: book,
    isServed,
    views: new FilesViewChoice(store),
    doing: () => doing.get(),
    landings: {
      book,
      acts,
      move: (name, landing, now) => void move(name, landing, now),
      open(landing, now) {
        if (openLanding(given.surfaces.get(), landingReads, { at: now.at, landing })) return
        acts.refuse(landing.landing, '现在没有打开的会话，看不了')
      },
      readAside: ({ at, source }, id) => asideText(reads, { ...at, instance: source }, id),
    },
  }
}
