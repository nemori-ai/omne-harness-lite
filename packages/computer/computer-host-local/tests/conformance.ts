import type { DesktopEyes, SeenElement } from '@omne-harness/computer'
import { expect, it } from 'vitest'

/** What eyes of any kind are opened on: one running application with one window, that holds `words`. */
export type Shown = Readonly<{
  eyes: DesktopEyes
  key: string
  words: string
  /** Shuts the window and shows another like it, in the same run. */
  reopen(): Promise<void>
}>

/** What `Desktop` relies on, held by the scripted eyes its own cases use and by the ones that look at this machine. */
export function keepsToThePort(shown: () => Promise<Shown>): void {
  const opened = async () => {
    const world = await shown()
    const { eyes, key } = world
    const run = (await eyes.apps()).find(({ app }) => app.key === key)?.run
    const windows = await eyes.windows(run!)
    if (typeof windows === 'string') throw new Error(windows)
    return { ...world, run: run!, window: windows[0]!.id }
  }
  const elementsOf = async (eyes: DesktopEyes, window: string, under: string | null = null) => {
    const look = await eyes.look(window, under)
    if (look.kind !== 'seen') throw new Error(look.kind)
    return look.elements
  }
  const holding = (words: string) => (element: SeenElement) =>
    [element.name, element.value].includes(words)

  it('names a window and an element the same from one look to the next', async () => {
    const { eyes, run, window, words } = await opened()
    expect(await eyes.windows(run)).toMatchObject([{ id: window }])
    const first = (await elementsOf(eyes, window)).find(holding(words))
    expect(first).toBeDefined()
    expect((await elementsOf(eyes, window)).find(holding(words))?.id).toBe(first!.id)
    expect(await elementsOf(eyes, window, first!.id)).toMatchObject([{ id: first!.id, depth: 0 }])
  })

  it('answers that it is gone for a run, a window and an element there never were', async () => {
    const { eyes, window } = await opened()
    expect(await eyes.windows('1-1')).toBe('gone')
    expect(await eyes.look('none', null)).toEqual({ kind: 'gone' })
    expect(await eyes.look(window, 'none')).toEqual({ kind: 'gone' })
    expect(await eyes.picture('none', null, 100)).toBe('gone')
    expect(await eyes.picture(window, 'none', 100)).toBe('gone')
  })

  it('tells no site of a window without a page', async () => {
    const { eyes, window } = await opened()
    expect(await eyes.site(window)).toBeNull()
  })

  it('gives a picture no longer than was asked for', async () => {
    const { eyes, window } = await opened()
    const picture = await eyes.picture(window, null, 200)
    if (typeof picture === 'string') throw new Error(picture)
    expect(Math.max(picture.image.width, picture.image.height)).toBe(200)
    expect(picture.image.bytes.length).toBeGreaterThan(0)
  })

  it('takes a window that was shut and one opened after it for two, though nothing tells them apart', async () => {
    const { eyes, run, window, reopen } = await opened()
    const [element] = await elementsOf(eyes, window)
    await reopen()
    expect(await eyes.look(window, null)).toEqual({ kind: 'gone' })
    expect(await eyes.look(window, element!.id)).toEqual({ kind: 'gone' })
    expect(await eyes.picture(window, null, 100)).toBe('gone')
    const windows = await eyes.windows(run)
    expect(windows).toHaveLength(1)
    expect(windows).not.toMatchObject([{ id: window }])
  })
}
