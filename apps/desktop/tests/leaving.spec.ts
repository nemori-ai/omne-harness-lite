import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import {
  closeWindow,
  keepBeforeLeaving,
  quitInOrder,
  type LeavingWindow,
} from '../src/main/leaving.ts'

const settle = () => new Promise<void>(resolve => setTimeout(resolve))

/** A window as Electron closes one and loads its page anew: a page that holds it back is heard first, and whoever hears
 * may let it go. */
function windowOf(page: { holdsBack: boolean }) {
  const [window, webContents] = [new EventEmitter(), new EventEmitter()]
  const state = { isDestroyed: false, loads: 1 }
  const mayGo = (): boolean => {
    const event = {
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true
      },
    }
    if (page.holdsBack) webContents.emit('will-prevent-unload', event)
    return !page.holdsBack || event.defaultPrevented
  }
  const reload = (): void => {
    if (!mayGo()) return
    state.loads += 1
    page.holdsBack = false
    webContents.emit('did-navigate')
  }
  const given = Object.assign(window, {
    webContents: Object.assign(webContents, { reload }),
    isDestroyed: () => state.isDestroyed,
    close() {
      window.emit('close')
      if (!mayGo()) return
      state.isDestroyed = true
      window.emit('closed')
    },
  }) as unknown as LeavingWindow
  return { window: given, state }
}

function held(isKept: boolean, mayLeave: boolean) {
  const page = { holdsBack: true }
  const { window, state } = windowOf(page)
  const answers: ((isKept: boolean) => void)[] = []
  const ask = vi.fn(() => mayLeave)
  keepBeforeLeaving(window, {
    isAllKept: () => new Promise(resolve => answers.push(resolve)),
    mayLeave: ask,
  })
  const answer = async (): Promise<void> => {
    page.holdsBack = !isKept
    answers.shift()?.(isKept)
    await settle()
  }
  return { page, window, state, ask, answer, answers }
}

it('a window is closed once what was typed in it is kept, and nobody is asked', async () => {
  const { window, state, ask, answer, answers } = held(true, false)
  const closing = closeWindow(window)
  window.close()
  await settle()
  expect([state.isDestroyed, answers.length]).toEqual([false, 1])
  await answer()
  expect([await closing, state.isDestroyed, ask.mock.calls.length]).toEqual([true, true, 0])
  expect([await closeWindow(window), await closeWindow(undefined)]).toEqual([true, true])
})

it('what is not kept is asked about once: the window stays, or goes with it', async () => {
  const stays = held(false, false)
  const closing = closeWindow(stays.window)
  await stays.answer()
  expect([await closing, stays.state.isDestroyed]).toEqual([false, false])
  stays.ask.mockReturnValue(true)
  const again = closeWindow(stays.window)
  await stays.answer()
  expect([await again, stays.state.isDestroyed, stays.ask.mock.calls.length]).toEqual([
    true,
    true,
    2,
  ])
})

it('a page is loaded anew by the same rule, and what is typed after that is asked about again', async () => {
  const kept = held(true, false)
  kept.window.webContents.reload()
  await kept.answer()
  expect([kept.state, kept.ask.mock.calls.length]).toEqual([{ isDestroyed: false, loads: 2 }, 0])
  const { page, window, state, ask, answer } = held(false, true)
  window.webContents.reload()
  await answer()
  expect([state.loads, ask.mock.calls.length]).toEqual([2, 1])
  ask.mockReturnValue(false)
  page.holdsBack = true
  window.webContents.reload()
  await answer()
  expect([state.loads, ask.mock.calls.length]).toEqual([2, 2])
})

it('closing a window that waits to load anew closes it, and a page that cannot answer has the person asked', async () => {
  const { window, state, answer } = held(true, false)
  window.webContents.reload()
  window.close()
  await answer()
  expect(state).toEqual({ isDestroyed: true, loads: 1 })
  const silent = windowOf({ holdsBack: true })
  const ask = vi.fn(() => true)
  keepBeforeLeaving(silent.window, {
    isAllKept: () => Promise.reject(new Error('gone')),
    mayLeave: ask,
  })
  expect(await closeWindow(silent.window)).toBe(true)
  expect(ask).toHaveBeenCalledTimes(1)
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
