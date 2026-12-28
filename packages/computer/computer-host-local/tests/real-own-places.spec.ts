/** @module-tag slow */
// Slow, and only by `pnpm run own-screen` in computer-testbed: the windows of a person stay where they are while the screen
// of the agents comes and goes, those that reach over an edge of their display among them.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { EDGES, MAY_ADD_A_SCREEN } from '@omne-harness/computer-testbed/outside'
import { expect, it } from 'vitest'
import { trials } from './own.ts'

/** Every application has to be done with the new display before it lets a window be moved. */
const AT_ONCE_MS = 500
/** One that nobody is on any more goes after twenty seconds. */
const GOES_AFTER_MS = 23_000

it(
  'leaves every window of the person where it is as the screen comes and goes',
  { skip: !MAY_ADD_A_SCREEN, timeout: 120_000 },
  async () => {
    const edges = spawn(EDGES, { stdio: ['ignore', 'pipe', 'inherit'] })
    await once(edges.stdout, 'data')
    try {
      const { seen } = await trials(['Calculator'], async ({ agent, desktop, noted }) => {
        await noted('first', () => agent('sum', 'Calculator'))
        await sleep(1_500)
        await desktop.done('mine', 'sum', null)
        await sleep(GOES_AFTER_MS)
        await noted('again', () => agent('sum', 'Calculator'))
      })
      expect(seen.windowsMoved).toBe(0)
      expect(seen.awayMs).toBeLessThan(AT_ONCE_MS)
    } finally {
      edges.kill()
    }
  },
)
