import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { GuardEvent } from '@omne-harness/computer'
import { afterEach, describe, expect, it } from 'vitest'
import { helperGuard } from '../src/index.ts'
import { played, type Play } from './support.ts'

const undo: (() => unknown)[] = []
afterEach(async () => {
  for (const each of undo.splice(0)) await each()
})
const WELL: Play = () => ({ answer: null })

function world(play: Play = WELL, options: Parameters<typeof played>[1] = {}) {
  const asked: string[] = []
  const heard: GuardEvent[] = []
  const place = realpathSync(mkdtempSync(join(tmpdir(), 'computer-guard-')))
  const box = join(place, 'stopped.json')
  const parts = played(ask => {
    if (ask.do !== 'ping') asked.push(`${ask.do} ${JSON.stringify(ask['lock'] ?? ask['apps'])}`)
    return play(ask)
  }, options)
  const guard = helperGuard(parts.helper, box)
  guard.listen(event => void heard.push(event))
  undo.push(
    () => parts.helper.close(),
    () => rmSync(place, { recursive: true }),
  )
  return { ...parts, guard, asked, heard, box }
}

describe('the menu of the helper', () => {
  it('is heard as it comes and goes, and says what it is told by the person', async () => {
    const { guard, heard, says, starts, asked } = world(WELL, { boxed: ['l0'] })
    await guard.start()
    says({ event: 'pressed', lock: 'l1' })
    says({ event: 'lift', locks: ['l0', 'l1'] })
    await expect.poll(() => heard.length).toBe(3)
    starts[0]!.destroy()
    await expect.poll(() => heard.at(-1)).toEqual({ kind: 'lost' })
    expect(heard).toEqual([
      { kind: 'here', boxed: ['l0'] },
      { kind: 'pressed', lock: 'l1' },
      { kind: 'lift', locks: ['l0', 'l1'] },
      { kind: 'lost' },
    ])
    await guard.mark('l1')
    await guard.unbox('l1')
    await guard.clear('l1')
    expect(starts).toHaveLength(2)
    expect(asked.filter(ask => !ask.startsWith('shows'))).toEqual([
      'mark "l1"',
      'unbox "l1"',
      'clear "l1"',
    ])
  })

  it('knows of a box without starting anything', async () => {
    const { guard, starts, box } = world()
    expect(await guard.boxed()).toBe(false)
    writeFileSync(box, '["l1"]')
    expect(await guard.boxed()).toBe(true)
    expect(starts).toEqual([])
  })

  it('shows what is in use to one that is there, and to the next one as it comes', async () => {
    const { guard, asked, starts } = world()
    guard.shows({ windows: 1, apps: ['Notes'], runs: ['r'] })
    expect(starts).toEqual([])
    await guard.start()
    guard.shows({ windows: 1, apps: ['Notes'], runs: ['r'] })
    guard.shows({ windows: 0, apps: [], runs: [] })
    await expect.poll(() => asked).toEqual(['shows ["Notes"]', 'shows []'])
  })

  it('stays while a window is in use or a lock stands, and goes once neither is so', async () => {
    const { guard, heard } = world(WELL, { idleMs: 30 })
    guard.shows({ windows: 1, apps: ['Notes'], runs: ['r'] })
    await guard.start()
    await guard.mark('l1')
    guard.shows({ windows: 0, apps: [], runs: [] })
    await new Promise(done => setTimeout(done, 120))
    expect(heard.map(({ kind }) => kind)).toEqual(['here'])
    await guard.clear('l1')
    await expect.poll(() => heard.map(({ kind }) => kind)).toEqual(['here', 'lost'])
  })

  it('is not idle while whoever started it is still about to ask', async () => {
    const { guard, heard, asked } = world(WELL, { idleMs: 30, settleMs: 120 })
    await guard.unbox('l1')
    expect(asked).toEqual(['unbox "l1"'])
    await expect.poll(() => heard.map(({ kind }) => kind)).toEqual(['here', 'lost'])
  })

  it('goes once nobody asked anything of the one that was started', async () => {
    const { guard, heard } = world(WELL, { idleMs: 30, settleMs: 120 })
    await guard.start()
    await expect.poll(() => heard.map(({ kind }) => kind)).toEqual(['here', 'lost'])
  })

  it('comes back at once where the last one left applications on the screen of the agents', async () => {
    const { guard, asked, starts, box } = world()
    await guard.start()
    writeFileSync(`${box}.stage`, '[]')
    starts[0]!.destroy()
    await expect.poll(() => starts).toHaveLength(2)
    await expect.poll(() => asked.filter(ask => ask.startsWith('readiness'))).toHaveLength(1)
    // One that goes again as soon as it came is not started over and over.
    starts[1]!.destroy()
    await new Promise(done => setTimeout(done, 100))
    expect(starts).toHaveLength(2)
  })

  it('is left alone where nothing was left, and where it was sent away and is still seeing to it', async () => {
    const [left, idle] = [world(), world(WELL, { idleMs: 30 })]
    await left.guard.start()
    left.starts[0]!.destroy()
    writeFileSync(`${idle.box}.stage`, '[]')
    await idle.guard.unbox('l1')
    for (const { heard } of [left, idle])
      await expect.poll(() => heard.at(-1)).toEqual({ kind: 'lost' })
    await new Promise(done => setTimeout(done, 100))
    for (const { starts } of [left, idle]) expect(starts).toHaveLength(1)
  })

  it('is no helper of ours that speaks before it says who it is', async () => {
    const { guard, helper, heard, says } = world(WELL, { token: 'another' })
    await expect(guard.start()).rejects.toThrow()
    says({ event: 'pressed', lock: 'l1' })
    expect(heard).toEqual([])
    expect(helper.here).toBe(false)
  })
})
