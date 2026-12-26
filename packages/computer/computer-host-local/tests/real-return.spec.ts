/** @module-tag slow */
// Slow: a person works in the picture of a window they took over for longer than it stays with them untouched, and then forgets it.
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { MAY_USE_THE_SCREEN, Stage } from '@omne-harness/computer-testbed/stage'
import { describe, expect, it } from 'vitest'
import { APP, realDesktop } from './real-desktop.ts'

const LIMIT_MS = 60_000
const GAP_MS = 5_000

describe('a window the person forgets to give back', { skip: !MAY_USE_THE_SCREEN }, () => {
  it(
    'stays theirs while they are at work in it, and goes back once they were not for the time set',
    { timeout: 260_000 },
    async () => {
      const stage = new Stage()
      const { helper, desktop } = realDesktop(join(stage.directory, 'stopped.json'))
      const holder = async () => {
        const listed = await desktop.person.windows('mine')
        return listed.kind === 'given' ? listed.value.windows[0]?.hold.holder : undefined
      }
      try {
        await stage.subject({ trial: 'subject', seconds: 250, left: 340, top: 120 })
        await desktop.open('mine', 's', { allowed: APP, window: null })
        const listed = await desktop.person.windows('mine')
        const key = listed.kind === 'given' ? listed.value.windows[0]!.window : ''
        await desktop.person.take('mine', key, LIMIT_MS)
        // Longer than it may lie untouched, and never long enough between two keys.
        let last = Date.now()
        for (let number = 1; number <= (2 * LIMIT_MS) / GAP_MS; number += 1) {
          const did = await desktop.person.use('mine', key, {
            by: 't',
            number,
            inputs: [{ act: 'text', text: 'a' }],
          })
          expect(did).toMatchObject({ kind: 'given' })
          last = Date.now()
          await sleep(GAP_MS)
        }
        expect(await holder()).toBe('person')
        while ((await holder()) === 'person' && Date.now() - last < 2 * LIMIT_MS) await sleep(500)
        const after = Date.now() - last
        process.stdout.write(`given back ${String(after)} ms after the last key\n`)
        expect(await holder()).toBe('agent')
        expect(after).toBeGreaterThan(LIMIT_MS - 1_000)
        expect(after).toBeLessThan(LIMIT_MS + 25_000)
      } finally {
        await helper.close()
        await stage.close()
      }
    },
  )
})
