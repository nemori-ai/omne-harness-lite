/** @module-tag slow */
// The person beside the agent in one page of the packaged host. Nothing of it is on the screen.
import { setTimeout as sleep } from 'node:timers/promises'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { BrowserStep } from '@omne-harness/browser-contract'
import type { TabSight } from '@omne-harness/browser'
import { realWorld, serveSite, type Site } from './support/real.ts'

const darwin = process.platform === 'darwin'
let site: Site
let world: Awaited<ReturnType<typeof realWorld>>
beforeAll(async () => {
  if (!darwin) return
  site = await serveSite()
  world = await realWorld('run-person')
}, 60_000)
afterAll(async () => {
  await world?.dispose()
  await site?.close()
})
beforeEach(({ skip }) => skip(!darwin, 'the host runs on macOS only'))

async function opened(path: string): Promise<string> {
  const page = await world.instance.open('a', {
    tab: null,
    destination: { url: `${site.origin}${path}` },
  })
  if (page.kind !== 'done') throw new Error(JSON.stringify(page))
  return page.value.tab
}
const titleOf = async (tab: string) =>
  (await world.instance.list()).find(each => each.tab === tab)?.title

const FILL: BrowserStep = {
  do: 'fill',
  on: { by: 'name', role: 'textbox', name: 'Name' },
  value: { kind: 'text', text: 'x' },
}
const PRESS: BrowserStep = { do: 'press', key: 'a' }
const CLICK: BrowserStep = { do: 'click', on: { by: 'name', role: 'button', name: 'Go' } }

describe('stopping the agent in a real page', () => {
  it('lets nothing reach the page once "stopped" is answered, whenever the person presses, and answers at once', async () => {
    const tab = await opened('/extra/count')
    const { person } = world.instance
    const took: number[] = []
    for (let round = 0; round < 16; round += 1) {
      const steps = Array.from(
        { length: 20 },
        (_, at) => [FILL, PRESS, CLICK][at % 3] as BrowserStep,
      )
      const acting = world.instance.act('a', { tab, steps })
      await sleep(round * 37)
      const pressed = performance.now()
      const answer = round % 2 === 0 ? await person.take(tab, null) : await person.lock(tab)
      took.push(performance.now() - pressed)
      expect(answer).toMatchObject({ scope: 'a', notice: expect.any(String) as string })
      const at = await titleOf(tab)
      await sleep(120)
      expect(await titleOf(tab)).toBe(at)
      const report = await acting
      if (report.kind === 'done') {
        const { outcomes, stopped } = report.value
        expect(stopped).toBe(true)
        expect(outcomes.slice(0, -1).every(({ kind }) => kind === 'done')).toBe(true)
        expect(outcomes.length).toBeLessThan(steps.length)
      } else expect(report).toMatchObject({ kind: 'rejected', reason: 'conflict' })
      if (round % 2 === 0) person.giveBack(tab, 'done')
      else await person.unlock(tab)
    }
    expect(Math.max(...took)).toBeLessThan(500)
  }, 60_000)

  it('goes on from what the person left once the tab comes back', async () => {
    const tab = await opened('/seat/plain')
    const { person } = world.instance
    await person.take(tab, null)
    const name = await world.instance.list()
    expect(name.find(each => each.tab === tab)?.hold.holder).toBe('person')
    const at = { fx: 0.05, fy: 0.03 }
    await person.use(tab, {
      by: 'panel',
      number: 1,
      inputs: [
        { act: 'down', button: 'left', clicks: 1, ...at },
        { act: 'up', button: 'left', clicks: 1, ...at },
        { act: 'text', text: 'by hand' },
      ],
    })
    person.giveBack(tab, 'done')
    const read = await world.instance.read('a', {
      tab,
      what: 'structure',
      scope: null,
      cursor: null,
    })
    expect(read.kind === 'done' && read.value.content).toContain('by hand')
  })
})

describe('watching the agent in a real page', () => {
  it('shows what it does as it does it: the page, where it points, and its pictures in one order', async () => {
    const tab = await opened('/extra/count')
    const leaving = new AbortController()
    const sights = world.instance.watch(
      tab,
      { width: 900, height: 600, pixels: 1800 },
      leaving.signal,
    )
    const seen: TabSight[] = []
    const watching = (async () => {
      for await (const sight of sights ?? []) seen.push(sight)
    })()
    await world.instance.act('a', { tab, steps: [CLICK, FILL] })
    await sleep(300)
    await world.instance.person.lock(tab)
    leaving.abort()
    await watching
    const kinds = seen.map(({ kind }) => kind)
    expect(kinds[0]).toBe('held')
    expect(kinds).toContain('picture')
    expect(seen.find(({ kind }) => kind === 'agent')).toMatchObject({ pressed: true })
    expect(seen.findLast(({ kind }) => kind === 'face')).toMatchObject({
      face: { width: 900, height: 600 },
    })
    expect(seen.findLast(({ kind }) => kind === 'held')).toMatchObject({ hold: { locked: true } })
    const numbers = seen.flatMap(each => (each.kind === 'picture' ? [each.picture.number] : []))
    expect(numbers).toEqual(numbers.toSorted((one, other) => one - other))
    await world.instance.person.unlock(tab)
  })
})
