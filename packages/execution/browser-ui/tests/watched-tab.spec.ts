import type { BrowserSight } from '@omne-harness/browser-protocol'
import { afterEach, expect, it, vi } from 'vitest'
import { WatchedTab } from '../src/model/watched-tab.ts'
import { fakeClient, held, TENANT } from './fixtures/client.ts'
import { face, picture, stubDecoder } from './fixtures/pictures.ts'

const settle = async () => {
  for (let quiet = 0; quiet < 12; quiet += 1) await new Promise(resolve => setTimeout(resolve, 0))
}
const ROOM = { width: 800, height: 600, pixels: 1_600 }
const hold = (more?: object) => ({ kind: 'held', hold: held(more) }) as BrowserSight
afterEach(() => vi.unstubAllGlobals())

function watched() {
  const decoder = stubDecoder()
  const fake = fakeClient()
  const drawn: [number, number][] = []
  const copied: string[] = []
  const later: (() => void)[] = []
  const tab = new WatchedTab({
    client: fake.client,
    tenant: TENANT,
    tab: 't1',
    screen: {
      draw: (image, { width }) => drawn.push([(image as { timestamp: number }).timestamp, width]),
      copied: text => copied.push(text),
    },
    schedule: (_ms, run) => {
      later.push(run)
      return () => void later.splice(later.indexOf(run), 1)
    },
  })
  return { ...fake, ...decoder, tab, drawn, copied, later }
}

it('watches in the room it is given, once for each room, and takes no picture while nobody looks', async () => {
  const w = watched()
  w.tab.look(ROOM)
  w.tab.look({ ...ROOM })
  expect(w.sights.map(({ open }) => open)).toEqual([{ tenant: TENANT, tab: 't1', ...ROOM }])
  w.tab.look({ ...ROOM, width: 500 })
  expect(w.sights[0]?.signal.aborted).toBe(true)
  expect(w.sights[1]?.open).toMatchObject({ width: 500 })
  w.tab.leave()
  expect(w.sights[1]?.signal.aborted).toBe(true)
  await settle()
  expect(w.later).toEqual([])
  w.tab.look({ ...ROOM, width: 500 })
  expect(w.sights).toHaveLength(3)
})

it('draws the pictures in order, decodes anew for another size, and asks again after one that is broken', async () => {
  const w = watched()
  w.tab.look(ROOM)
  w.sights[0]?.push(picture(1), picture(2, 'avc1'), picture(3), picture(4, 'avc1', 500), picture(5))
  await settle()
  expect(w.drawn).toEqual([
    [2, 800],
    [3, 800],
    [4, 500],
    [5, 500],
  ])
  expect(w.made.map(({ config, closed }) => [config.codedWidth, closed])).toEqual([
    [800, true],
    [500, false],
  ])
  expect(w.tab.getState().link).toBe('live')
  w.broken.add(6)
  w.sights[0]?.push(picture(6), picture(7))
  await settle()
  expect(w.sights).toHaveLength(2)
  w.sights[1]?.push(picture(8), picture(9, 'avc1'))
  await settle()
  expect(w.drawn.slice(4)).toEqual([[9, 800]])
})

it('says it is away when the stream breaks and watches again, and does not when the tab is closed or refused', async () => {
  const w = watched()
  w.tab.look(ROOM)
  w.sights[0]?.push(face(), picture(1, 'avc1'))
  w.sights[0]?.end({ kind: 'uncertain' })
  await settle()
  expect(w.tab.getState()).toMatchObject({ link: 'away', face: { title: 'Form' } })
  w.later[0]?.()
  w.sights[1]?.end({ kind: 'refused', outcome: 'basis-unavailable' })
  await settle()
  expect(w.tab.getState().link).toBe('away')
  w.later.at(-1)?.()
  w.sights[2]?.push(picture(2, 'avc1'))
  await settle()
  expect(w.tab.getState().link).toBe('live')
  w.sights[2]?.end({ kind: 'ended', reason: 'closed' })
  await settle()
  expect(w.tab.getState().link).toBe('closed')
  const before = w.sights.length
  w.tab.look({ ...ROOM, width: 1 })
  w.sights[before]?.end({ kind: 'refused', outcome: 'denied' })
  await settle()
  expect(w.tab.getState().link).toBe('refused')
  expect(w.sights).toHaveLength(before + 1)
})

it('sends what the person does only while their hands are in the page, and drops what waits when they are not', async () => {
  const w = watched()
  w.tab.look(ROOM)
  const key = { act: 'key', key: 'a' } as const
  w.tab.do(key)
  for (const other of [{ operating: false, why: 'card' }, { locked: true }]) {
    w.sights[0]?.push(hold(other))
    await settle()
    w.tab.do(key)
  }
  await settle()
  expect(w.asked('use-tab')).toEqual([])
  w.sights[0]?.push(hold())
  await settle()
  w.tab.do(key)
  w.tab.do(key)
  w.sights[0]?.push(hold({ locked: true }))
  await settle()
  const [sent] = w.asked('use-tab')
  expect(sent).toMatchObject({ tab: 't1', number: 1, inputs: [key] })
  expect(sent.by).toMatch(/^[0-9a-f-]{36}$/u)
})

