/** @module-tag slow */
// Slow, and only by `pnpm run own-screen` in computer-testbed: applications of the system come and go on the screen of the
// agents. OMNE_OWN_SCREEN_APPS names others, with commas between them.
import { setTimeout as sleep } from 'node:timers/promises'
import { MAY_ADD_A_SCREEN } from '@omne-harness/computer-testbed/outside'
import { expect, it } from 'vitest'
import { A_MOMENT_MS, longestInFront, trials, UNSEEN } from './own.ts'
import { pidsOf } from './real-apps.ts'

const APPS = (
  process.env['OMNE_OWN_SCREEN_APPS'] ?? 'System Information,Calculator,Chess,Font Book,Grapher'
).split(',')

it(
  'shows nothing of an application to the person, from its start to its end',
  { skip: !MAY_ADD_A_SCREEN, timeout: 280_000 },
  async () => {
    // One that the person has open is theirs.
    const free = APPS.filter(app => pidsOf(app).length === 0)
    const { came, seen } = await trials(free, async ({ desktop, agent, noted, isBack }) => {
      for (const app of free) {
        if (isBack()) return
        await noted(app, async () => {
          const { window, allowed } = await agent(app, app)
          const asked = { allowed, window, scope: null, longSide: 400 }
          const shot = await desktop.shot('mine', app, asked)
          await sleep(1_000)
          await desktop.done('mine', app, null)
          await sleep(1_500)
          return shot.kind
        })
      }
    })
    expect(came).toEqual(Object.fromEntries(free.map(app => [app, 'given'])))
    expect(seen).toMatchObject(UNSEEN)
    expect(longestInFront(seen)).toBeLessThan(A_MOMENT_MS)
  },
)
