// @module-tag slow
// Slow, and shown on the screen for a moment: run once with OMNE_BROWSER_FLASH=1 after telling the person.
import { setTimeout as sleep } from 'node:timers/promises'
import type { HostEvent } from '@omne-harness/browser-host-local/host-protocol'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LaunchedHost, packagedHost } from './support/host.ts'
import {
  appType,
  frontPid,
  keepingPasteboard,
  pasteboardCount,
  pasteboardIsPlainText,
  setPasteboardText,
} from './support/seat.ts'
import { serveIdp, serveSite } from './support/site.ts'

const flash = process.platform === 'darwin' && process.env['OMNE_BROWSER_FLASH'] === '1'
beforeEach(({ skip }) =>
  skip(!flash, 'shows on the screen: run once with OMNE_BROWSER_FLASH=1 after telling the person'),
)

const started: LaunchedHost[] = []
afterEach(async () => {
  await Promise.all(started.splice(0).map(host => host.stop()))
})

async function until(
  done: () => boolean,
  what: string,
  read: () => Promise<void> = async () => {},
): Promise<void> {
  for (const end = Date.now() + 5_000; Date.now() < end; await sleep(20)) {
    await read()
    if (done()) return
  }
  throw new Error(`${what} did not happen within five seconds`)
}

describe('a window shown on command', () => {
  it('is in front and the person can paste into it; once hidden the front goes back and the page is sealed again', async ({
    skip,
  }) => {
    skip(!pasteboardIsPlainText(), 'the pasteboard holds more than plain text: it is not touched')
    const site = await serveSite()
    const host = new LaunchedHost(packagedHost().executable)
    started.push(host)
    try {
      await host.ready
      const before = frontPid()
      const opened = await host.ask({ do: 'open', identity: 'person' })
      if (typeof opened === 'string' || opened.to !== 'open')
        throw new Error(JSON.stringify(opened))
      const session = String(
        (await host.cdp!.send('Target.attachToTarget', { targetId: opened.target, flatten: true }))
          .sessionId,
      )
      await host.cdp!.send('Page.enable', {}, session)
      const loaded = host.cdp!.waitFor(
        e => e.method === 'Page.loadEventFired' && e.sessionId === session,
        10_000,
      )
      await host.cdp!.send('Page.navigate', { url: `${site.origin}/input` }, session)
      await loaded
      const evaluate = async (expression: string): Promise<unknown> =>
        (
          (
            await host.cdp!.send(
              'Runtime.evaluate',
              { expression, returnByValue: true, userGesture: true },
              session,
            )
          ).result as { value?: unknown }
        ).value
      const paste = async () => {
        await evaluate('document.getElementById("i").focus()')
        for (const type of ['keyDown', 'keyUp'] as const)
          await host.cdp!.send(
            'Input.dispatchKeyEvent',
            {
              type,
              key: 'v',
              code: 'KeyV',
              modifiers: 4,
              commands: type === 'keyDown' ? ['paste'] : [],
            },
            session,
          )
        return evaluate('document.getElementById("i").value')
      }

      await keepingPasteboard(async () => {
        setPasteboardText('from the person')
        expect(await host.ask({ do: 'show', target: opened.target })).toEqual({
          to: 'show',
          shown: true,
        })
        await until(() => frontPid() === String(host.child.pid), 'the shown window in front')
        expect(appType(host.child.pid!)).toBe('UIElement')
        expect(await host.ask({ do: 'seat' })).toMatchObject({ visible: 0 })
        expect(await paste()).toBe('from the person')

        expect(await host.ask({ do: 'hide', target: opened.target })).toEqual({ to: 'hide' })
        await until(() => frontPid() === before, 'the front back to where it was')
        await evaluate('document.getElementById("i").value = ""')
        expect(await paste()).toBe('')
        const count = pasteboardCount()
        await evaluate(
          'getSelection().selectAllChildren(document.getElementById("text")); document.execCommand("copy")',
        )
        expect(pasteboardCount()).toBe(count)
      })
      expect(host.events.filter((e: HostEvent) => e.event === 'trip')).toEqual([])
      expect(host.child.exitCode).toBe(null)
    } finally {
      await site.close()
    }
  })

  it('lets an OAuth popup sign the person in: the popup opens on the provider, its callback reaches the opener and closes it', async () => {
    const site = await serveSite()
    const idp = await serveIdp()
    const host = new LaunchedHost(packagedHost().executable)
    started.push(host)
    try {
      await host.ready
      const cdp = host.cdp!
      const opened = await host.ask({ do: 'open', identity: 'person' })
      if (typeof opened === 'string' || opened.to !== 'open')
        throw new Error(JSON.stringify(opened))
      const attach = async (targetId: string) =>
        String((await cdp.send('Target.attachToTarget', { targetId, flatten: true })).sessionId)
      const evaluate = async (session: string, expression: string): Promise<unknown> =>
        (
          (
            await cdp.send(
              'Runtime.evaluate',
              { expression, returnByValue: true, userGesture: true },
              session,
            )
          ).result as { value?: unknown }
        ).value
      const pages = async () =>
        (
          (await cdp.send('Target.getTargets', {})) as {
            targetInfos: { type: string; targetId: string; url: string }[]
          }
        ).targetInfos.filter(t => t.type === 'page' && t.targetId !== opened.target)
      const tab = await attach(opened.target)
      await cdp.send('Page.enable', {}, tab)
      const loaded = cdp.waitFor(
        e => e.method === 'Page.loadEventFired' && e.sessionId === tab,
        10_000,
      )
      await cdp.send(
        'Page.navigate',
        { url: `${site.origin}/oauth?idp=${encodeURIComponent(idp.origin)}` },
        tab,
      )
      await loaded
      expect(await host.ask({ do: 'show', target: opened.target })).toEqual({
        to: 'show',
        shown: true,
      })
      await evaluate(tab, 'document.getElementById("go").click()')
      let popup: { targetId: string } | undefined
      await until(
        () => popup !== undefined,
        'the popup on the provider',
        async () => {
          popup = (await pages()).find(t => t.url.startsWith(`${idp.origin}/authorize`))
        },
      )
      const inPopup = await attach(popup!.targetId)
      let form = false
      await until(
        () => form,
        'the provider form in the popup',
        async () => {
          form = (await evaluate(inPopup, 'document.getElementById("f") !== null')) === true
        },
      )
      await evaluate(inPopup, 'document.getElementById("f").submit()')
      let title: unknown
      await until(
        () => title === 'signed in',
        'the opener signed in',
        async () => {
          title = await evaluate(tab, 'document.title')
        },
      )
      let left = 1
      await until(
        () => left === 0,
        'the popup closed by its callback',
        async () => {
          left = (await pages()).length
        },
      )
      expect(host.child.exitCode).toBe(null)
    } finally {
      await Promise.all([site.close(), idp.close()])
    }
  })
})
