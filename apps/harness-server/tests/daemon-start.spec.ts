import { describe, expect, it, vi } from 'vitest'
import type { Child } from '../src/daemon-children.ts'
import { notUp, type StartCast } from '../src/daemon.ts'
import type { ChildName } from '../src/workers.ts'

const storage: ChildName = { role: 'storage' }
const first: ChildName = { role: 'worker', slot: 1 }

function childOf(name: ChildName, connected = true): Child {
  const process = {
    connected,
    pid: 1,
    send: vi.fn(),
  } as unknown as Child['process']
  return {
    ...name,
    pid: 1,
    process,
    shutdown: Promise.resolve(undefined),
    exited: Promise.resolve(),
  }
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>(done => {
    resolve = done
  })
  return { promise, resolve }
}

function castOf(children: StartCast['children']) {
  const ready = vi.fn()
  const cast: StartCast = { children, storage, slots: [first], liveness: { ready } }
  return { cast, ready }
}

describe('notUp', () => {
  it('starts storage and the first worker concurrently, then tells the worker', async () => {
    const storageStart = deferred<Child | undefined>()
    const firstStart = deferred<Child | undefined>()
    const worker = childOf(first)
    const start = vi.fn((name: ChildName) =>
      name.role === 'storage' ? storageStart.promise : firstStart.promise,
    )
    const { cast, ready } = castOf({ start, of: () => worker })
    const stopped = notUp(cast, new AbortController().signal)
    expect(start).toHaveBeenCalledWith(storage)
    expect(start).toHaveBeenCalledWith(first, { OMNE_WAIT_STORAGE_IPC: '1' })
    storageStart.resolve(childOf(storage))
    await vi.waitFor(() =>
      expect(worker.process.send).toHaveBeenCalledWith({ control: 'storage-ready' }),
    )
    firstStart.resolve(worker)
    expect(await stopped).toBe('up')
    expect(ready).toHaveBeenCalledWith(1)
  })

  it('does not tell a worker whose process is not connected', async () => {
    const worker = childOf(first, false)
    const start = vi.fn(async (name: ChildName) =>
      name.role === 'storage' ? childOf(storage) : worker,
    )
    const { cast } = castOf({ start, of: () => worker })
    expect(await notUp(cast, new AbortController().signal)).toBe('up')
    expect(worker.process.send).not.toHaveBeenCalled()
  })

  it('reports which child did not come up', async () => {
    const noStorage = castOf({ start: async () => undefined, of: () => undefined })
    expect(await notUp(noStorage.cast, new AbortController().signal)).toEqual({
      failed: 'the storage service',
    })
    const noWorker = castOf({
      start: async (name: ChildName) => (name.role === 'storage' ? childOf(storage) : undefined),
      of: () => undefined,
    })
    expect(await notUp(noWorker.cast, new AbortController().signal)).toEqual({ failed: 'a worker' })
    const missingWorker = castOf({
      start: async (name: ChildName) =>
        name.role === 'storage' ? childOf(storage) : childOf(first),
      of: () => undefined,
    })
    expect(await notUp(missingWorker.cast, new AbortController().signal)).toEqual({
      failed: 'a worker',
    })
  })

  it('stops while waiting for either child', async () => {
    const pending = deferred<Child | undefined>()
    const storageStop = new AbortController()
    const duringStorage = castOf({ start: () => pending.promise, of: () => undefined })
    const stopStorage = notUp(duringStorage.cast, storageStop.signal)
    storageStop.abort()
    expect(await stopStorage).toBe('stopped')

    const workerPending = deferred<Child | undefined>()
    const workerStop = new AbortController()
    const worker = childOf(first)
    const duringWorker = castOf({
      start: (name: ChildName) =>
        name.role === 'storage' ? Promise.resolve(childOf(storage)) : workerPending.promise,
      of: () => worker,
    })
    const stopWorker = notUp(duringWorker.cast, workerStop.signal)
    await vi.waitFor(() => expect(worker.process.send).toHaveBeenCalled())
    workerStop.abort()
    expect(await stopWorker).toBe('stopped')
  })
})
