import { describe, expect, it } from 'vitest'
import { durabilityFromEnv, waitsForStorage, waitStorageReady } from '../src/serve-start.ts'

describe('serve start helpers', () => {
  it('reads a durability probe from the environment', () => {
    expect(durabilityFromEnv(undefined)).toBeUndefined()
    expect(durabilityFromEnv('')).toBeUndefined()
    expect(durabilityFromEnv('not json')).toBeUndefined()
    expect(durabilityFromEnv('null')).toBeUndefined()
    expect(durabilityFromEnv('{"unreadable":"x"}')).toEqual({ unreadable: 'x' })
  })

  it('waits for storage only in a worker with a parent channel', () => {
    expect(waitsForStorage({ OMNE_WAIT_STORAGE_IPC: '1' }, null)).toBe(false)
    expect(waitsForStorage({ OMNE_WAIT_STORAGE_IPC: '1' }, () => undefined)).toBe(true)
    expect(waitsForStorage({}, () => undefined)).toBe(false)
  })

  it('stops waiting for storage when the signal aborts', async () => {
    const controller = new AbortController()
    const stopped = waitStorageReady(controller.signal)
    controller.abort()
    expect(await stopped).toBe('stopped')
    expect(await waitStorageReady(AbortSignal.abort())).toBe('stopped')
  })
})
