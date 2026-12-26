import { describe, expect, it } from 'vitest'
import { Heard } from '../src/index.ts'

function streams(frames: number) {
  let observed = 0
  const open = async function* () {
    observed += 1
    for (let frame = 0; frame < frames; frame += 1) yield { kind: 'changed' }
  }
  return { open, observed: () => observed }
}

function scheduler() {
  const due: { delayMs: number; run: () => void; cancelled: boolean }[] = []
  const schedule = (delayMs: number, run: () => void) => {
    const entry = { delayMs, run, cancelled: false }
    due.push(entry)
    return () => {
      entry.cancelled = true
    }
  }
  return { due, schedule }
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0))

describe('what is said to have changed', () => {
  it('reads again at each frame and watches again after the stream ends while someone holds it', async () => {
    const server = streams(2)
    const clock = scheduler()
    const watch = new Heard(server.open, clock.schedule)
    let heard = 0
    watch.subscribe(() => {
      heard += 1
    })
    watch.retain()
    await settle()
    expect(watch.getTimes()).toBe(2)
    expect(heard).toBe(2)
    expect(clock.due.map(entry => entry.delayMs)).toEqual([5_000])
    clock.due[0]!.run()
    await settle()
    expect(server.observed()).toBe(2)
  })

  it('does not watch again once nobody holds it', async () => {
    const server = streams(0)
    const clock = scheduler()
    const watch = new Heard(server.open, clock.schedule)
    const release = watch.retain()
    await settle()
    expect(clock.due).toHaveLength(1)
    release()
    expect(clock.due[0]!.cancelled).toBe(true)
    clock.due[0]!.run()
    await settle()
    expect(server.observed()).toBe(1)
  })
})
