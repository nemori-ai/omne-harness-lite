/** @module-tag slow */
// Slow: takes away the helper in the middle of a save, and stops whoever it works for dead while it types.
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { Allowed } from '@omne-harness/computer-contract'
import { MAY_USE_THE_SCREEN, Stage } from '@omne-harness/computer-testbed/stage'
import { describe, expect, it } from 'vitest'
import { endStarted, mayTry } from './real-apps.ts'
import { helpers, realDesktop } from './real-desktop.ts'

const EDITOR: Allowed = { app: 'com.apple.TextEdit', class: 'ordinary', site: null }
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms))

describe('what a loss leaves behind', { skip: !MAY_USE_THE_SCREEN }, () => {
  it(
    'of the helper during a save is a step nobody knows of, one save at most, and a window to be looked at first',
    { timeout: 90_000 },
    async context => {
      if (!mayTry('TextEdit')) return context.skip('TextEdit is in use')
      const place = realpathSync(mkdtempSync(join(tmpdir(), 'computer-loss-')))
      const file = join(place, 'plan.txt')
      writeFileSync(file, 'before\n')
      const versions = new Set<string>()
      const watching = setInterval(() => {
        try {
          const { ino, mtimeMs } = statSync(file)
          versions.add(`${String(ino)} ${String(mtimeMs)}`)
        } catch {
          // It is being replaced.
        }
      }, 2)
      const { helper, desktop, textOf } = realDesktop(undefined, undefined, step => {
        if (step.do === 'key')
          setTimeout(() => helpers().forEach(pid => process.kill(pid, 'SIGKILL')), 15)
      })
      try {
        const opened = await desktop.open('mine', 's', { allowed: EDITOR, window: null, file })
        if (opened.kind === 'refused') throw new Error(opened.refusal.why)
        const { window } = opened.value.window
        const all = await textOf('s', window, 'structure', EDITOR)
        const on = /text area .*?ref=(\S+)/u.exec(all)![1]!
        const save = { do: 'press', key: 's', held: ['cmd'] } as const
        const fill = { do: 'fill', on, text: 'after', where: 'all', finish: 'stay' } as const
        const act = (steps: Parameters<typeof desktop.act>[2]['steps']) =>
          desktop.act('mine', 's', { allowed: EDITOR, window, steps, look: false })
        const acted = await act([fill, save, save])
        const again = await act([save])
        await sleep(3000)
        const saves = versions.size - 1
        const holds = readFileSync(file, 'utf8')
        process.stdout.write(`${JSON.stringify({ acted, again, saves, holds })}\n`)
        expect(acted).toMatchObject({
          value: {
            steps: [
              { end: expect.stringMatching(/done|sent/u) },
              { end: 'unknown' },
              { end: 'not-done' },
            ],
          },
        })
        expect(again).toMatchObject({ refusal: { why: 'look-first' } })
        expect(saves).toBeLessThanOrEqual(1)
        expect(['before\n', 'after']).toContain(holds)
      } finally {
        clearInterval(watching)
        await helper.close()
        endStarted()
        rmSync(place, { recursive: true, force: true })
      }
    },
  )

  it(
    'of whoever the helper works for does not keep the stop of the person from ending the typing',
    { timeout: 90_000 },
    async () => {
      const place = realpathSync(mkdtempSync(join(tmpdir(), 'computer-frozen-')))
      const stage = new Stage()
      let holder: ReturnType<typeof spawn> | undefined
      const said: { kind: string; answer?: object }[] = []
      try {
        await stage.person({ seconds: 80 })
        const subject = await stage.subject({ trial: 'subject', seconds: 80, left: 340, top: 120 })
        const script = join(import.meta.dirname, 'frozen-holder.ts')
        const child = spawn(process.execPath, [script, join(place, 'stopped.json')], {
          stdio: ['ignore', 'pipe', 'inherit'],
        })
        holder = child
        createInterface({ input: child.stdout }).on('line', line => said.push(JSON.parse(line)))
        await expect.poll(() => said.length, { timeout: 30_000 }).toBe(1)
        const keys = () => subject.window.lines().filter(({ kind }) => kind === 'key')
        await expect.poll(() => keys().length, { timeout: 10_000 }).toBeGreaterThan(20)
        child.kill('SIGSTOP')
        await sleep(300)
        const all = helpers()
        const pressedAt = Number(process.hrtime.bigint())
        all.forEach(pid => process.kill(pid, 'SIGUSR1'))
        await sleep(2000)
        const after = keys().filter(({ t }) => t > pressedAt)
        const [last] = after.toReversed()
        child.kill('SIGCONT')
        await expect.poll(() => said.length, { timeout: 30_000 }).toBe(13)
        await sleep(500)
        const told = {
          after: after.length,
          ms: last && (last.t - pressedAt) / 1e6,
        }
        process.stdout.write(`${JSON.stringify(told)}\n`)
        expect(keys().filter(({ t }) => t > pressedAt)).toHaveLength(after.length)
        // The one under way when it was pressed, and none that begins after it.
        expect(after.length).toBeLessThanOrEqual(1)
        const ups = subject.window.lines().filter(({ kind }) => kind === 'key-up')
        expect(ups).toHaveLength(keys().length)
        expect(told.ms ?? 0).toBeLessThan(1000)
        // Two were handed in at once, and either may have been first.
        const locked = { refusal: { why: 'locked' } }
        const [stopped, ...others] = said
          .slice(1)
          .map(({ answer }) => answer)
          .toSorted((one, other) => Number('refusal' in one!) - Number('refusal' in other!))
        expect(stopped).toMatchObject({ value: { stopped: 'locked' } })
        for (const answer of others) expect(answer).toMatchObject(locked)
      } finally {
        process.stdout.write(`${JSON.stringify(said)}\n`)
        holder?.kill('SIGCONT')
        holder?.kill('SIGKILL')
        helpers().forEach(pid => process.kill(pid, 'SIGKILL'))
        await stage.close()
        rmSync(place, { recursive: true, force: true })
      }
    },
  )
})
