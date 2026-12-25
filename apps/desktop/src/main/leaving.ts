type Leaving = Readonly<{ defaultPrevented: boolean; preventDefault: () => void }>
type Page = Readonly<{
  on(event: 'will-prevent-unload', heard: (event: Leaving) => void): unknown
  on(event: 'did-navigate', heard: () => void): unknown
  reload(): void
}>

export type LeavingWindow = Readonly<{
  webContents: Page
  isDestroyed(): boolean
  close(): void
  on(event: 'close', heard: () => void): unknown
  once(event: 'closed', heard: () => void): unknown
}>

export const ONLY_HERE = {
  message: '没存的改动只在这个窗口里，这台设备没有收下。窗口一关就没了。',
  buttons: ['先不关', '关掉窗口'],
}

type Asked = Readonly<{
  /** Whether what was typed in the page is kept outside it by now. It takes as long as that takes to tell. */
  isAllKept: () => Promise<boolean>
  mayLeave: () => boolean
}>

const stays = new WeakMap<LeavingWindow, () => void>()

/** The window is closed, or its page loaded anew, only once what was typed there is kept or the person lets it go. */
export function keepBeforeLeaving(window: LeavingWindow, { isAllKept, mayLeave }: Asked): void {
  const { webContents: page } = window
  let isClosing = false
  let isWaiting = false
  let isLetGo = false
  const goOn = (isKept: boolean): void => {
    const leave = isClosing ? () => window.close() : () => page.reload()
    isWaiting = false
    isClosing = false
    if (window.isDestroyed()) return
    isLetGo = !isKept && mayLeave()
    if (isKept || isLetGo) leave()
    else stays.get(window)?.()
  }
  window.on('close', () => {
    isClosing = true
  })
  page.on('did-navigate', () => {
    isLetGo = false
  })
  page.on('will-prevent-unload', event => {
    if (isLetGo) return event.preventDefault()
    if (isWaiting) return
    isWaiting = true
    void isAllKept().then(goOn, () => goOn(false))
  })
}

/** Closes a window, and says whether it is closed: the person may have it stay. */
export function closeWindow(window: LeavingWindow | undefined): Promise<boolean> {
  if (window === undefined || window.isDestroyed()) return Promise.resolve(true)
  return new Promise(resolve => {
    stays.set(window, () => resolve(false))
    window.once('closed', () => resolve(true))
    window.close()
  })
}

type Quitting = Readonly<{
  /** Answers false when the app is to stay. */
  close: () => Promise<boolean>
  putAway: () => Promise<unknown>
  quit: () => void
}>

/** Quits once its window is closed and everything is put away. While its window stays, nothing is put away. */
export function quitInOrder({ close, putAway, quit }: Quitting) {
  let stage: 'open' | 'closing' | 'put-away' = 'open'
  const goOn = async (): Promise<void> => {
    stage = 'closing'
    if (!(await close())) {
      stage = 'open'
      return
    }
    await putAway().catch(() => undefined)
    stage = 'put-away'
    quit()
  }
  return (event: Pick<Leaving, 'preventDefault'>): void => {
    if (stage === 'put-away') return
    event.preventDefault()
    if (stage === 'open') void goOn()
  }
}
