import type { ElsewhereAsk, PlaceChoice } from '../../src/model/elsewhere-ask.ts'
import type { DraftMarks } from '../../src/model/file-drafts.ts'
import { fileReads } from '../../src/model/file-reads.ts'
import { fileWrites } from '../../src/model/file-writes.ts'
import { createFileOpener } from '../../src/model/open-file.ts'
import { SaveNames } from '../../src/model/save-names.ts'
import { sharedFileWatch } from '../../src/model/shared-watch.ts'
import type { FilePlace } from '../../src/ports.ts'
import type { fakeFiles } from './fake-files.ts'

/** The opener as the module puts it together, over a fake service and a clock that stands still until it is moved. */
export function openerOf(
  { client }: Pick<ReturnType<typeof fakeFiles>, 'client'>,
  given: Readonly<{
    place: () => FilePlace
    choices?: readonly PlaceChoice[]
    drawAsk?: (ask: ElsewhereAsk) => null
    drafts?: DraftMarks
  }>,
) {
  const clock = { now: 1_000 }
  const waiting = new Set<() => void>()
  const reads = fileReads(client)
  const writes = fileWrites(client, new SaveNames(() => (clock.now += 1)))
  const watch = sharedFileWatch(client)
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
    drawAsk: given.drawAsk ?? (() => null),
    hasDraft: identity => given.drafts?.read().has(identity) ?? false,
  })
  return {
    open,
    reads,
    writes,
    watch,
    clock,
    /** The wait for a name of whoever made a change is over. */
    pass: () => {
      for (const run of [...waiting]) {
        waiting.delete(run)
        run()
      }
    },
  }
}
