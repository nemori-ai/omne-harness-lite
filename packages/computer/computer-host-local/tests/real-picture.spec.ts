/** @module-tag slow */
// Slow: a person works in the picture of a window that nobody can see or click on the screen itself. What came of it is
// for the window to say.
import type { PersonInput } from '@omne-harness/computer-contract'
import { MAY_USE_THE_SCREEN, Stage } from '@omne-harness/computer-testbed/stage'
import { expect, it } from 'vitest'
import { APP, realDesktop } from './real-desktop.ts'

type Box = readonly [x: number, y: number, width: number, height: number]
type Places = Readonly<{ places: Readonly<Record<string, Box>>; track: readonly [number, number] }>

it(
  'takes the presses, the wheel, a drag and the keys of the person, and gives nothing to anybody else',
  { skip: !MAY_USE_THE_SCREEN, timeout: 60_000 },
  async () => {
    const stage = new Stage()
    const { helper, desktop } = realDesktop()
    try {
      const witness = stage.hand('witness', { seconds: 50 })
      await witness.first('keyboard-answers')
      const { window, pid } = await stage.subject({ trial: 'subject', quiet: 'yes', seconds: 50 })
      const where = (await window.first('places')) as unknown as Places
      const opened = await desktop.open('mine', 's', { allowed: APP, window: null })
      if (opened.kind === 'refused') throw new Error(JSON.stringify(opened.refusal))
      const { width, height } = opened.value.window
      const listed = await desktop.person.windows('mine')
      const key = listed.kind === 'given' ? listed.value.windows[0]!.window : ''
      expect(await desktop.person.take('mine', key, null)).toMatchObject({ kind: 'given' })

      const at = (x: number, y: number) => ({
        x: Math.round((x / width) * 10_000),
        y: Math.round((y / height) * 10_000),
        held: [],
      })
      const middle = (name: string) => {
        const [x, y, wide, high] = where.places[name]!
        return at(x + wide / 2, y + high / 2)
      }
      const press = (place: ReturnType<typeof at>, clicks = 1): PersonInput[] => [
        { act: 'down', button: 'left', clicks, ...place },
        { act: 'up', button: 'left', clicks, ...place },
      ]
      let number = 0
      const slowest = { ms: 0 }
      const use = async (...inputs: PersonInput[]) => {
        number += 1
        const from = performance.now()
        const answer = await desktop.person.use('mine', key, { by: 'tab', number, inputs })
        slowest.ms = Math.max(slowest.ms, performance.now() - from)
        expect(answer).toEqual({ kind: 'given', value: 'done' })
      }
      const [, sliderY = 0, , sliderHigh = 0] = where.places['slider']!
      const along = (share: number) => {
        const [from, to] = where.track
        return at(from + (to - from) * share, sliderY + sliderHigh / 2)
      }
      const drag = { button: 'left', clicks: 1 } as const

      await use(...press(middle('field')))
      await use({ act: 'text', text: '苹果 a' }, { act: 'key', key: 'b', held: [] })
      await use({ act: 'key', key: 'return', held: [] })
      await use(...press(middle('area')), { act: 'text', text: 'one\ntwo' })
      await use({ act: 'key', key: 'up', held: ['shift'] })
      await use(...press(middle('check')), ...press(middle('row-1')))
      await use(...press(middle('row-2')), ...press(middle('row-2'), 2))
      await use({ act: 'wheel', ...middle('scroll'), dx: 0, dy: 2_000 })
      await use({ act: 'down', ...drag, ...along(0.05) })
      await use({ act: 'move', ...along(0.3) }, { act: 'move', ...along(0.6) })
      await use({ act: 'up', ...drag, ...along(0.6) })
      await new Promise(done => setTimeout(done, 400))

      const state = window.lines().findLast(({ kind }) => kind === 'state')
      const holds = state?.['holds'] as Readonly<Record<string, any>>
      process.stdout.write(`${JSON.stringify({ slowest, holds })}\n`)
      expect(holds).toMatchObject({
        named: '苹果 ab',
        area: 'one\ntwo',
        'area-selected': '\ntwo',
        check: true,
        rows: [2],
        informed: expect.objectContaining({ doubled: 1 }),
      })
      expect(holds['scrolled']).toBeGreaterThan(50)
      expect(holds['slider']).toBeGreaterThan(0.55)
      expect(holds['slider']).toBeLessThan(0.65)
      expect(await desktop.person.giveBack('mine', key, 'done')).toMatchObject({ kind: 'given' })
      // Who is in front, and whose the keyboard is, is told by the witness whenever it is another.
      const holders = witness.lines().filter(({ kind }) => kind === 'front' || kind === 'keyboard')
      expect(holders.length).toBeGreaterThan(0)
      expect(holders.filter(line => line['pid'] === pid)).toEqual([])
    } finally {
      await helper.close()
      await stage.close()
    }
  },
)
