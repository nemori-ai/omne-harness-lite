import { getEventListeners } from 'node:events'
import { describe, expect, it } from 'vitest'
import { Lifecycle } from '../src/lifecycle.ts'

const never = new Promise<string>(() => {})
const closed = () => 'closed'

describe('closing an instance', () => {
  it('answers a read under way at once, and does not wait for what the read waits for', async () => {
    const lifecycle = new Lifecycle()
    const read = lifecycle.read(never, closed)
    await lifecycle.close()
    expect(await read).toBe('closed')
  })

  it('waits for work that is not a read', async () => {
    const lifecycle = new Lifecycle()
    const work = Promise.withResolvers<void>()
    lifecycle.track(work.promise)
    let ended = false
    const closing = lifecycle.close().then(() => (ended = true))
    await new Promise(done => setImmediate(done))
    expect(ended).toBe(false)
    work.resolve()
    await closing
  })

  it('leaves a read that ended as it answered, with nothing left listening', async () => {
    const lifecycle = new Lifecycle()
    expect(await lifecycle.read(Promise.resolve('read'), closed)).toBe('read')
    await expect(lifecycle.read(Promise.reject(new Error('lost')), closed)).rejects.toThrow('lost')
    expect(getEventListeners(lifecycle.signal, 'abort')).toEqual([])
    await lifecycle.close()
  })
})
