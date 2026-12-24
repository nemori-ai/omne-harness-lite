/** @module-tag slow */
// Slow: stops the hands from the menu of the helper while they type behind the window of the person, and takes it off again.
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Desktop, systemTimers } from '@omne-harness/computer'
import type { ActStep, Allowed } from '@omne-harness/computer-contract'
import { memoryAccount } from '@omne-harness/computer/testing'
import { SUBJECT } from '@omne-harness/computer-testbed/apps'
import { MAY_USE_THE_SCREEN, Stage } from '@omne-harness/computer-testbed/stage'
import { describe, expect, it } from 'vitest'
import { Helper, helperEyes, helperGuard, helperHands, launchBySystem } from '../src/index.ts'

const TRIAL = join(import.meta.dirname, '../../computer-helper/out/trial/OMNE Trial Helper.app')
const APP: Allowed = { app: SUBJECT.name, class: 'ordinary', site: null }
const LONG = 'abcdefghijklmnopqrstuvwxyz'.repeat(20)

describe('the stop in the menu bar', { skip: !MAY_USE_THE_SCREEN }, () => {
  it(
    'ends the typing at the next key, stands in the next helper too, and lets go when it is taken off',
    { timeout: 60_000 },
    async () => {
      const place = realpathSync(mkdtempSync(join(tmpdir(), 'computer-stop-')))
      const box = join(place, 'stopped.json')
      const stage = new Stage()
      const account = memoryAccount()
      const told: string[] = []
      const make = (mark: string) => {
        const helper = new Helper({ launch: launchBySystem(TRIAL, box) })
        const desktop = new Desktop({
          eyes: helperEyes(helper),
          hands: helperHands(helper),
          guard: helperGuard(helper, box),
          account,
          tell: async scope => (told.push(scope), 'heard'),
          close: async () => true,
          timers: systemTimers,
          owner: async () => 'mine',
          given: [],
          tenant: { changes: async () => [], denied: async () => [] },
          now: () => '',
          mark,
        })
        return { helper, desktop }
      }
      const first = make('m')
      let second: ReturnType<typeof make> | undefined
      try {
        await stage.subject({ trial: 'subject', seconds: 50, left: 340, top: 120 })
        const find = async (of: Desktop) => {
          const opened = await of.open('mine', 's', { allowed: APP, window: null })
          if (opened.kind === 'refused')
            return opened.refusal.why === 'away' ? opened.refusal.because : opened.refusal.why
          const { window } = opened.value.window
          const input = {
            allowed: APP,
            window,
            what: 'structure',
            scope: null,
            cursor: null,
          } as const
          const all = await of.read('mine', 's', input)
          const field =
            all.kind === 'given' && /text field .*?ref=(\S+)/.exec(all.value.content)?.[1]
          return { window, field: field || 'no field' }
        }
        const at = await find(first.desktop)
        if (typeof at === 'string') throw new Error(at)
        const fill: ActStep = {
          do: 'fill',
          on: at.field,
          text: LONG,
          where: 'all',
          finish: 'leave',
        }
        const input = { allowed: APP, window: at.window, look: false }
        const acting = first.desktop.act('mine', 's', { ...input, steps: [fill, fill] })
        await new Promise(done => setTimeout(done, 1500))
        const pressed = performance.now()
        await first.helper.ask('press', {}, 2000)
        const acted = await acting
        const took = performance.now() - pressed
        expect(acted).toMatchObject({
          kind: 'given',
          value: { steps: [{ end: 'unknown' }, { end: 'not-done' }] },
        })
        expect(took).toBeLessThan(2000)
        await expect.poll(() => told).toEqual(['s'])
        expect(Object.keys(account.locks)).toHaveLength(1)
        await expect.poll(() => existsSync(box)).toBe(false)
        expect(await find(first.desktop)).toBe('locked')

        await first.helper.close()
        second = make('n')
        await second.desktop.begin()
        expect(await find(second.desktop)).toBe('locked')
        await expect.poll(() => second!.helper.here, { timeout: 10_000 }).toBe(true)
        await second.helper.ask('lift', {}, 2000)
        await expect.poll(() => account.locks, { timeout: 5000 }).toEqual({})
        expect(await find(second.desktop)).toMatchObject({ window: expect.any(String) })
        process.stdout.write(`${JSON.stringify({ took })}\n`)
      } finally {
        first.desktop.end()
        await first.helper.close()
        await second?.helper.close()
        await stage.close()
        rmSync(place, { recursive: true, force: true })
      }
    },
  )
})
