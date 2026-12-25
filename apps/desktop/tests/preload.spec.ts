import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PLACE_IPC, SERVER_HERE } from '../src/shared/place-bridge.ts'
import { CONNECTION_IPC, VISUAL_IPC, type OmneDesktopBridge } from '../src/shared/desktop-bridge.ts'

const wire = vi.hoisted(() => ({
  sendSync: vi.fn<() => unknown>(() => ({ record: null, pending: false })),
  expose: vi.fn<(key: string, bridge: OmneDesktopBridge) => void>(),
  invoke: vi.fn<(channel: string, payload?: unknown) => Promise<unknown>>(),
  on: vi.fn<(channel: string, listener: (event: unknown, value: unknown) => void) => void>(),
}))
vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: wire.expose },
  ipcRenderer: wire,
  webUtils: { getPathForFile: (file: File) => file.name },
}))

async function load(): Promise<OmneDesktopBridge['visual']> {
  await import('../src/preload/preload.ts')
  expect(wire.expose).toHaveBeenCalledOnce()
  const [key, bridge] = wire.expose.mock.calls[0]!
  expect(key).toBe('omneDesktop')
  expect(Object.keys(bridge).sort()).toEqual([
    'connection',
    'printPreview',
    'save',
    'visual',
    'webPreview',
  ])
  return bridge.visual
}

const isMainFrameDescriptor = Object.getOwnPropertyDescriptor(process, 'isMainFrame')
beforeEach(() => {
  Object.defineProperty(process, 'isMainFrame', { configurable: true, value: true })
  vi.resetModules()
  vi.clearAllMocks()
})
afterEach(() => {
  if (isMainFrameDescriptor) Object.defineProperty(process, 'isMainFrame', isMainFrameDescriptor)
  else Reflect.deleteProperty(process, 'isMainFrame')
})

it('does not expose the bridge or read the mirror in a sub-frame', async () => {
  Object.defineProperty(process, 'isMainFrame', { configurable: true, value: false })
  await import('../src/preload/preload.ts')
  expect(wire.sendSync).not.toHaveBeenCalled()
  expect(wire.expose).not.toHaveBeenCalled()
})

it('samples once for prepaint, reads live pending state and classifies the application-level push', async () => {
  const visual = await load()
  expect(visual.seed).toEqual({ record: null, pending: false })
  expect(wire.sendSync).toHaveBeenCalledExactlyOnceWith(VISUAL_IPC.read)
  wire.sendSync.mockReturnValueOnce({ record: 'live', pending: true })
  expect(visual.read()).toEqual({ record: 'live', pending: true })
  wire.invoke
    .mockResolvedValueOnce('ok')
    .mockResolvedValueOnce('failed')
    .mockRejectedValueOnce(new Error('IPC'))
    .mockResolvedValueOnce(null)
  for (const expected of ['ok', 'failed', 'unavailable', 'unavailable'])
    expect(await visual.push('raw')).toBe(expected)
  expect(wire.invoke.mock.calls).toEqual(Array.from({ length: 4 }, () => [VISUAL_IPC.push, 'raw']))
})

it('survives an unavailable seed and distinguishes a denied read from an empty mirror', async () => {
  wire.sendSync
    .mockImplementationOnce(() => {
      throw new Error('unavailable')
    })
    .mockReturnValueOnce(null)
  const visual = await load()
  expect(visual.seed).toBeNull()
  expect(() => visual.read()).toThrow('visual mirror unavailable')
  expect(visual.read()).toEqual({ record: null, pending: false })
})

it('asks whether the connection is given up on the first subscription only, then follows what the main process tells', async () => {
  await load()
  const connection = wire.expose.mock.calls[0]![1].connection!
  expect(wire.invoke).not.toHaveBeenCalled()
  let told = 0
  wire.invoke.mockResolvedValueOnce(true)
  const stop = connection.subscribe(() => void (told += 1))
  connection.subscribe(() => undefined)
  await Promise.resolve()
  await Promise.resolve()
  expect(wire.invoke.mock.calls).toEqual([[CONNECTION_IPC.read]])
  expect([connection.current(), told]).toEqual([true, 1])
  const [channel, changed] = wire.on.mock.calls[0]!
  expect(channel).toBe(CONNECTION_IPC.changed)
  changed({}, true)
  expect(told).toBe(1)
  changed({}, false)
  expect([connection.current(), told]).toEqual([false, 2])
  stop()
  changed({}, true)
  expect(told).toBe(2)
})

it('finds a directory of this machine only when the server runs here: chosen, none chosen, or no answer', async () => {
  process.argv.push(SERVER_HERE)
  try {
    await import('../src/preload/preload.ts')
  } finally {
    process.argv.pop()
  }
  const { place } = wire.expose.mock.calls[0]![1]
  wire.invoke
    .mockResolvedValueOnce('/srv/app')
    .mockResolvedValueOnce(null)
    .mockRejectedValueOnce(new Error('IPC'))
  for (const expected of ['/srv/app', null, null])
    expect(await place!.pickDirectory()).toBe(expected)
  expect(wire.invoke.mock.calls).toEqual(Array.from({ length: 3 }, () => [PLACE_IPC.pickDirectory]))
  expect(place!.pathOf({ name: '/srv/app/a.ts' } as File)).toBe('/srv/app/a.ts')
  expect(place!.pathOf({ name: '' } as File)).toBeNull()
})
