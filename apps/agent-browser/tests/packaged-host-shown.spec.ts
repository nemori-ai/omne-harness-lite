// @module-tag slow
// Slow, and shown on the screen for a moment: run once with OMNE_BROWSER_FLASH=1 after telling the person.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LaunchedHost, packagedHost } from './support/host.ts'
import {
  appType,
  frontPid,
  keepingPasteboard,
  pasteboardCount,
  pasteboardIsPlainText,
  setPasteboardText,
  windowsOf,
} from './support/seat.ts'
import { type Site, serveIdp, serveSite } from './support/site.ts'

const flash = process.platform === 'darwin' && process.env['OMNE_BROWSER_FLASH'] === '1'
let site: Site
let host: LaunchedHost
beforeEach(async ({ skip }) => {
  skip(!flash, 'shows on the screen: run once with OMNE_BROWSER_FLASH=1 after telling the person')
  site = await serveSite()
  host = new LaunchedHost(packagedHost().executable)
  await host.ready
}, 60_000)
afterEach(async () => {
  if (!flash) return
  await Promise.all([host.stop(), site.close()])
})
const inFive = { timeout: 5_000, interval: 20 }

describe('a window shown on command', () => {
  it('is in front and the person can paste into it; once hidden the front goes back and the page is sealed again', async ({
    skip,
  }) => {
    skip(!pasteboardIsPlainText(), 'the pasteboard holds more than plain text: it is not touched')
    const before = frontPid()
    const pid = host.child.pid!
    const tab = await host.open('person')
    await tab.go(`${site.origin}/input`)
    const pasted = async () => {
      const field = (await tab.page('tree')).find(node => node.role === 'textbox')!
      await tab.page('take', field.node)
      await tab.page('empty')
      await host.ask({ do: 'input', target: tab.target, act: 'key', key: 'Meta+v' })
      await new Promise(resolve => setTimeout(resolve, 200))
      return (await tab.page('tree')).find(node => node.node === field.node)?.value
    }
    await keepingPasteboard(async () => {
      setPasteboardText('from the person')
      const count = pasteboardCount()
      expect(await pasted()).toBe('')
      expect(await host.ask({ do: 'show', target: tab.target })).toEqual({
        to: 'show',
        shown: true,
      })
      await vi.waitFor(() => expect(frontPid()).toBe(String(pid)), inFive)
      expect(windowsOf(pid)).toBe(1)
      expect(appType(pid)).toBe('UIElement')
      expect(await host.ask({ do: 'seat' })).toMatchObject({ visible: 0 })
      expect(await pasted()).toBe('from the person')

      expect(await host.ask({ do: 'hide', target: tab.target })).toEqual({ to: 'hide' })
      await vi.waitFor(() => expect(frontPid()).toBe(before), inFive)
      expect(windowsOf(pid)).toBe(0)
      expect(await pasted()).toBe('')
      expect(pasteboardCount()).toBe(count)
    })
    expect(host.events.filter(each => each.event === 'trip')).toEqual([])
    expect(host.child.exitCode).toBe(null)
  })

  it('lets an OAuth popup sign the person in: the popup opens on the provider, its callback reaches the opener and closes it', async () => {
    const idp = await serveIdp()
    try {
      const pid = host.child.pid!
      const tab = await host.open('person')
      await tab.go(`${site.origin}/oauth?idp=${encodeURIComponent(idp.origin)}`)
      await host.ask({ do: 'show', target: tab.target })
      expect(windowsOf(pid)).toBe(1)
      await tab.click('Sign in with IdP')
      // The provider's page answers by itself, as a person who is already signed in there would see.
      await vi.waitFor(() => expect(windowsOf(pid)).toBe(2), inFive)
      await vi.waitFor(async () => expect(await tab.title()).toBe('signed in'), inFive)
      await vi.waitFor(() => expect(windowsOf(pid)).toBe(1), inFive)
      expect(tab.heard('window-refused')).toEqual([])
      await host.ask({ do: 'hide', target: tab.target })
      await vi.waitFor(() => expect(windowsOf(pid)).toBe(0), inFive)
      expect(host.child.exitCode).toBe(null)
    } finally {
      await idp.close()
    }
  })
})
