import { getEventListeners } from 'node:events'
import { describe, expect, it } from 'vitest'
import { orElse } from '../src/or-else.ts'

describe('orElse', () => {
  it('gives what the work comes to, and leaves nothing on the signal however often it is asked', async () => {
    const host = new AbortController()
    for (let at = 0; at < 20; at += 1)
      expect(await orElse(Promise.resolve(at), host.signal, 'gone')).toBe(at)
    await expect(orElse(Promise.reject(new Error('no')), host.signal, 'gone')).rejects.toThrow('no')
    expect(getEventListeners(host.signal, 'abort')).toHaveLength(0)
  })

  it('gives what stands for a host that left, before the work and in the middle of it', async () => {
    const host = new AbortController()
    const waiting = orElse(new Promise(() => {}), host.signal, 'gone')
    host.abort()
    expect(await waiting).toBe('gone')
    expect(await orElse(new Promise(() => {}), host.signal, 'gone')).toBe('gone')
  })
})
