/** @module-tag slow */
// Slow, and only by `pnpm run own-screen` in computer-testbed: what is on the screen of the agents goes back to the person
// when they open it themselves, and is taken out of their way when the helper is killed and its screen goes with it.
import { execFileSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { MAY_ADD_A_SCREEN } from '@omne-harness/computer-testbed/outside'
import { describe, expect, it } from 'vitest'
import { trials } from './own.ts'
import { helpers } from './real-desktop.ts'

describe(
  'an application on the screen of the agents',
  { skip: !MAY_ADD_A_SCREEN, timeout: 60_000 },
  () => {
    it('goes to the person who opens it', async () => {
      const { came, seen } = await trials(['Calculator'], async ({ agent, noted }) => {
        const own = await agent('sum', 'Calculator')
        await sleep(1_000)
        execFileSync('open', ['-a', 'Calculator'])
        await sleep(3_000)
        await noted('after', () => own.press('1'))
      })
      expect(seen.shown.map(({ name }) => name)).toEqual(['Calculator'])
      expect(seen.shown[0]!.ms).toBeGreaterThan(2_000)
      expect(seen).toMatchObject({ windowsMoved: 0, displaysMoved: false })
      // Where the person is, nothing is pressed.
      expect(came['after']).toMatchObject({ steps: [{ end: 'refused', why: 'person-using' }] })
    })

    it('is out of the way again soon after the helper was killed', async () => {
      const { came, seen } = await trials(['Chess'], async ({ agent, noted }) => {
        await agent('game', 'Chess')
        await sleep(1_000)
        const [killed] = helpers()
        process.kill(killed!, 'SIGKILL')
        await sleep(6_000)
        await noted('next', async () => helpers().some(pid => pid !== killed))
      })
      expect(came).toEqual({ next: true })
      expect(seen).toMatchObject({ windowsMoved: 0, displaysMoved: false })
      expect(seen.shown.reduce((most, { ms }) => Math.max(most, ms), 0)).toBeLessThan(2_500)
    })
  },
)
