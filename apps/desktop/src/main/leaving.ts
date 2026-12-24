type Leaving = Readonly<{ defaultPrevented: boolean; preventDefault: () => void }>
type Page = Readonly<{
  on(event: 'will-prevent-unload', heard: (event: Leaving) => void): unknown
  off(event: 'will-prevent-unload', heard: (event: Leaving) => void): unknown
}>

export type ClosingWindow = Readonly<{
  webContents: Page
  isDestroyed(): boolean
  close(): void
  once(event: 'closed', heard: () => void): unknown
  off(event: 'closed', heard: () => void): unknown
}>

export const ONLY_HERE = {
  message: '没存的改动只在这个窗口里，这台设备没有收下。窗口一关就没了。',
  buttons: ['先不关', '关掉窗口'],
}

/** The page holds its window back for as long as it has such a draft. */
export function askBeforeLeaving(page: Pick<Page, 'on'>, mayLeave: () => boolean): void {
  page.on('will-prevent-unload', event => {
    if (mayLeave()) event.preventDefault()
  })
}

/** Closes a window, and says whether it is closed: the person may have it stay. */
export function closeWindow(window: ClosingWindow | undefined): Promise<boolean> {
  if (window === undefined || window.isDestroyed()) return Promise.resolve(true)
  const { webContents } = window
  return new Promise(resolve => {
    const closed = (): void => resolve(true)
    const heldBack = (event: Leaving): void => {
      if (event.defaultPrevented) return
      window.off('closed', closed)
      webContents.off('will-prevent-unload', heldBack)
      resolve(false)
    }
    webContents.on('will-prevent-unload', heldBack)
    window.once('closed', closed)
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
