import type { LiveNews } from '@omne-harness/computer'
import { afterEach, describe, expect, it } from 'vitest'
import { helperLive } from '../src/live.ts'
import { played, type Play } from './support.ts'

const open: { close(): Promise<void> }[] = []
afterEach(async () => {
  for (const helper of open.splice(0)) await helper.close()
})
const until = async (holds: () => boolean) => {
  for (let turn = 0; turn < 200 && !holds(); turn += 1)
    await new Promise(done => setTimeout(done, 5))
  expect(holds()).toBe(true)
}

function world(play: Play = () => ({ answer: null })) {
  const asked: object[] = []
  const it_ = played(ask => {
    const { ask: _, ...rest } = ask
    asked.push(rest)
    return play(ask)
  })
  open.push(it_.helper)
  const heard: (readonly [string, LiveNews])[] = []
  const live = helperLive(it_.helper)
  live.listen((window, news) => heard.push([window, news]))
  return { ...it_, asked, heard, live }
}
const PICTURE = { number: 1, codec: 'avc1', width: 80, height: 60, past: null }

describe('the pictures of a window', () => {
  it('come by a line of their own, bytes and all, and are taken by their number', async () => {
    const { live, shows, heard, asked } = world()
    expect(await live.watch('w1', 800)).toBe('comes')
    const bytes = new Uint8Array([10, 13, 0, 255])
    shows({ event: 'picture', window: 'w1', ...PICTURE }, bytes)
    shows({ event: 'over', window: 'w1' })
    await until(() => heard.length === 2)
    expect(heard).toEqual([
      ['w1', { kind: 'picture', picture: { ...PICTURE, bytes } }],
      ['w1', { kind: 'over' }],
    ])
    live.seen('w1', 1)
    await until(() => asked.length === 2)
    await live.unwatch('w1')
    live.seen('w1', 2)
    await live.unwatch('w1')
    expect(asked).toEqual([
      { do: 'watch', window: 'w1', pixels: 800 },
      { do: 'seen', window: 'w1', number: 1 },
      { do: 'unwatch', window: 'w1' },
    ])
  })

  it('are said to be withheld, or not to come: also where the application does not answer', async () => {
    const answers = ['withheld', 'gone', 'no-answer']
    const { live } = world(() => ({ answer: answers.shift() }))
    const said = [await live.watch('a', 1), await live.watch('b', 1), await live.watch('c', 1)]
    expect(said).toEqual(['withheld', 'gone', 'gone'])
  })

  it.each([
    ['the line of the answers', ({ starts }: ReturnType<typeof world>) => starts[0]!.destroy()],
    ['the line of the pictures', ({ films }: ReturnType<typeof world>) => films[0]!.destroy()],
    ['sense', ({ films }: ReturnType<typeof world>) => films[0]!.write('{"event": Rosebud\n')],
  ])('are over for every window once the helper loses %s', async (_name, breaks) => {
    const it_ = world()
    await it_.live.watch('w1', 800)
    await it_.live.watch('w2', 800)
    breaks(it_)
    await until(() => it_.heard.length === 2)
    expect(it_.heard).toEqual([
      ['w1', { kind: 'over' }],
      ['w2', { kind: 'over' }],
    ])
    expect(it_.helper.here).toBe(false)
  })
})