it('says so when it cannot tell whether what the person did arrived, and nothing when it was refused', async () => {
  const w = watched()
  w.tab.look(ROOM)
  w.sights[0]?.push(hold())
  await settle()
  w.script['use-tab'] = { outcome: 'conflict', body: { reason: 'not-operating' } }
  w.tab.do({ act: 'back' })
  await settle()
  expect(w.tab.getState().notice).toBeNull()
  w.script['use-tab'] = new Error('dropped')
  w.tab.do({ act: 'back' })
  await settle()
  expect(w.tab.getState().notice).toMatchObject({ kind: 'unknown' })
  expect(w.asked('use-tab').map(({ number }) => number)).toEqual([1, 2, 2, 2])
})

it('keeps what the page asks until it is answered or settled, and forgets it with the hold', async () => {
  const w = watched()
  w.tab.look(ROOM)
  const ask = (number: number) =>
    ({ kind: 'asked', ask: number, question: { kind: 'leave' } }) as BrowserSight
  const asked = () => w.tab.getState().asked?.ask
  w.sights[0]?.push(hold(), ask(1), { kind: 'settled', ask: 7 })
  await settle()
  expect(asked()).toBe(1)
  w.sights[0]?.push({ kind: 'settled', ask: 1 }, ask(2))
  await settle()
  expect(asked()).toBe(2)
  await w.tab.answer({ text: 'x' })
  await w.tab.answer({ text: 'again' })
  expect(asked()).toBeUndefined()
  w.sights[0]?.push(ask(3))
  await settle()
  await w.tab.answer()
  expect(w.asked('answer-tab')).toEqual([
    { tenant: TENANT, tab: 't1', ask: 2, answer: { text: 'x' } },
    { tenant: TENANT, tab: 't1', ask: 3 },
  ])
  w.sights[0]?.push(ask(4), hold({ locked: true }))
  await settle()
  expect(asked()).toBeUndefined()
})

it('hands a file over part by part and then says how many there were, and says no for one that is refused', async () => {
  const w = watched()
  w.tab.look(ROOM)
  const ask = {
    kind: 'asked',
    ask: 5,
    question: { kind: 'files', several: true, directories: false },
  }
  w.sights[0]?.push(hold(), ask as BrowserSight)
  await settle()
  const big = new File([new Uint8Array(256 * 1_024 + 1)], 'big.bin')
  await w.tab.hand([big, new File([], 'empty.txt')])
  expect(w.asked('hand-file').map(({ file, part, bytes }) => [file, part, bytes.length])).toEqual([
    [0, 0, 256 * 1_024],
    [0, 1, 1],
    [1, 0, 0],
  ])
  expect(w.asked('answer-tab')).toEqual([
    { tenant: TENANT, tab: 't1', ask: 5, answer: { files: 2 } },
  ])
  w.sights[0]?.push({ ...ask, ask: 6 } as BrowserSight)
  await settle()
  w.script['hand-file'] = { outcome: 'conflict', body: { reason: 'too-large' } }
  await w.tab.hand([big])
  expect(w.asked('answer-tab').at(-1)).toEqual({ tenant: TENANT, tab: 't1', ask: 6 })
  expect(w.tab.getState().notice).toMatchObject({ kind: 'refused' })
})

it('puts what the person copied on their clipboard, and says what was saved or did not open', async () => {
  const w = watched()
  w.tab.look(ROOM)
  w.sights[0]?.push(
    hold(),
    { kind: 'copied', text: '抄下' },
    { kind: 'saved', name: 'a.pdf', whole: true },
  )
  await settle()
  expect(w.copied).toEqual(['抄下'])
  expect(w.tab.getState().notice).toEqual({ kind: 'said', text: '已存到下载：a.pdf' })
  w.tab.do({ act: 'move', at: { x: 1, y: 1 } })
  expect(w.tab.getState().notice).not.toBeNull()
  w.tab.do({ act: 'key', key: 'Enter' })
  expect(w.tab.getState().notice).toBeNull()
  w.sights[0]?.push({ kind: 'saved', name: 'a.pdf', whole: false })
  await settle()
  expect(w.tab.getState().notice).toMatchObject({ kind: 'refused' })
  w.sights[0]?.push(face(), face({ url: 'http://site.test/other' }))
  await settle()
  expect(w.tab.getState().notice).toBeNull()
  w.sights[0]?.push({ kind: 'failed', why: '找不到这台服务器' })
  await settle()
  expect(w.tab.getState().notice?.text).toContain('找不到这台服务器')
})
