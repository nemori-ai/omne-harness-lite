import {
  crewOf,
  fakeCopies,
  type FakeCopiesOptions,
} from '@omne-harness/workspace-protocol/testing'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import { act, render } from '@testing-library/react'
import { useEffect, useState } from 'react'
import { copiesKit } from '../../src/copies-kit.ts'
import { changesKit } from '../../src/changes-kit.ts'
import { NO_DRAFTS } from '../../src/model/file-drafts.ts'
import { treeMemory, type TextStore } from '../../src/model/tree-memory.ts'
import type {
  Attached,
  AttachedReader,
  CompareFiles,
  Doing,
  Pointing,
  SessionOpening,
  ShownSurface,
} from '../../src/ports.ts'
import { FilesTab } from '../../src/view/files-tab.tsx'
import { PointingContext } from '../../src/view/point-at.tsx'
import { fakeFiles, place, TENANT, tenant } from './fake-files.ts'
import { openerOf } from './opener.ts'

export const idle = (ms = 20) =>
  act(async () => {
    for (let round = 0; round < 4; round += 1) await new Promise(done => setTimeout(done, ms / 4))
  })

const always = <T,>(value: T) => ({ get: () => value, subscribe: () => () => undefined })
export const SHOP = { workspace: 'wsp_1', source: 'wsi_1' } as const

/** Copies of one workspace on a clock that goes on with every look at it, so that what comes later is later. */
export function crewWorld(options: FakeCopiesOptions = {}) {
  let clock = 1_800_000_000_000
  const fake = fakeCopies({ ...SHOP, now: () => (clock += 1_000), ...options })
  return { fake, crew: crewOf(fake), later: () => (clock += 1_000) }
}

type World = ReturnType<typeof crewWorld>

/** The tab of the files beside a session that sent out three lines of work. */
export async function crewBeside(
  given: Readonly<{
    world?: World
    places?: readonly object[]
    isOld?: boolean
    store?: () => TextStore
    session?: string
    /** No session is open where a surface could stand. */
    isLeft?: boolean | 'late'
    /** The instances of the workspace, as it describes them. */
    describes?: readonly object[]
    pointing?: Pointing
    makes?: Awaited<ReturnType<SessionOpening['make']>>
  }> = {},
) {
  const { world = crewWorld(), places, isOld = false, store, session = 'ses_1' } = given
  const { fake, crew, later } = world
  const files = fakeFiles({ 'src/cart.ts': 'a', 'README.md': 'b' })
  const client = {
    ...files.client,
    ...fake.calls,
    describe: async () => ({
      outcome: 'succeeded',
      body: { instances: given.describes ?? [{ instance: SHOP.source, address: '/work/shop' }] },
    }),
    observe: { ...files.client.observe, ...fake.observe },
  } as unknown as ClientOf<WorkspaceProtocol>
  const doing = new Map<string, Doing>()
  const followed = new Map<string, Set<() => void>>()
  const reader = {
    read: (_tenant: string, of: string): Doing => doing.get(of) ?? NOTHING,
    subscribe(_tenant: string, of: string, listener: () => void) {
      const listeners = followed.get(of) ?? new Set()
      followed.set(of, listeners.add(listener))
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) followed.delete(of)
      }
    },
  }
  const made: unknown[] = []
  const opened: unknown[] = []
  const shown: ShownSurface[] = []
  const opening: SessionOpening = {
    async make(asked) {
      made.push(asked)
      return given.makes ?? { kind: 'made', session: 'ses_new' }
    },
    show: (...asked) => void opened.push(asked),
  }
  const opener = openerOf(files, { place: () => ({ here: () => null }) })
  const copies = copiesKit({
    client,
    isServed: () => !isOld,
    scope: () => TENANT,
    opening: always(opening),
    titles: always(undefined),
    side: 'workspace.files',
  })
  const changed = changesKit({
    copies,
    client,
    reads: opener.reads,
    store,
    doing: always(reader),
    surfaces: always({
      here: () =>
        given.isLeft === true
          ? null
          : surface => (shown.push(surface), given.isLeft === 'late' ? 'left' : 'opened'),
    }),
    viewer: always({ compare: comparedInWords }),
  })
  const now = {
    kind: 'attached',
    through: null,
    places: places ?? [place({ workspace: SHOP.workspace, instance: SHOP.source })],
  } as unknown as Attached
  const attached: AttachedReader = {
    read: () => now,
    subscribe: () => () => undefined,
    choose: () => true,
  }
  const kit = { ...opener, drafts: NO_DRAFTS, memory: treeMemory(), changed }
  const view = render(
    <PointingContext.Provider value={given.pointing ?? null}>
      <FilesTab kit={kit} attached={attached} scope={TENANT} tenant={tenant} session={session} />
    </PointingContext.Provider>,
  )
  await idle()
  return {
    fake,
    crew,
    ports: { attached: always(attached), doing: always(reader), copies },
    changed,
    made,
    opened,
    shown,
    view,
    followed: () => [...followed.keys()].toSorted(),
    through: async (step: Parameters<typeof crew.through>[0]) => {
      crew.through(step)
      await idle()
    },
    says: async (line: string, words: string, result: string | null = null) => {
      const copy = fake.copies().find(each => each.copy === line)
      if (copy?.kind !== 'own' || copy.session === null) throw new TypeError('no session')
      const of = copy.session.session
      doing.set(of, { kind: 'doing', words, result, atMs: later() })
      act(() => followed.get(of)?.forEach(listener => listener()))
      await idle()
    },
  }
}

const NOTHING: Doing = { kind: 'nothing' }

/** Each side as it reads, for what draws two versions is of another package. */
const InWords: React.FC<Parameters<CompareFiles>[0]> = ({ name, before, after }) => {
  const [words, say] = useState('')
  useEffect(() => {
    const textOf = async (side: typeof before) => {
      const read = side === null ? null : await side.read()
      return read === null
        ? '没有'
        : read.kind === 'read'
          ? new TextDecoder().decode(read.bytes)
          : read.kind
    }
    void Promise.all([textOf(before), textOf(after)]).then(both => say(both.join(' ⇒ ')))
  }, [before, after])
  return <pre data-file={name}>{words}</pre>
}
const comparedInWords: CompareFiles = two => <InWords {...two} />
