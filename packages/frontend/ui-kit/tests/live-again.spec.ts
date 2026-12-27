import { expect, it } from 'vitest'
import { Heard } from '../src/index.ts'

const ACTS = ['hold', 'let go', 'frame', 'end', 'due', 'now'] as const
type Act = (typeof ACTS)[number]
const STEPS = 5

const settle = async () => {
  for (let turn = 0; turn < 8; turn += 1) await Promise.resolve()
}

/** Every stream that was opened and not ended, and every wait that was neither over nor called off. */
function world() {
  const live = new Set<{ next: (step: IteratorResult<number>) => void }>()
  const waits = new Set<{ ms: number; run: () => void }>()
  const open = (signal: AbortSignal): AsyncIterable<number> => ({
    [Symbol.asyncIterator]() {
      const stream = { next: (_step: IteratorResult<number>) => {} }
      live.add(stream)
      const end = () => {
        live.delete(stream)
        stream.next({ done: true, value: undefined })
      }
      signal.addEventListener('abort', end)
      return { next: () => new Promise(resolve => (stream.next = resolve)) }
    },
  })
  const heard = new Heard(open, (ms, run) => {
    const wait = { ms, run }
    waits.add(wait)
    return () => waits.delete(wait)
  })
  return { live, waits, heard }
}

async function follow(acts: readonly Act[]): Promise<string | undefined> {
  const { live, waits, heard } = world()
  const held: (() => void)[] = []
  let quiet = 0
  for (const act of acts) {
    const [stream] = live
    const [wait] = waits
    if (act === 'hold') held.push(heard.retain())
    if (act === 'let go') held.pop()?.()
    if (act === 'now') heard.now()
    if (act === 'frame' && stream) stream.next({ done: false, value: 1 })
    if (act === 'end' && stream) {
      live.delete(stream)
      stream.next({ done: true, value: undefined })
      quiet += 1
    }
    if (act === 'due' && wait) {
      waits.delete(wait)
      wait.run()
    }
    if (held.length === 0 || act === 'now' || (act === 'frame' && stream)) quiet = 0
    await settle()
    if (live.size + waits.size !== (held.length > 0 ? 1 : 0)) return 'not watched once'
    const [waiting] = waits
    if (waiting && waiting.ms !== Math.min(5_000 * 2 ** (quiet - 1), 30_000)) return 'waits wrong'
  }
  for (const release of held) release()
  await settle()
  return live.size + waits.size === 0 ? undefined : 'left behind'
}

it('is watched once while somebody holds it and not at all when nobody does, in every order of events', async () => {
  let all: Act[][] = [[]]
  for (let step = 0; step < STEPS; step += 1)
    all = all.flatMap(acts => ACTS.map(act => [...acts, act]))
  const wrong: string[] = []
  for (const acts of all) {
    const what = await follow(acts)
    if (what !== undefined) wrong.push(`${what}: ${acts.join(', ')}`)
  }
  expect(all).toHaveLength(ACTS.length ** STEPS)
  expect(wrong).toEqual([])
})
