/** @module-tag slow */
// Slow: writes, presses and saves in a window behind the one the person types in, and asks that window what it got.
import { join } from 'node:path'
import { Desktop, systemTimers } from '@omne-harness/computer'
import type { ActStep, Allowed } from '@omne-harness/computer-contract'
import { memoryAccount, scriptedGuard } from '@omne-harness/computer/testing'
import { countKeys, judgeSeat } from '@omne-harness/computer-testbed'
import { SUBJECT } from '@omne-harness/computer-testbed/apps'
import { MAY_USE_THE_SCREEN, Stage } from '@omne-harness/computer-testbed/stage'
import { describe, expect, it } from 'vitest'
import { Helper, helperEyes, helperHands, launchBySystem } from '../src/index.ts'

const TRIAL = join(import.meta.dirname, '../../computer-helper/dist/trial/OMNE Trial Helper.app')
const APP: Allowed = { app: SUBJECT.name, class: 'ordinary', site: null }
type Holds = Readonly<Record<string, unknown>>

describe('acting in a window behind that of the person', { skip: !MAY_USE_THE_SCREEN }, () => {
  it(
    'writes, presses and knows it, while no key of the person is lost',
    { timeout: 60_000 },
    async () => {
      const stage = new Stage()
      const helper = new Helper({ launch: launchBySystem(TRIAL) })
      const desktop = new Desktop({
        eyes: helperEyes(helper),
        hands: helperHands(helper),
        guard: scriptedGuard(),
        account: memoryAccount(),
        tell: async () => true,
        timers: systemTimers,
        owner: async () => 'mine',
        given: [],
        tenant: { changes: async () => [], denied: async () => [] },
        now: () => '',
        mark: 'm',
      })
      try {
        const subject = await stage.subject({ trial: 'subject', seconds: 50, left: 340, top: 120 })
        const { pid, window } = await stage.person({
          trial: 'person',
          seconds: 50,
          left: 840,
          top: 120,
        })
        const witness = stage.hand('witness', { seconds: 40 })
        const from = (await witness.first('keyboard-answers')).t
        const typing = stage.hand('person', { person: pid, keys: 150 })
        await typing.first('typed')
        const opened = await desktop.open('mine', 's', { allowed: APP, window: null })
        if (opened.kind === 'refused') throw new Error(JSON.stringify(opened.refusal))
        const { window: at, outline } = opened.value
        const ref = (role: string, name = '') =>
          outline.find(one => one.role === role && one.name === name)?.ref ?? `no ${role} ${name}`
        const all = await desktop.read('mine', 's', {
          allowed: APP,
          window: at.window,
          what: 'structure',
          scope: null,
          cursor: null,
        })
        const field =
          all.kind === 'given' ? /text field .*?ref=(\S+)/.exec(all.value.content)?.[1] : undefined
        const steps: readonly ActStep[] = [
          {
            do: 'fill',
            on: field ?? 'no field',
            text: 'Zürich 42 你好',
            where: 'all',
            finish: 'leave',
          },
          { do: 'click', on: ref('button', 'Press'), times: 1, held: [] },
          { do: 'press', key: 's', held: ['cmd'] },
        ]
        const acted = await desktop.act('mine', 's', {
          allowed: APP,
          window: at.window,
          steps,
          look: true,
        })
        const lines = await typing.done()
        const holds = subject.window.lines().findLast(line => line.kind === 'state')?.[
          'holds'
        ] as Holds
        const verdict = judgeSeat({
          lines: witness.lines(),
          window: window.lines(),
          person: pid,
          from,
          to: lines.at(-1)!.t,
        })
        process.stdout.write(
          `${JSON.stringify({ acted: acted.kind === 'given' ? { ...acted.value, frame: acted.value.frame !== null } : acted, holds, verdict })}\n`,
        )
        expect(acted).toMatchObject({
          kind: 'given',
          value: {
            steps: [
              { end: 'done', proof: 'typed' },
              { end: expect.stringMatching(/done|sent/) },
              {},
            ],
          },
        })
        expect(holds).toMatchObject({ named: 'Zürich 42 你好', informed: { button: 1 } })
        expect(verdict.disturbances).toEqual([])
        expect(countKeys(lines, window.lines())).toMatchObject({ sent: 150, lost: [], strange: [] })
      } finally {
        await helper.close()
        await stage.close()
      }
    },
  )
})
