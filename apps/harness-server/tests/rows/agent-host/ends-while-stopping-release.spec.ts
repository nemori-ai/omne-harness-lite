// @module-tag slow
// 起整棵发行树，停机时把一轮扣在收场之前：停机的先后要等它收完才放走它还要问的那些行。
import { describe, expect, it } from 'vitest'
import { agentLoopJournalKey } from '@omne-harness/agent-cordis-contract/cordis'
import type { LoopRecordRead } from '@omne-harness/agent-contract'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { officialPluginRows } from '../../../src/official-rows.ts'
import { SYSTEM_EXTENSIONS_POINT } from '../../../src/rows/system-extensions/index.ts'
import { onReleaseTreeRuns, pollUntil, type ReleaseTree } from '../../support/release-tree.ts'

const LONGEST_HELD_MS = 1000
const UNKNOWN_USER = '{"error":{"message":"User not found."}}'
/** A session of the stand is made with this one, so it stays. */
const KEPT = 'general-purpose'
const PLUGINS = officialPluginRows.map(({ id }) => id).filter(id => id !== KEPT)

type Held = { stopping: boolean; before: number; after: number; reads: number }

const contributors = (tree: ReleaseTree): number =>
  tree.scope.root.get(dynamisKey)?.contributors(SYSTEM_EXTENSIONS_POINT).length ?? 0

const justFailed = ({ entries }: LoopRecordRead): boolean => {
  const last = entries.at(-1)
  return last?.kind === 'fed' && last.answer.kind === 'failed'
}

/** Holds the run where its failure stands in the record and its end does not: until the stop has begun and who would
 *  have left at its beginning has left, or has had a second to. */
function holdBeforeTheEnd(tree: ReleaseTree, held: Held): void {
  const journal = tree.scope.root.get(agentLoopJournalKey)
  if (journal === undefined) throw new Error('no loop journal in the tree')
  const load = journal.loadLoop.bind(journal)
  Object.assign(journal, {
    async loadLoop(input: Parameters<typeof load>[0]) {
      const read = await load(input)
      if (!('ok' in read) || !justFailed(read.ok)) return read
      held.reads += 1
      // The first such read finds the failure, the second begins the end.
      if (held.reads !== 2) return read
      held.before = contributors(tree)
      await pollUntil('the stop to begin', () => held.stopping, Boolean)
      const until = performance.now() + LONGEST_HELD_MS
      while (contributors(tree) === held.before && performance.now() < until)
        await new Promise(done => setTimeout(done, 5))
      held.after = contributors(tree)
      return read
    },
  })
}

describe('a run that is ending when the release stops', () => {
  it.each([
    ['with every official Plugin', []],
    ['with none of them but the agent it runs', PLUGINS],
    ['without those that bring a check', ['goal', 'long-run']],
  ])(
    'ends as it would have, %s, and the stop settles',
    async (_name, withoutRows) => {
      const held: Held = { stopping: false, before: 0, after: 0, reads: 0 }
      let asked = 0
      let askedBefore = 0
      let session = ''
      let said: readonly string[] = []
      const exits = await onReleaseTreeRuns(
        {
          script: () => {
            asked += 1
            return { status: 401, contentType: 'application/json', body: UNKNOWN_USER }
          },
          withoutRows,
        },
        [
          async tree => {
            holdBeforeTheEnd(tree, held)
            said = tree.serverOutput()
            session = await tree.startSession('do it')
            await pollUntil('the run to be held', () => held.before, Boolean)
            askedBefore = asked
            held.stopping = true
          },
          async tree => {
            const read = await tree.work(session)
            expect(read).toMatchObject({
              ok: { run: { kind: 'terminal', terminal: { outcome: 'failed' } } },
            })
          },
        ],
      )
      expect(held.before).toBeGreaterThan(0)
      expect(held.after).toBe(held.before)
      expect(exits).toEqual([0, 0])
      expect(said.filter(line => line.includes('still asks'))).toEqual([])
      expect(asked).toBe(askedBefore)
    },
    240_000,
  )
})
