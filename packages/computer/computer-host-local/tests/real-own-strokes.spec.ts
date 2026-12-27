/** @module-tag slow */
// Slow, and only by `pnpm run own-screen` in computer-testbed: a window that is only drawn, where all goes by places in its
// picture. It says itself which places, how long and how far came to it.
import { setTimeout as sleep } from 'node:timers/promises'
import type { ActStep, ScreenPart } from '@omne-harness/computer-contract'
import { CANVAS } from '@omne-harness/computer-testbed/apps'
import { MAY_ADD_A_SCREEN, trialLog } from '@omne-harness/computer-testbed/outside'
import { describe, expect, it } from 'vitest'
import { A_MOMENT_MS, given, longestInFront, trials, UNSEEN } from './own.ts'
import { helpers } from './real-desktop.ts'

const log = trialLog('canvas')
type Told = Readonly<{
  kind: string
  path: readonly (readonly [number, number])[]
  up: readonly [number, number]
  seconds: number
  count: number
  dot: number | null
  x: number
  y: number
  held: number
  at: readonly [number, number]
}>
const told = (kind: string) =>
  log
    .lines()
    .map(line => JSON.parse(line) as Told)
    .filter(one => one.kind === kind)
const COMMAND = 1 << 20

describe('a window that is only drawn', { skip: !MAY_ADD_A_SCREEN, timeout: 120_000 }, () => {
  it('gets a button and a key for as long as was said, and a wheel where it was said', async () => {
    log.forget()
    const { came, seen, person } = await trials(
      [CANVAS.name],
      async ({ agent, desktop, noted }) => {
        const own = await agent('draws', CANVAS.name)
        const { allowed, window } = own
        await sleep(1_000)
        const asked = { allowed, window, scope: null, longSide: 1_400 }
        const { image } = given(await desktop.shot('mine', 'draws', asked))
        const dense = image.width / own.opened.window.width
        const at = ([x, y]: readonly [number, number]) => [x * dense, y * dense] as const
        const does = (name: string, ...steps: ActStep[]) =>
          noted(name, async () => (await own.act(...steps)).steps.map(({ end }) => end))
        const from = at([230, 170])
        await does('hold', { do: 'click', on: from, times: 1, held: [], seconds: 1.5 })
        await does('thrice', { do: 'click', on: from, times: 3, held: [] })
        await does('key', { do: 'press', key: 'right', held: [], seconds: 1 })
        const wheel = { do: 'scroll', on: at([200, 260]), by: 'down', pages: 1 } as const
        await does('wheel', wheel)
        await does('zoom', { ...wheel, by: 'up', held: ['cmd'] })
      },
      { typist: true },
    )
    process.stdout.write(`${log.lines().join('\n')}\n`)
    expect(new Set(Object.values(came).flat())).toEqual(new Set(['sent']))
    const clicks = told('click')
    expect(clicks[0]!.seconds).toBeGreaterThan(1.4)
    expect(clicks[0]!.seconds).toBeLessThan(1.8)
    expect(clicks.slice(1).map(one => one.count)).toEqual([1, 2, 3])
    const [key] = told('key')
    expect(key!.seconds).toBeGreaterThan(0.95)
    const [plain, zoom] = told('wheel')
    expect(plain).toMatchObject({ held: 0 })
    expect(Math.hypot(plain!.at[0] - 200, plain!.at[1] - 260)).toBeLessThan(1.5)
    expect([Math.sign(plain!.y), Math.sign(zoom!.y), zoom!.held]).toEqual([-1, 1, COMMAND])
    expect(person).toMatchObject({ lost: 0 })
    expect(seen).toMatchObject(UNSEEN)
    expect(longestInFront(seen)).toBeLessThan(A_MOMENT_MS)
  })

  it('gets one stroke through every place, while nobody writes', async () => {
    log.forget()
    const circle = Array.from({ length: 24 }, (_, at) => {
      const turn = (at / 24) * 2 * Math.PI
      return [150 + 80 * Math.cos(turn), 170 + 80 * Math.sin(turn)] as const
    })
    const { came, seen } = await trials([CANVAS.name], async ({ agent, desktop, noted }) => {
      const own = await agent('draws', CANVAS.name)
      const { allowed, window } = own
      await sleep(1_000)
      const asked = { allowed, window, scope: null, longSide: 1_400 }
      const dense =
        given(await desktop.shot('mine', 'draws', asked)).image.width / own.opened.window.width
      const [from, ...via] = circle.map(([x, y]) => [x * dense, y * dense] as const)
      const to = via.pop()!
      await noted('stroke', async () => {
        for (let left = 3; ; left -= 1) {
          const { steps } = await own.act({ do: 'drag', from: from!, to, via })
          const [said] = steps
          // Somebody else has a menu open or carries something: it says to come again after a while.
          const isTaken = said?.end === 'refused' && said.why === 'one-at-a-time'
          if (!isTaken || left === 0) return steps
          await sleep(2_000)
        }
      })
    })
    expect(came).toEqual({ stroke: [{ end: 'sent' }] })
    const [stroke] = told('stroke')
    const near = ([x, y]: readonly [number, number]) =>
      stroke!.path.some(one => Math.hypot(one[0] - x, one[1] - y) < 1.5)
    expect(circle.filter(point => !near(point))).toEqual([])
    const off = stroke!.path.map(([x, y]) => Math.abs(Math.hypot(x - 150, y - 170) - 80))
    expect(Math.max(...off), 'and through nothing beside the way').toBeLessThan(3)
    expect(told('stroke')).toHaveLength(1)
    expect(seen).toMatchObject(UNSEEN)
  })

  it('is hit where something is four points wide, once that part of the picture was seen larger', async () => {
    log.forget()
    const { came, seen } = await trials([CANVAS.name], async ({ agent, desktop, noted }) => {
      const own = await agent('looks', CANVAS.name)
      const { allowed, window } = own
      await noted('still', async () => {
        const still = { do: 'wait', until: 'still', text: null, seconds: 8 } as const
        return (await own.act(still)).steps
      })
      const shot = async (region: ScreenPart | null) =>
        given(
          await desktop.shot('mine', 'looks', {
            allowed,
            window,
            scope: null,
            region,
            longSide: 1_400,
          }),
        ).image
      const whole = await shot(null)
      const { dots } = JSON.parse(log.lines()[0]!) as { dots: readonly [number, number] }
      const dense = whole.width / own.opened.window.width
      // The thirty-seventh, in the fourth row, and as much around it as makes ten rows.
      const [x, y] = dots.map(at => Math.round(at * dense)) as [number, number]
      const side = Math.round(100 * dense)
      const larger = await shot({ x, y, width: side, height: side })
      await noted('larger', async () => larger.width / side > 1.9)
      const middle = (at: number) => ((at * 10 + 2) / 100) * larger.width
      const on = [middle(7), middle(3)] as const
      await own.act({ do: 'click', on, times: 1, held: [] })
      await sleep(500)
    })
    expect(came).toEqual({ still: [{ end: 'done', proof: 'awaited' }], larger: true })
    expect(told('click').map(one => one.dot)).toEqual([37])
    expect(seen).toMatchObject(UNSEEN)
  })

  it.each([
    ['button', 'click', { do: 'click', on: [100, 100], times: 1, held: [], seconds: 8 }],
    ['key', 'key', { do: 'press', key: 'right', held: [], seconds: 8 }],
  ] as const)(
    'has its %s let go of when the helper was killed meanwhile',
    async (_, kind, step) => {
      log.forget()
      const { came, seen } = await trials([CANVAS.name], async ({ agent, desktop, noted }) => {
        const own = await agent('holds', CANVAS.name)
        const asked = { allowed: own.allowed, window: own.window, scope: null, longSide: 1_400 }
        await sleep(1_000)
        given(await desktop.shot('mine', 'holds', asked))
        await noted('held', async () => {
          const acting = own.act(step).then(({ steps }) => steps.map(({ end }) => end))
          await sleep(3_000)
          process.kill(helpers()[0]!, 'SIGKILL')
          return acting
        })
        // Whoever comes next lets go before it does anything else.
        await sleep(3_000)
        await noted('told', async () => told(kind).length)
      })
      process.stdout.write(`${JSON.stringify(told(kind))}\n`)
      expect(came).toEqual({ held: ['unknown'], told: 1 })
      expect(told(kind)[0]!.seconds).toBeLessThan(7)
      expect(seen).toMatchObject({ windowsMoved: 0, displaysMoved: [] })
    },
  )
})
