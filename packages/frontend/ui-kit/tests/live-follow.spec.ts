import { describe, expect, it } from 'vitest'
import { Follow, type LiveLink } from '../src/index.ts'

type End = Readonly<{ kind: string; outcome?: string }>
const settle = () => new Promise(resolve => setTimeout(resolve, 0))

function world() {
  const opened: {
    room: string
    signal: AbortSignal
    say: (frame: number) => void
    end: (end: End | Error) => void
  }[] = []
  const heard: number[] = []
  const links: LiveLink[] = []
  const due: (() => void)[] = []
  const waits: number[] = []
  let fresh = 0
  const follow = new Follow<string, number>(
    {
      open(room, signal) {
        let give: (next: IteratorResult<number, End>) => void = () => undefined
        let fail: (error: Error) => void = () => undefined
        opened.push({
          room,
          signal,
          say: value => give({ done: false, value }),
          end: end => (end instanceof Error ? fail(end) : give({ done: true, value: end })),
        })
        return { next: () => new Promise((resolve, reject) => ([give, fail] = [resolve, reject])) }
      },
      hear: frame => heard.push(frame),
      link: link => links.push(link),
      fresh: () => (fresh += 1),
    },
    (ms, run) => {
      waits.push(ms)
      due.push(run)
      return () => void due.splice(due.indexOf(run), 1)
    },
  )
  return { opened, heard, links, due, waits, follow, fresh: () => fresh }
}

describe('a stream that is followed', () => {
  it.each<[End | Error, LiveLink, number]>([
    [{ kind: 'ended' }, 'closed', 0],
    [{ kind: 'refused', outcome: 'denied' }, 'refused', 0],
    [{ kind: 'refused', outcome: 'basis-unavailable' }, 'away', 1],
    [{ kind: 'broken' }, 'away', 1],
    [new Error('gone'), 'away', 1],
  ])(
    'which came to %o is %s, and is opened again where it may come back',
    async (end, link, again) => {
      const { opened, heard, links, due, follow } = world()
      follow.look('here')
      opened[0]!.say(7)
      await settle()
      opened[0]!.end(end)
      await settle()
      expect([heard, links, due.length]).toEqual([[7], [link], again])
      due[0]?.()
      expect(opened).toHaveLength(1 + again)
    },
  )

  it('goes on in another room alone, and what the one before still says is not heard', async () => {
    const { opened, heard, links, follow, fresh } = world()
    follow.look('here')
    follow.look('there')
    expect(opened.map(({ room, signal }) => [room, signal.aborted])).toEqual([
      ['here', true],
      ['there', false],
    ])
    opened[0]!.say(1)
    opened[1]!.say(2)
    await settle()
    follow.leave()
    opened[1]!.say(3)
    await settle()
    expect([heard, links, fresh()]).toEqual([[2], [], 3])
    follow.again()
    expect(opened).toHaveLength(2)
  })

  it('is opened ever more seldom while nothing comes, and soon again after a frame or in another room', async () => {
    const { opened, due, waits, follow } = world()
    const away = async (frames = 0) => {
      if (frames > 0) opened.at(-1)!.say(1)
      await settle()
      opened.at(-1)!.end({ kind: 'refused', outcome: 'basis-unavailable' })
      await settle()
    }
    follow.look('here')
    for (let asked = 0; asked < 6; asked += 1) {
      await away()
      due.shift()!()
    }
    await away(1)
    due.shift()!()
    await away()
    follow.look('there')
    await away()
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 1_000, 2_000, 1_000])
  })
})
