// @module-tag slow
// Two servers of one login user, each a daemon with workers of its own and with a helper of its own: runs only where somebody
// said that the screen may be used.
import { join } from 'node:path'
import { SUBJECT } from '@omne-harness/computer-testbed/apps'
import { MAY_USE_THE_SCREEN, Stage } from '@omne-harness/computer-testbed/stage'
import { expect, it } from 'vitest'
import {
  place,
  roundOf,
  startLabDaemon,
  stopped,
  type LabDaemon,
} from '../support/lab-placement.ts'
import { releaseDistribution } from '../support/release-tree.ts'

const HELPER = join(
  import.meta.dirname,
  '../../../../packages/computer/computer-helper/out/trial/OMNE Trial Helper.app',
)
const LOOK = '看看测试窗口'
const script = {
  steps: [
    {
      when: { has: [LOOK], lacks: ['call_look'] },
      call: [
        {
          id: 'call_look',
          tool: 'Computer',
          arguments: { command: 'open', params: { app: SUBJECT.name } },
        },
      ],
    },
    { when: { has: [LOOK, 'call_look'] }, say: '看过了。' },
  ],
}
const SEEN = /done Computer open .*window=w\S+/su
const TAKEN = 'another server of this login user already uses the desktop'

it(
  'has one desktop between two servers: the later one is told whose it is, and has it once the other is gone',
  { skip: !MAY_USE_THE_SCREEN, timeout: 480_000 },
  async () => {
    const stage = new Stage()
    await stage.subject({ show: 'controls', seconds: 400 })
    const { rows } = releaseDistribution({ permission: 'bypass-permissions' }) as { rows: unknown }
    const begins = (prefix: string) =>
      startLabDaemon({
        prefix,
        script,
        workers: 2,
        distribution: { rows },
        settings: { computerHelper: HELPER },
      })
    const labs = new Set<LabDaemon>()
    const ends = async (lab: LabDaemon) => {
      labs.delete(lab)
      expect(await lab.stop(), stopped(lab)).toBe(0)
    }
    try {
      const [first, later] = await Promise.all([begins('lab-first'), begins('lab-later')])
      for (const lab of [first, later]) labs.add(lab)
      const [one, two] = [
        await place(first, 'together', 'first'),
        await place(later, 'together', 'later'),
      ]
      expect(await roundOf(one, one.first, LOOK)).toMatch(SEEN)
      const told = await roundOf(two, two.first, LOOK)
      expect(told).toContain(TAKEN)
      expect(told).not.toMatch(SEEN)
      expect(await roundOf(one, one.second, LOOK), 'the one that has it goes on').toMatch(SEEN)
      await ends(first)
      expect(await roundOf(two, two.second, LOOK), 'and the other has it then').toMatch(SEEN)
    } finally {
      for (const lab of labs) await ends(lab)
      await stage.close()
    }
  },
)
