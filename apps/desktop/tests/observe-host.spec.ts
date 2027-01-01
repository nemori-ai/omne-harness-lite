import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ScreenWindow, WindowBackend } from '@omne-harness/screen'

type Opened = { url: string; drawn: string; destroyed: boolean }
const electron = vi.hoisted(() => ({ opened: [] as Opened[] }))

vi.mock('electron', () => {
  class BrowserWindow {
    private readonly here: Opened = { url: '', drawn: '', destroyed: false }
    readonly webContents = {
      executeJavaScript: (call: string) => Promise.resolve((this.here.drawn = call)),
    }
    constructor() {
      electron.opened.push(this.here)
    }
    loadURL(url: string) {
      this.here.url = url
      return Promise.resolve()
    }
    isDestroyed = () => this.here.destroyed
    destroy = () => void (this.here.destroyed = true)
    once = () => undefined
    setAlwaysOnTop = () => undefined
    setVisibleOnAllWorkspaces = () => undefined
    setIgnoreMouseEvents = () => undefined
  }
  return {
    BrowserWindow,
    app: { name: 'omne' },
    globalShortcut: {
      isRegistered: () => false,
      register: () => true,
      unregister: () => undefined,
    },
    screen: {
      getAllDisplays: () => [
        { bounds: { x: 0, y: 0, width: 800, height: 600 } },
        { bounds: { x: 800, y: 0, width: 800, height: 600 } },
      ],
      on: () => undefined,
    },
    systemPreferences: {},
  }
})

vi.mock('../src/main/window.ts', () => ({
  harden: () => undefined,
  windowOptions: () => ({ webPreferences: {} }),
}))

const { observeHost, OBSERVE_HOST } = await import('../src/main/observe-host.ts')
const { deviceObserve, DEVICE_OBSERVE } = await import('../src/main/device-observe.ts')

const EDITOR: ScreenWindow = {
  id: 'w1',
  pid: 42,
  app: 'Editor',
  title: 'notes.txt',
  bounds: { x: 100, y: 100, width: 400, height: 200 },
}

beforeEach(() => void electron.opened.splice(0))

/** The device and the host as the application joins them, over a desk with one window. */
async function desk() {
  const desks: ScreenWindow[][] = [[EDITOR]]
  const backend = {
    list: async () => (desks.length > 1 ? desks.shift() : desks[0]),
  } as unknown as WindowBackend
  const host = observeHost(async () => backend, 7)
  const device = deviceObserve({
    permission: () => 'granted',
    windows: async () => backend,
    ...host.deps,
    cursor: () => ({ x: 0, y: 0 }),
    token: () => 'token',
    ownPid: 7,
    now: () => 0,
    every: () => () => undefined,
  })
  const ask = async (what: string, body: object = {}) => {
    const request = new Request(`omne://app${DEVICE_OBSERVE}/${what}`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
    return (await device.route(request))?.json() as Promise<{ lend?: string }>
  }
  await ask('token')
  const { lend } = await ask('watch?as=token', { why: 'to see' })
  const told = (what: string, body: object) => {
    const ticket = new URL(electron.opened.at(0)?.url ?? '').searchParams.get('ticket')
    const url = `omne://app${OBSERVE_HOST}/${what}?ticket=${String(ticket)}`
    return host.route(new Request(url, { method: 'POST', body: JSON.stringify(body) }))
  }
  return {
    host,
    /** The person clicks the editor; the device has yet to look where it is now. */
    picks: () => told('click', { x: 150, y: 150 }),
    letGo: () => ask(`release?as=token&lend=${String(lend)}`),
    /** The editor is there for the click, and gone when the device looks again. */
    editorCloses: () => void desks.push([]),
  }
}

const standing = () => electron.opened.filter(each => !each.destroyed).length

describe('the layers from the pick to the mark', () => {
  it('stay the ones the person picked on: the mark is drawn on them, and none is loaded anew', async () => {
    const t = await desk()
    expect(electron.opened).toHaveLength(2)
    await t.picks()
    await vi.waitFor(() => expect(electron.opened.at(-2)?.drawn).toContain('"look":"watching"'))
    expect(electron.opened).toHaveLength(2)
    expect(standing()).toBe(2)
    await t.letGo()
    expect(standing()).toBe(0)
  })

  it('go once the window chosen turned out to be gone: no mark comes', async () => {
    const t = await desk()
    t.editorCloses()
    await t.picks()
    await vi.waitFor(() => expect(standing()).toBe(0))
    expect(electron.opened).toHaveLength(2)
  })

  it('go when the page lets go before the mark is up', async () => {
    const t = await desk()
    await t.picks()
    await t.letGo()
    await vi.waitFor(() => expect(standing()).toBe(0))
    expect(electron.opened).toHaveLength(2)
  })

  it('go with the host', async () => {
    const t = await desk()
    await t.picks()
    t.host.close()
    expect(standing()).toBe(0)
  })
})
