/** @module-tag slow */
// Slow: the person comes to the application the agent types in, and two sessions type in two windows of one application.
import { execFileSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import type { ActStep, Allowed } from '@omne-harness/computer-contract'
import { MODERN } from '@omne-harness/computer-testbed/apps'
import { MAY_USE_THE_SCREEN, Stage } from '@omne-harness/computer-testbed/stage'
import { describe, expect, it } from 'vitest'
import { APP, realDesktop } from './real-desktop.ts'

const OTHER: Allowed = { app: MODERN.name, class: 'ordinary', site: null }
/** In a field of many lines what ends with a return goes key by key, which takes some seconds. */
const slowly = (on: string): ActStep => ({
  do: 'fill',
  on,
  text: 'abcdefghij'.repeat(40),
  where: 'all',
  finish: 'enter',
})
const write = (on: string, text: string, where: 'all' | 'end' = 'all'): ActStep => ({
  do: 'fill',
  on,
  text,
  where,
  finish: 'leave',
})

/** One that was only just started may take its time to tell of its window. */
async function openedOnce<T extends Readonly<{ kind: string }>>(
  open: () => Promise<T>,
): Promise<T> {
  for (let left = 10; ; left -= 1) {
    const answer = await open()
    if (answer.kind === 'given' || left === 0) return answer
    await sleep(500)
  }
}

describe('the desktop with others at it', { skip: !MAY_USE_THE_SCREEN }, () => {
  it(
    'gives way to the person who comes to the application, and sends no key after that',
    { timeout: 60_000 },
    async () => {
      const stage = new Stage()
      const { helper, desktop, refOf, textOf } = realDesktop()
      try {
        const { window: subject } = await stage.subject({
          trial: 'subject',
          seconds: 50,
          left: 340,
          top: 120,
        })
        await stage.person({ trial: 'person', seconds: 50, left: 840, top: 120 })
        const opened = await desktop.open('mine', 's', { allowed: APP, window: null })
        if (opened.kind === 'refused') throw new Error(JSON.stringify(opened.refusal))
        const { window } = opened.value.window
        const field = await refOf('s', window, 'text area')
        const input = { allowed: APP, window, look: false }
        const long = slowly(field)
        const acting = desktop.act('mine', 's', { ...input, steps: [long, long] })
        await sleep(2500)
        await helper.ask('person', {}, 1000)
        const cameAt = Number(process.hrtime.bigint())
        execFileSync('/usr/bin/open', ['-b', 'test.computer-testbed.subject'])
        const acted = await acting
        const lines = subject.lines().filter(({ t }) => t > cameAt)
        const there = lines.find(({ kind }) => kind === 'active')
        const leaked = lines.filter(({ kind, t }) => kind === 'key' && t > (there?.t ?? Infinity))
        process.stdout.write(`${JSON.stringify({ leaked: leaked.length })}\n`)
        expect(there).toBeDefined()
        expect(leaked.length).toBeLessThanOrEqual(1)
        expect(acted).toMatchObject({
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
    'puts the window of the person back over one that went over it without taking the front, and knows whose doing it was',
    { timeout: 60_000 },
    async () => {
      const stage = new Stage()
      const { helper, desktop, account, refOf } = realDesktop()
      try {
        const subject = await stage.subject({ trial: 'subject', seconds: 50, left: 540, top: 120 })
        const { pid } = await stage.person({ trial: 'person', seconds: 50, left: 840, top: 120 })
        const witness = stage.hand('witness', { seconds: 40 })
        await witness.first('front')
        const opened = await desktop.open('mine', 's', { allowed: APP, window: null })
        if (opened.kind === 'refused') throw new Error(JSON.stringify(opened.refusal))
        const { window } = opened.value.window
        const field = await refOf('s', window, 'text area')
        const long = slowly(field)
        const input = { allowed: APP, window, look: false }
        const acting = desktop.act('mine', 's', { ...input, steps: [long, long] })
        await sleep(2500)
        process.kill(subject.pid, 'SIGUSR1')
        expect(await acting).toMatchObject({ value: { stopped: 'seat' } })
        await expect.poll(() => Object.values(account.ways)).toEqual(['order'])
        const orders = () =>
          witness
            .lines()
            .filter(({ kind }) => kind === 'windows')
            .map(line =>
              (line['windows'] as readonly (readonly [number, number])[]).map(([, of]) => of),
            )
            .map(all => all.indexOf(pid) < all.indexOf(subject.pid))
        await expect.poll(() => orders().at(-1), { timeout: 3000 }).toBe(true)
        expect(orders()).toContain(false)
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
        await stage.modern({ seconds: 50, left: 340, top: 560 })
        const { pid, window: person } = await stage.person({
          trial: 'person',
          seconds: 50,
          left: 840,
          top: 120,
        })
        const opened = await desktop.open('mine', 's', { allowed: APP, window: null })
        if (opened.kind === 'refused') throw new Error(JSON.stringify(opened.refusal))
        const { window } = opened.value.window
        const field = await refOf('s', window, 'text area')
        const input = { allowed: APP, window, look: false }
        const long = slowly(field)
        const acting = desktop.act('mine', 's', { ...input, steps: [long, long] })
        await sleep(1000)
        // What another session does in another application meanwhile takes no eye off this one.
        const elsewhere = await openedOnce(() =>
          desktop.open('mine', 't', { allowed: OTHER, window: null }),
        )
        if (elsewhere.kind === 'refused') throw new Error(JSON.stringify(elsewhere.refusal))
        const { window: other } = elsewhere.value.window
        const press: ActStep = { do: 'press', key: 'escape', held: [] }
        const theirs = { allowed: OTHER, window: other, steps: [press], look: false }
        expect((await desktop.act('mine', 't', theirs)).kind).toBe('given')
        await sleep(1500)
        execFileSync('/usr/bin/open', ['-b', 'test.computer-testbed.subject'])
        const acted = await acting
        expect(acted).toMatchObject({ value: { steps: [{ end: 'unknown' }, { end: 'not-done' }] } })
        await expect
          .poll(() => Object.values(account.ways))
          .toEqual([expect.stringMatching(/front|keyboard/u)])
        const told = (...words: string[]) =>
          execFileSync('/usr/bin/lsappinfo', words, { encoding: 'utf8' }).trim()
        const front = () =>
          Number(/pid"?\s*=\s*(\d+)/u.exec(told('info', '-only', 'pid', told('front')))?.[1])
        await expect.poll(front, { timeout: 3000 }).toBe(pid)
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
      const { helper, desktop, account, refOf, textOf } = realDesktop()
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
        process.stdout.write(`${JSON.stringify({ off: account.ways })}\n`)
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
