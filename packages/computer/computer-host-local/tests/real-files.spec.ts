/** @module-tag slow */
// Slow: opens files in an editor of the system behind the window of the person, and goes to the settings of the system up
// to the page on which only the person themselves does anything.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ActStep, Allowed } from '@omne-harness/computer-contract'
import { judgeSeat } from '@omne-harness/computer-testbed'
import { MAY_USE_THE_SCREEN, Stage } from '@omne-harness/computer-testbed/stage'
import { afterEach, describe, expect, it } from 'vitest'
import { endStarted, mayTry, pidsOf } from './real-apps.ts'
import { realDesktop } from './real-desktop.ts'

const EDITOR: Allowed = { app: 'com.apple.TextEdit', class: 'ordinary', site: null }
const SETTINGS: Allowed = { app: 'com.apple.systempreferences', class: 'sensitive', site: null }
afterEach(endStarted)
const holdsScreens = () =>
  execFileSync('/usr/bin/pmset', ['-g', 'assertions'], { encoding: 'utf8' }).includes(
    'omne is using applications',
  )

describe('files and settings of this machine', { skip: !MAY_USE_THE_SCREEN }, () => {
  it(
    'opens the file that was named behind the person, keeps the screens on meanwhile, and opens nothing that runs',
    { timeout: 100_000 },
    async context => {
      if (!mayTry('TextEdit')) return context.skip('TextEdit is in use')
      const place = realpathSync(mkdtempSync(join(tmpdir(), 'computer-files-')))
      const stage = new Stage()
      const { helper, desktop, account, textOf } = realDesktop(join(place, 'stopped.json'))
      const open = async (file: string) => {
        const opened = await desktop.open('mine', 's', { allowed: EDITOR, window: null, file })
        return opened.kind === 'refused' ? opened.refusal.why : opened.value
      }
      try {
        for (const name of ['one.txt', 'two.txt', 'three.command'])
          writeFileSync(join(place, name), `this is ${name}\n`)
        symlinkSync('/System/Applications/Calculator.app', join(place, 'plan.txt'))
        const { pid, window: person } = await stage.person({
          trial: 'person',
          seconds: 90,
          left: 900,
          top: 120,
        })
        const witness = stage.hand('witness', { seconds: 80 })
        const from = (await witness.first('keyboard-answers')).t
        if ((await witness.first('front'))['pid'] !== pid)
          return context.skip('the window of the person did not come to the front')
        const shown: unknown[] = []
        let opened: Exclude<Awaited<ReturnType<typeof open>>, string> | undefined
        for (const name of ['one.txt', 'two.txt', 'three.command', 'one.txt']) {
          const brief = await open(join(place, name))
          // It came before the person with the one before this, and is given no other from there on.
          if (brief === 'no-quiet-way' && shown.length > 0) {
            shown.push([name, brief])
            continue
          }
          if (typeof brief === 'string') throw new Error(`${name}: ${brief}`)
          opened ??= brief
          const text = await textOf('s', brief.window.window, 'text', EDITOR)
          shown.push([name, brief.launch, text.includes(`this is ${name}`)])
        }
        const refused = [
          await open(join(place, 'plan.txt')),
          await open(join(place, 'none.txt')),
          await open('/System/Applications/Calculator.app'),
        ]
        const before = holdsScreens()
        const { window } = opened!.window
        const all = await textOf('s', window, 'structure', EDITOR)
        const field = /text area .*?ref=(\S+)/u.exec(all)![1]!
        const steps: readonly ActStep[] = [{ do: 'select', on: field, text: 'this' }]
        const input = { allowed: EDITOR, window, steps, look: false }
        const acted = await desktop.act('mine', 's', input)
        const meanwhile = holdsScreens()
        await desktop.done('mine', 's', null)
        const verdict = judgeSeat({
          lines: witness.lines(),
          window: person.lines(),
          person: pid,
          from,
          to: witness.lines().at(-1)!.t,
        })
        const everything = { shown, refused, acted, before, meanwhile, verdict, off: account.ways }
        process.stdout.write(`${JSON.stringify(everything)}\n`)
        const [first, ...others] = shown as [string, unknown, boolean?][]
        expect(first).toEqual([
          'one.txt',
          { started: true, cameForward: expect.any(Boolean) },
          true,
        ])
        const quiet = others.filter(([, how]) => how === null)
        // The one it came forward with was opened all the same.
        const loud = others.slice(quiet.length)
        expect(others).toEqual([
          ...quiet.map(([name]) => [name, null, true]),
          ...loud.map(([name], at) =>
            at === 0 ? [name, { started: false, cameForward: true }, true] : [name, 'no-quiet-way'],
          ),
        ])
        expect(refused).toEqual(['runs-when-opened', 'no-such-file', 'runs-when-opened'])
        expect(acted).toMatchObject({ value: { steps: [{ end: 'done' }] } })
        const editor = pidsOf('TextEdit')
        const over = verdict.disturbances.filter(
          ({ by, what }) => by !== null && editor.includes(by) && !what.includes('others behind'),
        )
        if (quiet.length === others.length) expect(over).toEqual([])
        expect([before, meanwhile]).toEqual([false, true])
        await expect.poll(holdsScreens).toBe(false)
      } finally {
        await helper.close()
        await stage.close()
        rmSync(place, { recursive: true, force: true })
      }
    },
  )

  it(
    'goes about the settings of the system, and does nothing on the page of permissions',
    { timeout: 100_000 },
    async context => {
      if (!mayTry('System Settings')) return context.skip('the settings are in use')
      const { helper, desktop, textOf } = realDesktop()
      try {
        const opened = await desktop.open('mine', 's', { allowed: SETTINGS, window: null })
        if (opened.kind === 'refused') throw new Error(JSON.stringify(opened.refusal))
        const { window } = opened.value.window
        const lines = async () => (await textOf('s', window, 'structure', SETTINGS)).split('\n')
        // A row of the sidebar is a text on one version of the system, and a button on another.
        const refOf = async (name: RegExp) => {
          const line = (await lines()).find(
            each => /^\s*(?:static text|button) /u.test(each) && name.test(each),
          )
          return /ref=(\S+)/u.exec(line ?? '')?.[1] ?? `none ${String(name)}`
        }
        const step = async (one: ActStep) => {
          const steps = [one]
          const input = { allowed: SETTINGS, window, steps, look: false }
          const acted = await desktop.act('mine', 's', input)
          await new Promise(done => setTimeout(done, 1500))
          return acted.kind === 'given' ? acted.value.steps[0] : acted.refusal
        }
        const click = (on: string) => step({ do: 'click', on, times: 1, held: [] })
        const there = await click(await refOf(/"(?:Privacy & Security|隐私与安全性?)"/u))
        const page = (await lines()).slice(0, 110).join('\n')
        // A key that does nothing there, were it to come.
        const on = await step({ do: 'press', key: 'escape', held: [] })
        const back = await click(await refOf(/"(?:Sounds?|声音|声效)"/u))
        const free = await step({ do: 'press', key: 'escape', held: [] })
        process.stdout.write(`${JSON.stringify({ there, on, back, free })}\n${page}\n`)
        expect(there).toMatchObject({ end: expect.stringMatching(/done|sent/u) })
        expect(on).toEqual({ end: 'refused', why: 'for-the-person' })
        expect(back).toMatchObject({ end: expect.stringMatching(/done|sent/u) })
        expect(free).toMatchObject({ end: expect.stringMatching(/done|sent/u) })
      } finally {
        await helper.close()
      }
    },
  )
})
