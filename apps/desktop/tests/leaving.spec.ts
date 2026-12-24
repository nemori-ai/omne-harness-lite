import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import {
  askBeforeLeaving,
  closeWindow,
  quitInOrder,
  type ClosingWindow,
} from '../src/main/leaving.ts'

const settle = () => new Promise<void>(resolve => setTimeout(resolve))

/** A window as Electron closes one: a page that holds it back is heard first, and whoever hears may let it go. */
function windowOf(page: { holdsBack: boolean }) {
  const [window, webContents] = [new EventEmitter(), new EventEmitter()]
  let isDestroyed = false
  return Object.assign(window, {
    webContents,
    isDestroyed: () => isDestroyed,
    close() {
      const event = {
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true
        },
      }
      if (page.holdsBack) webContents.emit('will-prevent-unload', event)
      if (page.holdsBack && !event.defaultPrevented) return
      isDestroyed = true
      window.emit('closed')
    },
  }) as unknown as ClosingWindow
}

it('a window whose page holds it back is closed only when the person says so, and is not asked for otherwise', async () => {
  const page = { holdsBack: true }
  const window = windowOf(page)
  const ask = vi.fn(() => false)
  askBeforeLeaving(window.webContents, ask)
  expect(await closeWindow(window)).toBe(false)
  expect([window.isDestroyed(), ask.mock.calls.length]).toEqual([false, 1])
  ask.mockReturnValue(true)
  expect(await closeWindow(window)).toBe(true)
  expect(ask).toHaveBeenCalledTimes(2)
  expect([await closeWindow(window), await closeWindow(undefined)]).toEqual([true, true])
  page.holdsBack = false
  const other = windowOf(page)
  askBeforeLeaving(other.webContents, ask)
  expect(await closeWindow(other)).toBe(true)
  expect(ask).toHaveBeenCalledTimes(2)
})

it('quitting puts nothing away while the window stays, and can be asked for again', async () => {
  const done: string[] = []
  let mayClose = false
  const beforeQuit = quitInOrder({
    close: async () => (done.push('close'), mayClose),
    putAway: async () => void done.push('put away'),
    quit: () => void done.push('quit'),
  })
  const event = () => ({ preventDefault: vi.fn() })
  const first = event()
  beforeQuit(first)
  expect(first.preventDefault).toHaveBeenCalled()
  await settle()
  expect(done).toEqual(['close'])
  mayClose = true
  beforeQuit(event())
  const meanwhile = event()
  beforeQuit(meanwhile)
  expect(meanwhile.preventDefault).toHaveBeenCalled()
  await settle()
  expect(done).toEqual(['close', 'close', 'put away', 'quit'])
  const last = event()
  beforeQuit(last)
  expect(last.preventDefault).not.toHaveBeenCalled()
})
