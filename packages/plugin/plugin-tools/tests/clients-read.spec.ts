// The clients may be read from another process: a call reads them once, and a read that fails is no basis.
import { describe, expect, it } from 'vitest'
import { desktop, registryOf, serverParts, sighted, type World } from './world.ts'

const world = (): World => ({
  server: registryOf(...serverParts()),
  clients: [desktop()],
  scope: ['t1'],
})

describe('the clients of a call, read where they report', () => {
  it('answers from clients read later as it does from clients read at once, and reads them once', async () => {
    const now = await sighted(world()).text('tree', { side: 'client' })
    let reads = 0
    const later = sighted(world(), '7c1f', {
      clients: async () => {
        reads += 1
        await new Promise(done => setTimeout(done, 1))
        return [desktop()]
      },
    })
    expect(await later.text('tree', { side: 'client' })).toEqual(now)
    expect(reads).toBe(1)
  })

  it('says the clients cannot be read when the read fails, as it does for unavailable, never that none is connected', async () => {
    const blind = await sighted({ ...world(), clients: 'unavailable' }).failure('show', {
      name: 'canvas.x',
    })
    const failing = sighted(world(), '7c1f', {
      clients: () => Promise.reject(new Error('the holder cannot be asked')),
    })
    expect(await failing.failure('show', { name: 'canvas.x' })).toEqual(blind)
  })
})
