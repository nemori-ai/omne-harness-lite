/** @module-tag slow */
// Slow: writes in a window that nobody can see or click, below the picture of the desktop. Whether the application took it
// over, and that no key came, is for the window to say.
import type { ActStep } from '@omne-harness/computer-contract'
import { MAY_USE_THE_SCREEN, Stage } from '@omne-harness/computer-testbed/stage'
import { describe, expect, it } from 'vitest'
import { APP, realDesktop } from './real-desktop.ts'

type Fill = Extract<ActStep, { do: 'fill' }>
const CASES: readonly (readonly [
  string,
  'field' | 'area',
  Omit<Fill, 'do' | 'on'>,
  string,
  string,
])[] = [
  ['enter', 'field', { text: '苹果 one', where: 'all', finish: 'enter' }, 'named', '苹果 one'],
  ['leave', 'field', { text: 'two 🍎', where: 'all', finish: 'leave' }, 'named', 'two 🍎'],
  ['add', 'field', { text: ' more', where: 'end', finish: 'leave' }, 'named', 'two 🍎 more'],
  ['stay', 'field', { text: 'open', where: 'all', finish: 'stay' }, 'field', 'open'],
  ['lines', 'area', { text: 'a\n苹果', where: 'all', finish: 'stay' }, 'area', 'a\n苹果'],
  ['add to lines', 'area', { text: '!', where: 'end', finish: 'leave' }, 'area', 'a\n苹果!'],
]

describe('writing without a key', { skip: !MAY_USE_THE_SCREEN }, () => {
  it('is taken over by the application, and no key comes', { timeout: 90_000 }, async () => {
    const stage = new Stage()
    const { helper, desktop } = realDesktop()
    try {
      const { window } = await stage.subject({ trial: 'subject', quiet: 'yes', seconds: 80 })
      const opened = await desktop.open('mine', 's', { allowed: APP, window: null })
      if (opened.kind === 'refused') throw new Error(JSON.stringify(opened.refusal))
      const name = opened.value.window.window
      const came = []
      for (const [what, part, how, held, wanted] of CASES) {
        const structure = await desktop.read('mine', 's', {
          allowed: APP,
          window: name,
          what: 'structure',
          scope: null,
          cursor: null,
        })
        if (structure.kind === 'refused') throw new Error(JSON.stringify(structure.refusal))
        const role = part === 'field' ? 'text field' : 'text area'
        const on = new RegExp(`${role} .*?ref=(\\S+)`, 'u').exec(structure.value.content)![1]!
        const acted = await desktop.act('mine', 's', {
          allowed: APP,
          window: name,
          steps: [{ do: 'fill', on, ...how }],
          look: false,
        })
        await new Promise(done => setTimeout(done, 300))
        const holds = window.lines().findLast(({ kind }) => kind === 'state')?.['holds'] as
          | Readonly<Record<string, unknown>>
          | undefined
        const said = acted.kind === 'given' ? acted.value.steps[0] : acted.refusal
        came.push({ what, said, holds: holds?.[held], wanted })
      }
      process.stdout.write(`${JSON.stringify(came)}\n`)
      expect(came.map(({ what, holds }) => [what, holds])).toEqual(
        came.map(({ what, wanted }) => [what, wanted]),
      )
      expect(window.lines().filter(({ kind }) => kind === 'key' || kind === 'active')).toEqual([])
    } finally {
      await helper.close()
      await stage.close()
    }
  })
})
