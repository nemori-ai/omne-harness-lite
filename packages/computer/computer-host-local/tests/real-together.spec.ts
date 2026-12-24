/** @module-tag slow */
// Slow: the person comes to the application the agent types in, and two sessions type in two windows of one application.
import { execFileSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import type { ActStep } from '@omne-harness/computer-contract'
import { MAY_USE_THE_SCREEN, Stage } from '@omne-harness/computer-testbed/stage'
import { describe, expect, it } from 'vitest'
import { APP, realDesktop } from './real-desktop.ts'

const write = (on: string, text: string, where: 'all' | 'end' = 'all'): ActStep => ({
  do: 'fill',
  on,
  text,
  where,
  finish: 'leave',
})

describe('the desktop with others at it', { skip: !MAY_USE_THE_SCREEN }, () => {
  it(
    'gives way to the person who comes to the application, and sends no key after that',
    { timeout: 60_000 },
    async () => {
      const stage = new Stage()
      const { helper, desktop, refOf, textOf } = realDesktop()
      try {
        await stage.subject({ trial: 'subject', seconds: 50, left: 340, top: 120 })
        await stage.person({ trial: 'person', seconds: 50, left: 840, top: 120 })
        const opened = await desktop.open('mine', 's', { allowed: APP, window: null })
        if (opened.kind === 'refused') throw new Error(JSON.stringify(opened.refusal))
        const { window } = opened.value.window
        const field = await refOf('s', window, 'text field')
        const input = { allowed: APP, window, look: false }
        const long = write(field, 'abcdefghij'.repeat(40))
        const acting = desktop.act('mine', 's', { ...input, steps: [long, long] })
        await sleep(2500)
        await helper.ask('person', {}, 1000)
        execFileSync('/usr/bin/open', ['-b', 'test.computer-testbed.subject'])
        expect(await acting).toMatchObject({
          value: { stopped: 'person', steps: [{ end: 'unknown' }, { end: 'not-done' }] },
        })
        const at = await textOf('s', window, 'text')
        expect(await textOf('s', window, 'text')).toBe(at)
        await sleep(1000)
        expect(await textOf('s', window, 'text')).toBe(at)
        const again = await desktop.act('mine', 's', { ...input, steps: [long] })
        expect(again).toMatchObject({
          value: { steps: [{ end: 'refused', why: 'person-using' }] },
        })
      } finally {
        await helper.close()
        await stage.close()
      }
    },
  )

  it(
    'gives the front back to the person when an application takes it by itself, and does not act there that way again',
    { timeout: 60_000 },
    async () => {
      const stage = new Stage()
      const { helper, desktop, account, refOf } = realDesktop()
      try {
        await stage.subject({ trial: 'subject', seconds: 50, left: 340, top: 120 })
        const { pid, window: person } = await stage.person({
          trial: 'person',
          seconds: 50,
          left: 840,
          top: 120,
        })
        const opened = await desktop.open('mine', 's', { allowed: APP, window: null })
        if (opened.kind === 'refused') throw new Error(JSON.stringify(opened.refusal))
        const { window } = opened.value.window
        const field = await refOf('s', window, 'text field')
        const input = { allowed: APP, window, look: false }
        const long = write(field, 'abcdefghij'.repeat(40))
        const acting = desktop.act('mine', 's', { ...input, steps: [long, long] })
        await sleep(2500)
        execFileSync('/usr/bin/open', ['-b', 'test.computer-testbed.subject'])
        const acted = await acting
        expect(acted).toMatchObject({ value: { steps: [{ end: 'unknown' }, { end: 'not-done' }] } })
        await expect
          .poll(() => Object.values(account.ways))
          .toEqual([expect.stringMatching(/front|keyboard/u)])
        const told = (...words: string[]) =>
          execFileSync('/usr/bin/lsappinfo', words, { encoding: 'utf8' }).trim()
        const front = () => told('info', '-only', 'pid', told('front'))
        await expect.poll(front, { timeout: 3000 }).toContain(`=${String(pid)}`)
        await desktop.open('mine', 's', { allowed: APP, window })
        expect(await desktop.act('mine', 's', { ...input, steps: [long] })).toMatchObject({
          value: { steps: [{ end: 'refused', why: 'no-quiet-way' }] },
        })
        expect(person.lines().filter(({ kind }) => kind === 'lost')).not.toEqual([])
      } finally {
        await helper.close()
        await stage.close()
      }
    },
  )

  it(
    'keeps what two sessions write in two windows of one application apart',
    { timeout: 150_000 },
    async () => {
      const stage = new Stage()
      const { helper, desktop, refOf, textOf } = realDesktop()
      try {
        await stage.subject({ trial: 'person', second: 'yes', seconds: 140, left: 840, top: 540 })
        await stage.person({ trial: 'person', seconds: 140, left: 840, top: 120 })
        const windowOf = async (scope: string, title: string) => {
          const listed = await desktop.open('mine', scope, { allowed: APP, window: null })
          if (listed.kind !== 'refused' || listed.refusal.why !== 'many-windows')
            throw new Error(JSON.stringify(listed))
          const { window } = listed.refusal.windows.find(each => each.title === title)!
          await desktop.open('mine', scope, { allowed: APP, window })
          return window
        }
        const works = async (scope: string, title: string, role: string) => {
          const window = await windowOf(scope, title)
          const field = await refOf(scope, window, role)
          const words = Array.from({ length: 50 }, (_, at) => `${scope}${String(at)} `)
          const ends: unknown[] = []
          for (let from = 0; from < words.length; from += 5) {
            const text = words.slice(from, from + 5).join('')
            const steps = [write(field, text, from === 0 ? 'all' : 'end')]
            const acted = await desktop.act('mine', scope, {
              allowed: APP,
              window,
              steps,
              look: false,
            })
            ends.push(acted.kind === 'given' ? acted.value.steps[0] : acted.refusal)
          }
          return { window, words: words.join('').trim(), ends }
        }
        const both = await Promise.all([
          works('s', 'Testbed bench', 'text field'),
          works('t', 'Testbed person', 'text area'),
        ])
        for (const [at, { window, words, ends }] of both.entries()) {
          expect(ends).toEqual(ends.map(() => ({ end: 'done', proof: 'typed' })))
          expect(await textOf(at === 0 ? 's' : 't', window, 'text')).toContain(words)
        }
      } finally {
        await helper.close()
        await stage.close()
      }
    },
  )
})
