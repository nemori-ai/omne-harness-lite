// @module-tag slow
// Slow: each case starts the packaged host, a real Electron with its helper processes, and the first run packs it.
import { execFileSync } from 'node:child_process'
import { createConnection, createServer } from 'node:net'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  HOST_EXIT,
  HOST_PROTOCOL,
  HOST_PROTOCOL_KEY,
  type HostEvent,
} from '@omne-harness/browser-host-local/host-protocol'
import type { PageEvent } from '@omne-harness/browser-contract'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { fuseMismatches } from '../scripts/fuses.ts'
import { LaunchedHost, packagedHost } from './support/host.ts'
import {
  alive,
  appType,
  descendants,
  frontPid,
  keepingPasteboard,
  pasteboardCount,
} from './support/seat.ts'
import { type Site, serveSite } from './support/site.ts'

const darwin = process.platform === 'darwin'
beforeEach(({ skip }) => skip(!darwin, 'the host is packed and checked on macOS only'))

// Every host a case starts is stopped after it, whether or not the case got that far.
const started: LaunchedHost[] = []
const launch = (...given: ConstructorParameters<typeof LaunchedHost>): LaunchedHost => {
  const host = new LaunchedHost(...given)
  started.push(host)
  return host
}
afterEach(async () => {
  await Promise.all(started.splice(0).map(host => host.stop()))
})

async function until<T>(read: () => T | undefined, ms: number, what: string): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) {
    const value = read()
    if (value !== undefined) return value
  }
  throw new Error(`${what} did not happen within ${ms} ms`)
}

const freePort = (): Promise<number> =>
  new Promise(resolve => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      server.close(() => resolve(port))
    })
  })

const listening = (port: number): Promise<boolean> =>
  new Promise(resolve => {
    const socket = createConnection({ port, host: '127.0.0.1' })
    socket.once('connect', () => (socket.destroy(), resolve(true)))
    socket.once('error', () => resolve(false))
  })

