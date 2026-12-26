// @module-tag slow
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { bodyOf } from '../../r9/support.ts'
import { answeringDecisions } from '../../support/decisions-script.ts'
import {
  onReleaseTreeRuns,
  pollUntil,
  toolCallsByRequest,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { everyMinute, fastTime, PUBLICATION } from './agent-work.ts'

type Row = Readonly<{ kind: string; job: Record<string, unknown> | null }>
const read = async (tree: ReleaseTree, ...args: readonly string[]) => {
  const run = await tree.cli(['schedule', ...args])
  return run.result?.['outcome'] === 'succeeded'
    ? (bodyOf(run) as Record<string, unknown>)
    : undefined
}
const historyOf = async (tree: ReleaseTree, schedule: string) =>
  ((await read(tree, 'jobs', '--schedule', schedule))?.['items'] ?? []) as readonly Row[]

describe('agent work of a release that has nobody to set its aim', () => {
  it(
    'is scheduled and changed all the same; when due the schedule is blocked and says why, and no Job is taken; once somebody sets aims again the next one runs to its end (C4)',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const script = answeringDecisions(
        toolCallsByRequest(() => []),
        () => ({ criterion: 'holds' }),
      )
      let schedule = ''
      const exits = await onReleaseTreeRuns(
        {
          script,
          permission: 'bypass-permissions',
          collaboration: 'auto-drive',
          time: fastTime(),
          addedRows: [PUBLICATION],
          rowConfig: { schedule: { dispatch: { intervalMs: 5_000, gapMs: 600_000 } } },
          withoutRows: run => (run === 0 ? ['goal'] : []),
        },
        [
          async tree => {
            const file = join(dirname(tree.home), 'every-minute.json')
            writeFileSync(file, JSON.stringify(everyMinute()))
            const create = ['schedule', 'create', '--definition-file', file, '--create-id', 'a-0']
            const made = await tree.cli(create)
            expect(made.result).toMatchObject({ outcome: 'succeeded' })
            schedule = String(bodyOf(made)['schedule'])
            const shown = await pollUntil(
              'the schedule to be blocked',
              () => read(tree, 'show', '--schedule', schedule),
              found => found?.['standing'] === 'blocked',
            )
            expect(shown?.['reasons']).toEqual(['carrier-missing:aims'])
            expect((await historyOf(tree, schedule)).filter(row => row.job !== null)).toEqual([])

            const other = await tree.cli([...create.slice(0, -1), 'a-1'])
            const { schedule: changed, revision } = bodyOf(other) as Record<string, unknown>
            const label = '改过名字的安排'
            writeFileSync(file, JSON.stringify({ ...everyMinute(), label }))
            const at = ['--schedule', String(changed), '--revision', String(revision)]
            const change = ['--definition-file', file, '--reason', 'a better name']
            const replaced = await tree.cli(['schedule', 'replace', ...at, ...change])
            expect(replaced.result, replaced.stdout).toMatchObject({ outcome: 'succeeded' })
            const now = String(bodyOf(replaced)['schedule'])
            expect(await read(tree, 'show', '--schedule', now)).toMatchObject({ label })
          },
          async tree => {
            const rows = await pollUntil(
              'a Job to conclude',
              () => historyOf(tree, schedule),
              found => found.some(row => row.job?.['state'] === 'concluded'),
            )
            expect(rows.find(row => row.job !== null)?.job).toMatchObject({ outcome: 'succeeded' })
            expect(rows).toContainEqual(
              expect.objectContaining({ kind: 'lapse', cause: 'recovered' }),
            )
          },
        ],
      )
      expect(exits).toEqual([0, 0])
    },
  )
})
