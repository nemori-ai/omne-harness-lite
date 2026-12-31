import { describe, expect, it } from 'vitest'
import type { LoopJournalCommit, LoopRecordEntry } from '@omne-harness/agent-contract'
import { DONE, driveOver, type DriveWorld, type Entries } from './drive-support.ts'
import { observed } from './extension-support.ts'
import { operation } from './journal-support.ts'

const CANCEL = {
  operation: operation('cancel-1'),
  command: { kind: 'cancel' },
  stages: {
    'intent-established': { state: 'reached' },
    'qualification-revoked': { state: 'reached' },
  },
}
const writes = (kind: LoopRecordEntry['kind']) => (commit: LoopJournalCommit<unknown>) =>
  commit.append.some(entry => entry.kind === kind)

/** Answers `changed` to the first `times` commits that write such an entry. The clock of this world ends the drive at its first wait. */
function refused(
  how: 'moved' | 'still',
  kind: LoopRecordEntry['kind'],
  times = 1,
): Pick<DriveWorld, 'refuses'> {
  let left = times
  return { refuses: commit => (writes(kind)(commit) && left-- > 0 ? how : null) }
}

async function driven(world: DriveWorld) {
  const { run, seen } = driveOver({ member: () => observed as never, ...world })
  expect(await run()).toBeNull()
  return seen()
}
const count = (all: readonly string[], of: string) => all.filter(each => each === of).length

describe('a commit answered that the record has changed (Agent SPEC「提交、认回与未知」)', () => {
  const cancelled: Readonly<{ before: Entries; controls: readonly unknown[] }> = {
    before: DONE,
    controls: [CANCEL],
  }

  it('writes the end of a cancelled run again over the record as it now is, without waiting for anything', async () => {
    const { ends } = await driven({ ...cancelled, ...refused('moved', 'finished') })
    expect(ends).toEqual([{ kind: 'cancelled' }])
  })

  it('writes any other commit again in the same way', async () => {
    const { ends } = await driven({ before: DONE, ...refused('moved', 'issued') })
    expect(ends).toEqual([{ kind: 'complete' }])
  })

  it('reads again as well where what already happened was refused every time it was written', async () => {
    const { ends } = await driven({ before: DONE, ...refused('moved', 'agent-member', 3) })
    expect(ends).toEqual([{ kind: 'complete' }])
  })

  it('submits nothing more while the record stands as it was', async () => {
    const end = await driven({ ...cancelled, ...refused('still', 'finished', 9) })
    expect(end.ends).toEqual([])
    expect(end.submitted).toHaveLength(1)
    const asked = await driven({ before: DONE, ...refused('still', 'issued', 9) })
    expect(count(asked.submitted, 'loop-3-ask-end')).toBe(1)
  })
})
