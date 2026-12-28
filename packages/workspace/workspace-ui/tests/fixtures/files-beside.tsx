import type { FileSource } from '@omne-harness/file-view-contract'
import { act, render } from '@testing-library/react'
import type { ElsewhereAsk } from '../../src/model/elsewhere-ask.ts'
import { NO_DRAFTS, type DraftMarks } from '../../src/model/file-drafts.ts'
import { rootsOf } from '../../src/model/file-tree.ts'
import { treeMemory, type TextStore } from '../../src/model/tree-memory.ts'
import type { DirectoryOpener } from '../../src/model/open-directory.ts'
import type { AccountPreferences, FileMention, Attached, AttachedReader } from '../../src/ports.ts'
import { FilesTab } from '../../src/view/files-tab.tsx'
import { fakeFiles, place, TENANT, tenant } from './fake-files.ts'
import { openerOf } from './opener.ts'

export const idle = (ms = 40) =>
  act(async () => {
    for (let round = 0; round < 4; round += 1) await new Promise(done => setTimeout(done, ms / 4))
  })

type Fake = ReturnType<typeof fakeFiles>

/** The tab of the files beside a session, over a fake service. */
export async function filesBeside(
  files: Parameters<typeof fakeFiles>[0],
  given: Readonly<{
    places?: readonly object[]
    isOld?: boolean
    drafts?: DraftMarks
    store?: () => TextStore
    /** So many names the service lists at once. */
    page?: number
    /** The service of an earlier one. */
    fake?: Fake
    /** What is in the record before anything is read. */
    past?: (fake: Fake) => void
    account?: AccountPreferences
    openDirectory?: DirectoryOpener
  }> = {},
) {
  const { places = [place()], isOld = false, drafts = NO_DRAFTS, store } = given
  const fake = given.fake ?? fakeFiles(files, given.page)
  given.past?.(fake)
  const shown: FileSource[] = []
  const mentions: (() => FileMention | null)[] = []
  const asks: ElsewhereAsk[] = []
  const world = openerOf(fake, {
    isOld,
    drafts,
    drawBeside: ask => (asks.push(ask), null),
    ...(store === undefined ? {} : { store }),
    ...(given.account === undefined ? {} : { account: given.account }),
    ...(given.openDirectory === undefined ? {} : { openDirectory: given.openDirectory }),
    place: () => ({
      here:
        () =>
        ({ source, mention }) => (shown.push(source), mentions.push(mention), 'opened'),
    }),
  })
  const now = { kind: 'attached', through: null, places } as unknown as Attached
  const attached: AttachedReader = {
    read: () => now,
    subscribe: () => () => undefined,
    choose: () => true,
  }
  const kit = { ...world, drafts, memory: treeMemory(), changed: null }
  const view = (session: string) => (
    <>
      <FilesTab
        key={session}
        kit={kit}
        attached={attached}
        scope={TENANT}
        tenant={tenant}
        session={session}
      />
      <button>外面</button>
    </>
  )
  const { rerender } = render(view('ses_a'))
  await idle()
  const [root] = rootsOf(tenant, places as never)
  return {
    fake,
    shown,
    mentions,
    asks,
    pass: world.pass,
    fresh: world.fresh,
    /** Opened by something else than the tree. */
    openHere: async (path: string) => {
      const opened = await world.open(root!, path, false)
      await idle()
      return opened
    },
    /** The person goes to another session, whose files are the same. */
    goTo: async (session: string) => {
      rerender(view(session))
      await idle()
    },
    written: () =>
      fake.asked
        .filter(({ operation }) => operation === 'write-file')
        .map(({ body }) => body['write']),
  }
}
