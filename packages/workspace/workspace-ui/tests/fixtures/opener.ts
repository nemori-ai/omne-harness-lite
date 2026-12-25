import type { ElsewhereAsk, PlaceChoice } from '../../src/model/elsewhere-ask.ts'
import type { DraftMarks } from '../../src/model/file-drafts.ts'
import { fileReads } from '../../src/model/file-reads.ts'
import { fileWrites } from '../../src/model/file-writes.ts'
import { FreshMarks } from '../../src/model/fresh-marks.ts'
import { createFileOpener } from '../../src/model/open-file.ts'
import { SaveNames } from '../../src/model/save-names.ts'
import { sharedFileWatch } from '../../src/model/shared-watch.ts'
import type { TextStore } from '../../src/model/tree-memory.ts'
import type { FilePlace } from '../../src/ports.ts'
import type { fakeFiles } from './fake-files.ts'

/** The opener as the module puts it together, over a fake service and a clock that stands still until it is moved. */
export function openerOf(
  { client }: Pick<ReturnType<typeof fakeFiles>, 'client'>,
  given: Readonly<{
    place: () => FilePlace
    choices?: readonly PlaceChoice[]
    drawBeside?: (ask: ElsewhereAsk, shown: () => void) => null
    drafts?: DraftMarks
    store?: () => TextStore
  }>,
) {
  const clock = { now: 1_000 }
  const waiting = new Set<() => void>()
  const reads = fileReads(client)
  const writes = fileWrites(client, new SaveNames(() => (clock.now += 1)))
  const watch = sharedFileWatch(client)
  const fresh = new FreshMarks(client, given.store)
  const open = createFileOpener({
    reads,
    writes,
    watch,
    place: given.place,
    after(_ms, run) {
      waiting.add(run)
      return () => waiting.delete(run)
    },
    choices: async () => given.choices ?? [],
    drawBeside: given.drawBeside ?? (() => null),
    seen: file => void fresh.look(file),
    saved: (file, version) => void fresh.saved(file, version),
    hasDraft: identity => given.drafts?.read().has(identity) ?? false,
  })
  return {
    open,
    reads,
    writes,
    watch,
    fresh,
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