describe('the packaged host as released', () => {
  let executable = ''
  let app = ''
  beforeAll(() => {
    if (darwin) ({ executable, app } = packagedHost())
  }, 300_000)

  it('has the host fuses and is never in the app list', async () => {
    expect(await fuseMismatches(executable)).toEqual([])
    const plist = join(app, 'Contents', 'Info.plist')
    expect(
      execFileSync('plutil', ['-extract', 'LSUIElement', 'raw', plist], {
        encoding: 'utf8',
      }).trim(),
    ).toBe('true')
    expect(
      execFileSync('plutil', ['-extract', HOST_PROTOCOL_KEY, 'raw', plist], {
        encoding: 'utf8',
      }).trim(),
    ).toBe(String(HOST_PROTOCOL))
  })

  it('exits at once, with its own code, when it would not be commanded only by its starter', async () => {
    const port = await freePort()
    const cases = [
      [{ args: [`--remote-debugging-port=${port}`] }, HOST_EXIT.debugPort],
      [{ pipe: false }, HOST_EXIT.noPipe],
      [{ channel: false }, HOST_EXIT.noChannel],
      [{ dataDirectory: false }, HOST_EXIT.noDataDirectory],
    ] as const
    for (const [options, code] of cases) {
      const host = launch(executable, options)
      expect((await host.ended).code).toBe(code)
      await host.stop()
    }
    expect(await listening(port)).toBe(false)
  })

  it('cannot be run as node', async () => {
    const host = launch(executable, {
      pipe: false,
      channel: false,
      args: ['-e', 'process.stdout.write("as-node")'],
      env: { ELECTRON_RUN_AS_NODE: '1' },
    })
    expect((await host.ended).code).toBe(HOST_EXIT.noPipe)
    expect(host.output.join('')).not.toContain('as-node')
    await host.stop()
  })

  it('starts without ever becoming a foreground app and answers over its pipe, three times over', async () => {
    for (let start = 0; start < 3; start += 1) {
      const front = frontPid()
      const host = launch(executable)
      const types = new Set<string>()
      let settled: number | undefined
      void host.ready.then(() => (settled = Date.now() + 500))
      while ((settled === undefined || Date.now() < settled) && host.child.exitCode === null) {
        const type = host.child.pid === undefined ? undefined : appType(host.child.pid)
        if (type !== undefined) types.add(type)
        await sleep(10)
      }
      expect([...types]).toEqual(['UIElement'])
      expect(host.events[0]).toEqual({ event: 'ready', protocol: HOST_PROTOCOL })
      const version = await host.cdp!.send('Browser.getVersion')
      expect(String(version.product)).toMatch(/^Chrome\//)
      expect(frontPid()).toBe(front)
      await host.stop()
    }
  })

  it('refuses at once a command it cannot read when its ask can be read, and keeps running', async () => {
    const host = launch(executable)
    await host.ready
    const answer = new Promise<unknown>(resolve => {
      host.child.on('message', raw => {
        if (typeof raw === 'object' && raw !== null && (raw as { ask?: unknown }).ask === 4242)
          resolve(raw)
      })
    })
    const at = Date.now()
    host.child.send({ ask: 4242, command: { do: 'open', identity: 'x'.repeat(4096) } })
    expect(await Promise.race([answer, sleep(2_000).then(() => 'no answer')])).toEqual({
      ask: 4242,
      refused: 'failed',
    })
    expect(Date.now() - at).toBeLessThan(1_000)
    expect(await host.ask({ do: 'seat' })).toEqual({ to: 'seat', visible: 0, unmuted: 0 })
  })

  it('is gone with all its helpers within two seconds of its channel closing', async () => {
    const host = launch(executable)
    await host.ready
    await host.ask({ do: 'open', identity: 'closing' })
    const processes = descendants(host.child.pid!)
    expect(processes.length).toBeGreaterThan(1)
    const closed = Date.now()
    host.child.disconnect()
    await until(
      () => (processes.some(alive) ? undefined : true),
      2_000,
      'every host process ending',
    )
    expect(Date.now() - closed).toBeLessThan(2_000)
    expect((await host.ended).code).toBe(HOST_EXIT.disconnected)
    await host.stop()
  })
})

/** Opens a tab of an identity, goes to a url, and reads an expression there; the tab is closed after. */
async function inTab(host: LaunchedHost, identity: string, url: string, expression: string) {
  const opened = await host.ask({ do: 'open', identity })
  if (typeof opened === 'string' || opened.to !== 'open') throw new Error(JSON.stringify(opened))
  const session = String(
    (await host.cdp!.send('Target.attachToTarget', { targetId: opened.target, flatten: true }))
      .sessionId,
  )
  await host.cdp!.send('Page.enable', {}, session)
  const loaded = host.cdp!.waitFor(
    e => e.method === 'Page.loadEventFired' && e.sessionId === session,
    10_000,
  )
  await host.cdp!.send('Page.navigate', { url }, session)
  await loaded
  const read = await host.cdp!.send(
    'Runtime.evaluate',
    { expression, returnByValue: true },
    session,
  )
  await host.ask({ do: 'close', target: opened.target })
  return (read.result as { value: unknown }).value
}

describe('the cookies of an identity', () => {
  it('are exported whole, taken back by another host, and the site knows the person again', async () => {
    const site = await serveSite()
    try {
      const first = launch(packagedHost().executable)
      await first.ready
      await inTab(first, 'carry', `${site.origin}/sign-in`, 'document.title')
      await until(
        () => first.events.find(e => e.event === 'cookies' && e.identity === 'carry'),
        5_000,
        'a cookies event',
      )
      const exported = await first.ask({ do: 'export', identity: 'carry' })
      if (typeof exported === 'string' || exported.to !== 'export')
        throw new Error(JSON.stringify(exported))
      const byName = [...exported.cookies].sort((a, b) => a.name.localeCompare(b.name))
      expect(byName).toMatchObject([
        { name: 'pref', value: 'dark', hostOnly: true, httpOnly: false },
        { name: 'sid', value: 'good', hostOnly: true, httpOnly: true, expires: null },
      ])
      expect(byName[0]!.expires).toBeGreaterThan(Date.now() / 1000)

      const second = launch(packagedHost().executable)
      await second.ready
      expect(await inTab(second, 'carry', `${site.origin}/me`, 'document.title')).toBe('signed out')
      expect(
        await second.ask({ do: 'import', identity: 'carry', cookies: exported.cookies }),
      ).toEqual({ to: 'import' })
      expect(await inTab(second, 'carry', `${site.origin}/me`, 'document.title')).toBe('signed in')
      expect(await inTab(second, 'other', `${site.origin}/me`, 'document.title')).toBe('signed out')
      const again = await second.ask({ do: 'export', identity: 'carry' })
      if (typeof again === 'string' || again.to !== 'export') throw new Error(JSON.stringify(again))
      expect([...again.cookies].sort((a, b) => a.name.localeCompare(b.name))).toEqual(byName)
    } finally {
      await site.close()
    }
  })
})

describe('what a page cannot do from inside the host', () => {
  let host: LaunchedHost
  let site: Site
  let session = ''
  let target = ''

  const evaluate = async (expression: string): Promise<unknown> => {
    const result = await host.cdp!.send(
      'Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true, userGesture: true },
      session,
    )
    if (result.exceptionDetails !== undefined)
      throw new Error(JSON.stringify(result.exceptionDetails))
    return (result.result as { value?: unknown }).value
  }
  const go = async (path: string): Promise<void> => {
    const loaded = host.cdp!.waitFor(
      e => e.method === 'Page.loadEventFired' && e.sessionId === session,
      10_000,
    )
    await host.cdp!.send('Page.navigate', { url: `${site.origin}${path}` }, session)
    await loaded
  }
  const happened = (kind: PageEvent['kind']): PageEvent | undefined =>
    host.events.flatMap(e =>
      e.event === 'page' && e.target === target && e.happened.kind === kind ? [e.happened] : [],
    )[0]
  const awaitEvent = (kind: PageEvent['kind']) =>
    until(() => happened(kind), 5_000, `a ${kind} event`)
  const asked = (kind: 'permission-refused') =>
    host.events.flatMap(e =>
      e.event === 'page' && e.happened.kind === kind ? [e.happened.permission] : [],
    )
  const notNative = (names: string) =>
    evaluate(
      `[${names}].every(f => typeof f === 'function' && !String(f).includes('[native code]'))`,
    )

  beforeAll(async () => {
    if (!darwin) return
    site = await serveSite()
    host = new LaunchedHost(packagedHost().executable)
    await host.ready
    const opened = await host.ask({ do: 'open', identity: 'tenant-a' })
    if (typeof opened === 'string' || opened.to !== 'open')
      throw new Error(`open: ${JSON.stringify(opened)}`)
    target = opened.target
    session = String(
      (await host.cdp!.send('Target.attachToTarget', { targetId: target, flatten: true }))
        .sessionId,
    )
    await host.cdp!.send('Page.enable', {}, session)
  }, 300_000)
  // Each case starts on a page of its own, whatever ran before it.
  beforeEach(async () => {
    if (darwin) await go('/plain')
  })
  afterAll(async () => {
    await host?.stop()
    await site?.close()
  })

  it('is refused every permission it asks for, and each request is reported', async () => {
    await go('/plain')
    expect(
      await evaluate(
        'new Promise(r => navigator.geolocation.getCurrentPosition(() => r("granted"), e => r(e.code)))',
      ),
    ).toBe(1)
    expect(await evaluate('Notification.requestPermission()')).toBe('denied')
    expect(await awaitEvent('permission-refused')).toMatchObject({ kind: 'permission-refused' })
    expect(asked('permission-refused')).toEqual(
      expect.arrayContaining(['geolocation', 'notifications']),
    )
  })

  it('opens no new window, and reports where it would have gone', async () => {
    expect(await evaluate(`window.open('/plain?popup') === null`)).toBe(true)
    expect(await awaitEvent('window-refused')).toEqual({
      kind: 'window-refused',
      url: `${site.origin}/plain?popup`,
    })
  })

  it('cannot close its own tab: only a popup a shown page opened may close itself', async () => {
    expect(await evaluate('window.close(), String(window.close)')).not.toContain('native code')
    await sleep(300)
    const { targetInfos } = (await host.cdp!.send('Target.getTargets', {})) as {
      targetInfos: { targetId: string }[]
    }
    expect(targetInfos.map(t => t.targetId)).toContain(target)
    expect(await evaluate('document.title')).toBe('plain')
  })

  it('downloads nothing, and reports what it would have saved', async () => {
    await go('/links')
    await evaluate('document.getElementById("save").click()')
    expect(await awaitEvent('download-refused')).toEqual({
      kind: 'download-refused',
      url: `${site.origin}/file`,
    })
  })

  it('shows no dialog: each closes at once with its default, and its text is reported', async () => {
    await go('/plain')
    expect(await notNative('alert, confirm, prompt, print')).toBe(true)
    expect(await evaluate('confirm("sure?")')).toBe(false)
    expect(await evaluate('prompt("name?")')).toBe(null)
    expect(await evaluate('print()')).toBe(undefined)
    expect(await awaitEvent('dialog-closed')).toEqual({ kind: 'dialog-closed', message: 'sure?' })
  })

  it('opens no file picker of the file system access kind', async () => {
    expect(await notNative('showOpenFilePicker, showSaveFilePicker, showDirectoryPicker')).toBe(
      true,
    )
    expect(await evaluate('showOpenFilePicker().then(() => "picked", e => e.name)')).toBe(
      'AbortError',
    )
    expect(await awaitEvent('chooser-refused')).toEqual({ kind: 'chooser-refused' })
  })

  it('neither writes nor reads the pasteboard, and its own copy listeners never run', async () => {
    // The driver keeps a page focused as a person's tab would be; without focus the page cannot copy at all.
    await host.cdp!.send('Emulation.setFocusEmulationEnabled', { enabled: true }, session)
    await keepingPasteboard(async () => {
      const before = pasteboardCount()
      const seen = await evaluate(`(() => {
        let heard = false
        document.addEventListener('copy', e => { heard = true; e.clipboardData.setData('text/plain', 'page'); e.preventDefault() })
        getSelection().selectAllChildren(document.getElementById('text'))
        const copied = document.execCommand('copy')
        return { heard, copied }
      })()`)
      expect(seen).toEqual({ heard: false, copied: true })
      expect(await awaitEvent('copy-refused')).toEqual({ kind: 'copy-refused' })
      expect(pasteboardCount()).toBe(before)
    })
  })

  it('makes no sound, no picture-in-picture, no eyedropper and no full screen', async () => {
    const seat = await host.ask({ do: 'seat' })
    expect(seat).toMatchObject({ to: 'seat', unmuted: 0 })
    expect(await notNative('speechSynthesis.speak')).toBe(true)
    expect(
      await evaluate(
        'document.createElement("video").requestPictureInPicture().then(() => "shown", e => e.name)',
      ),
    ).toBe('NotAllowedError')
    expect(await evaluate('"documentPictureInPicture" in window || "EyeDropper" in window')).toBe(
      false,
    )
    // A refused full screen request is never settled for the page, so it is not awaited.
    await evaluate('void document.documentElement.requestFullscreen().catch(() => {})')
    await until(
      () => (asked('permission-refused').includes('fullscreen') ? true : undefined),
      5_000,
      'full screen refused',
    )
    expect(await host.ask({ do: 'seat' })).toMatchObject({ visible: 0 })
  })

  it('lets a page that asks to stay be left', async () => {
    await go('/stay')
    await evaluate('document.body.click()')
    await go('/plain')
    expect(await evaluate('location.pathname')).toBe('/plain')
  })

  it('keeps identities apart, and forgets one entirely', async () => {
    const inTab = async (identity: string, expression: string): Promise<unknown> => {
      const opened = await host.ask({ do: 'open', identity })
      if (typeof opened === 'string' || opened.to !== 'open')
        throw new Error(JSON.stringify(opened))
      const other = String(
        (await host.cdp!.send('Target.attachToTarget', { targetId: opened.target, flatten: true }))
          .sessionId,
      )
      await host.cdp!.send('Page.enable', {}, other)
      const loaded = host.cdp!.waitFor(
        e => e.method === 'Page.loadEventFired' && e.sessionId === other,
        10_000,
      )
      await host.cdp!.send('Page.navigate', { url: `${site.origin}/plain` }, other)
      await loaded
      const read = await host.cdp!.send(
        'Runtime.evaluate',
        { expression, returnByValue: true },
        other,
      )
      await host.ask({ do: 'close', target: opened.target })
      return (read.result as { value: unknown }).value
    }
    await inTab('cookie-a', 'document.cookie = "mark=a; max-age=3600"')
    expect(await inTab('cookie-a', 'document.cookie')).toBe('mark=a')
    expect(await inTab('cookie-b', 'document.cookie')).toBe('')
    expect(await host.ask({ do: 'forget', identity: 'cookie-a' })).toEqual({ to: 'forget' })
    expect(await inTab('cookie-a', 'document.cookie')).toBe('')
  })

  it('presents a standard Chrome User-Agent without Electron tokens, webdriver=false, and allows storage-access for OAuth', async () => {
    const fingerprint = (await evaluate(`(async () => ({
      ua: navigator.userAgent,
      webdriver: navigator.webdriver,
      storageAccess: await navigator.permissions.query({ name: 'storage-access' }).then(p => p.state),
    }))()`)) as { ua: string; webdriver: boolean; storageAccess: string }
    expect(fingerprint.ua).toMatch(/Chrome\/\d+/u)
    expect(fingerprint.ua).not.toMatch(/Electron|Omne/iu)
    expect(fingerprint.webdriver).toBe(false)
    expect(fingerprint.storageAccess).toBe('granted')
  })

  it('was never shown and never became the active app, and is still running', async () => {
    expect(await host.ask({ do: 'seat' })).toMatchObject({ to: 'seat', visible: 0 })
    expect(host.events.filter((e: HostEvent) => e.event === 'trip')).toEqual([])
    expect(host.child.exitCode).toBe(null)
  })
})
