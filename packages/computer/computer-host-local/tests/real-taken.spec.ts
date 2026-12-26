/** @module-tag slow */
// Slow: while the agent works behind the person, the application it is in brings up a window of its own, another
// application, or writes over what was copied; and what is dragged is stopped half way.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { ActStep } from '@omne-harness/computer-contract'
import { MAY_USE_THE_SCREEN, Stage } from '@omne-harness/computer-testbed/stage'
import { describe, expect, it } from 'vitest'
import { APP, helpers, realDesktop } from './real-desktop.ts'

type Holds = Readonly<Record<string, unknown>>
const LONG = 'abcdefghij'.repeat(40)

async function world(does: string, box?: string) {
  const stage = new Stage()
  const real = realDesktop(box)
  const { desktop, refOf } = real
  const end = async () => {
    await real.helper.close()
    await stage.close()
  }
  try {
    const box = { trial: 'subject', seconds: 55, left: 340, top: 120 }
    const subject = await stage.subject({ ...box, does })
    const person = await stage.person({ trial: 'person', seconds: 55, left: 840, top: 120 })
    const opened = await desktop.open('mine', 's', { allowed: APP, window: null })
    if (opened.kind === 'refused') throw new Error(JSON.stringify(opened.refusal))
    const { window } = opened.value.window
    const act = (steps: readonly ActStep[]) =>
      desktop.act('mine', 's', { allowed: APP, window, steps, look: false })
    // In a field of many lines what ends with a return goes key by key, which takes some seconds.
    const field = await refOf('s', window, 'text area')
    const write: ActStep = { do: 'fill', on: field, text: LONG, where: 'all', finish: 'enter' }
    const holds = () =>
      subject.window.lines().findLast(({ kind }) => kind === 'state')?.['holds'] as Holds
    return { ...real, stage, subject, person, act, write, holds, end }
  } catch (error) {
    await end()
    throw error
  }
}
const front = () => {
  const told = (...words: string[]) =>
    execFileSync('/usr/bin/lsappinfo', words, { encoding: 'utf8' }).trim()
  // One version of the system puts spaces about the sign, and another does not.
  return Number(/pid"?\s*=\s*(\d+)/u.exec(told('info', '-only', 'pid', told('front')))?.[1])
}

describe('what comes up while the agent is at work', { skip: !MAY_USE_THE_SCREEN }, () => {
  it(
    'gets no key: another window of the application that takes its keyboard ends the typing',
    { timeout: 60_000 },
    async () => {
      const { subject, act, write, holds, end } = await world('question')
      try {
        const acting = act([write, write])
        await sleep(2000)
        process.kill(subject.pid, 'SIGUSR1')
        expect(await acting).toMatchObject({
          value: { steps: [{ end: 'unknown' }, { end: 'not-done' }] },
        })
        await sleep(500)
        const asked = String(holds()['asked'])
        process.stdout.write(`${JSON.stringify({ asked })}\n`)
        expect(asked.length).toBeLessThanOrEqual(1)
      } finally {
        await end()
      }
    },
  )

  it(
    'does not stay in front of the person, though it is another application than the one acted in',
    { timeout: 60_000 },
    async () => {
      const { stage, subject, person, account, act, write, end } = await world('other')
      try {
        await stage.modern({ seconds: 40, left: 60, top: 560 })
        // One that began only just now may be the person's own.
        await sleep(10_500)
        const witness = stage.hand('witness', { seconds: 30 })
        await witness.first('front')
        const acting = act([write, write])
        await sleep(2000)
        process.kill(subject.pid, 'SIGUSR1')
        expect(await acting).toMatchObject({ value: { stopped: 'seat' } })
        await expect.poll(front, { timeout: 3000 }).toBe(person.pid)
        await sleep(1000)
        expect(front()).toBe(person.pid)
        await expect.poll(() => Object.values(account.ways)).toEqual(['front'])
        const fronts = witness.lines().filter(({ kind }) => kind === 'front')
        expect(fronts.some(line => line['pid'] !== person.pid)).toBe(true)
      } finally {
        await end()
      }
    },
  )

  it(
    'is told where it wrote over what the person copied, and the way is used again',
    { timeout: 60_000 },
    async () => {
      const { subject, account, act, write, end } = await world('copies')
      try {
        const acting = act([write, write])
        await sleep(2000)
        process.kill(subject.pid, 'SIGUSR1')
        expect(await acting).toMatchObject({ value: { stopped: 'seat' } })
        expect(account.ways).toEqual({})
      } finally {
        await end()
      }
    },
  )
})

describe('the menu bar of an application', { skip: !MAY_USE_THE_SCREEN }, () => {
  it('has no menu of the system in it', { timeout: 60_000 }, async () => {
    const { act, end } = await world('nothing')
    try {
      const acted = await act([{ do: 'menu', path: ['Apple', 'About This Mac'], on: null }])
      expect(acted).toMatchObject({
        value: { steps: [{ end: 'refused', why: 'no-such-choice' }] },
      })
      expect(JSON.stringify(acted)).not.toContain('"Apple"')
      expect(await act([{ do: 'menu', path: ['File', 'Mark'], on: null }])).toMatchObject({
        kind: 'given',
      })
    } finally {
      await end()
    }
  })
})

describe('a drag that is stopped half way', { skip: !MAY_USE_THE_SCREEN }, () => {
  const [DOWN, UP, DRAGGED] = [1, 2, 6]
  /** Along the strip of the window, by a picture of it that is just taken. */
  const along = async (
    desktop: ReturnType<typeof realDesktop>['desktop'],
    window: string,
  ): Promise<ActStep> => {
    const input = { allowed: APP, window, scope: null, longSide: 800 }
    const shot = await desktop.shot('mine', 's', input)
    if (shot.kind === 'refused') throw new Error(JSON.stringify(shot.refusal))
    const dense = shot.value.image.width / 460
    return { do: 'drag', from: [250 * dense, 362 * dense], to: [430 * dense, 362 * dense] }
  }
  it.each([
    ['by the person', 'SIGUSR1'],
    ['with the helper', 'SIGTERM'],
  ] as const)('is let go of where it began: %s', { timeout: 60_000 }, async (_, signal) => {
    const { desktop, subject, act, end } = await world('nothing')
    try {
      const { window } = (await opened(desktop)).value.window
      const drag = await along(desktop, window)
      const pid = helperPid()
      const came = () => subject.window.lines().filter(({ kind }) => kind === 'came')
      const acting = act([drag])
      while (!came().some(line => line['type'] === DRAGGED)) {
        const said = await Promise.race([acting, sleep(5)])
        if (said !== undefined) throw new Error(JSON.stringify(said))
      }
      process.kill(pid, signal)
      process.stdout.write(`${JSON.stringify(await acting)}\n`)
      await expect.poll(() => came().at(-1)?.['type'], { timeout: 4000 }).toBe(UP)
      // The one far off every window only wakes the application.
      const downs = came().filter(line => line['type'] === DOWN && Number(line['x']) > 0)
      const [down, up] = [downs.at(-1)!, came().at(-1)!]
      expect([up['x'], up['y']]).toEqual([down['x'], down['y']])
    } finally {
      await end()
    }
  })
  it(
    'is let go of by the next helper, when the one before was killed on the way',
    { timeout: 60_000 },
    async () => {
      const place = realpathSync(mkdtempSync(join(tmpdir(), 'computer-drag-')))
      const box = join(place, 'stopped.json')
      const { desktop, subject, act, end } = await world('nothing', box)
      let next: ReturnType<typeof realDesktop> | undefined
      try {
        const { window } = (await opened(desktop)).value.window
        const drag = await along(desktop, window)
        const came = () => subject.window.lines().filter(({ kind }) => kind === 'came')
        const acting = act([drag])
        while (!came().some(line => line['type'] === DRAGGED)) {
          const said = await Promise.race([acting, sleep(5)])
          if (said !== undefined) throw new Error(JSON.stringify(said))
        }
        process.kill(helperPid(), 'SIGKILL')
        await acting
        await sleep(300)
        expect(came().at(-1)?.['type']).toBe(DRAGGED)
        next = realDesktop(box)
        await opened(next.desktop)
        await expect.poll(() => came().at(-1)?.['type'], { timeout: 4000 }).toBe(UP)
        expect(readdirSync(place)).toEqual([])
      } finally {
        await next?.helper.close()
        await end()
        rmSync(place, { recursive: true, force: true })
      }
    },
  )
  async function opened(desktop: ReturnType<typeof realDesktop>['desktop']) {
    const answer = await desktop.open('mine', 's', { allowed: APP, window: null })
    if (answer.kind === 'refused') throw new Error(JSON.stringify(answer.refusal))
    return answer
  }
  function helperPid() {
    const all = helpers()
    if (all.length !== 1) throw new Error(`${String(all.length)} helpers`)
    return all[0]!
  }
})
