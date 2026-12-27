import type { ElsewhereAsk, PlaceChoice } from '../../src/model/elsewhere-ask.ts'
import type { DraftMarks } from '../../src/model/file-drafts.ts'
import { fileReads } from '../../src/model/file-reads.ts'
import { fileWrites } from '../../src/model/file-writes.ts'
import { followedFiles } from '../../src/model/followed-files.ts'
import { NO_DRAFTS } from '../../src/model/file-drafts.ts'
import {
  createFileOpener,
  type FileOpener,
  type OpenNow,
  type SessionAt,
} from '../../src/model/open-file.ts'
import { SaveNames } from '../../src/model/save-names.ts'
import type { TextStore } from '../../src/model/tree-memory.ts'
import { ShownInTree } from '../../src/model/shown-in-tree.ts'
import { TreeDoubts } from '../../src/model/tree-doubts.ts'
import { treeWrites } from '../../src/model/tree-writes.ts'
import { DirectoryConventions } from '../../src/model/directory-conventions.ts'
import { createDirectoryOpener, type DirectoryOpener } from '../../src/model/open-directory.ts'
import { TurnedDown } from '../../src/model/turned-down.ts'
import type { AccountPreferences, FilePlace } from '../../src/ports.ts'
import { TENANT, tenant, type fakeFiles } from './fake-files.ts'

const BESIDE: SessionAt = { scope: TENANT, session: 'ses_a' }
type Opened = Parameters<FileOpener>
type OpenArguments = [Opened[0], Opened[1], Opened[2], SessionAt?, Opened[4]?]

/** The opener as the module puts it together, over a fake service and a clock that stands still until it is moved. */
export function openerOf(
  { client }: Pick<ReturnType<typeof fakeFiles>, 'client'>,
  given: Readonly<{
    place: () => FilePlace
    choices?: readonly PlaceChoice[]
    drawBeside?: (ask: ElsewhereAsk, shown: () => void, now: () => OpenNow) => null
    drafts?: DraftMarks
    hearing?: Parameters<typeof createFileOpener>[0]['hearing']
    store?: () => TextStore
    /** An older service, that changes nothing in the tree. */
    isOld?: boolean
    account?: AccountPreferences
    openDirectory?: DirectoryOpener
  }>,
) {
  const clock = { now: 1_000 }
  const waiting = new Set<() => void>()
  const reads = fileReads(client)
  const names = new SaveNames(() => (clock.now += 1))
  const writes = fileWrites(client, names)
  const changes = treeWrites(client, names, () => given.isOld !== true)
  const { drafts = NO_DRAFTS, store } = given
  const followed = followedFiles({ client, reads, drafts, store, tenant: () => tenant })
  const { fresh } = followed
  const after = (_ms: number, run: () => void) => {
    waiting.add(run)
    return () => waiting.delete(run)
  }
  const turnedDown = new TurnedDown(after)
  turnedDown.follow(given.account ?? null)
  const conventions = new DirectoryConventions({
    client,
    names,
    turnedDown,
    isServed: () => given.isOld !== true,
    after,
  })
  const opener = createFileOpener({
    reads,
    writes,
    ...followed,
    place: given.place,
    after,
    choices: async () => given.choices ?? [],
    drawBeside: given.drawBeside ?? (() => null),
    seen: file => void fresh.look(file),
    saved: (file, version) => void fresh.saved(file, version),
    hasDraft: identity => given.drafts?.read().has(identity) ?? false,
    ...(given.hearing === undefined ? {} : { hearing: given.hearing }),
  })
  const open = (...[root, path, several, from = BESIDE, apart]: OpenArguments) =>
    opener(root, path, several, from, apart)
  return {
    open,
    conventions,
    turnedDown,
    openDirectory:
      given.openDirectory ?? createDirectoryOpener({ place: () => undefined, draw: () => null }),
    reads,
    writes,
    changes,
    doubts: new TreeDoubts(changes),
    shown: new ShownInTree(),
    ...followed,
    clock,
    /** The wait for a name of whoever made a change is over. */
    pass: () => {
      for (const run of waiting) {
        waiting.delete(run)
        run()
      }
    },
  }
}
