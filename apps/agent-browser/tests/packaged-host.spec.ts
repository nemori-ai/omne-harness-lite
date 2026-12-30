// @module-tag slow
// Slow: each case starts the packaged host over the system's web engine, and the first run makes it.
import { execFileSync } from 'node:child_process'
import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  HOST_EXIT,
  HOST_PROTOCOL,
  HOST_PROTOCOL_KEY,
} from '@omne-harness/browser-host-local/host-protocol'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { type HostTab, hostWithOpenPages, LaunchedHost, packagedHost } from './support/host.ts'
import {
  alive,
  appType,
  engineHelpers,
  frontPid,
  keepingPasteboard,
  pasteboardCount,
  pasteboardIsPlainText,
  windowsOf,
} from './support/seat.ts'
import { type Site, type Try, serveSite } from './support/site.ts'

const darwin = process.platform === 'darwin'
beforeEach(({ skip }) => skip(!darwin, 'the host is made and checked on macOS only'))

let executable = ''
let app = ''
let site: Site
beforeAll(async () => {
  if (!darwin) return
  ;({ executable, app } = packagedHost())
  site = await serveSite()
}, 300_000)
afterAll(() => site?.close())

// Every host a case starts is stopped after it, whether or not the case got that far.
const started: LaunchedHost[] = []
const launch = (...options: Partial<ConstructorParameters<typeof LaunchedHost>>[1][]) => {
  const host = new LaunchedHost(executable, options[0])
  started.push(host)
  return host
}
afterEach(async () => {
  await Promise.all(started.splice(0).map(host => host.stop()))
})

const inFive = { timeout: 5_000, interval: 20 }
const listening = (pid: number): string =>
  execFileSync('sh', ['-c', `lsof -nP -a -iTCP -sTCP:LISTEN -p ${String(pid)} || true`], {
    encoding: 'utf8',
  }).trim()

/** What came of a page trying something at a person's click. */
async function tried(tab: HostTab, what: Try): Promise<string> {
  await tab.go(`${site.origin}/try/${what}`)
  await tab.click('Go')
  return vi.waitFor(async () => {
    const title = await tab.title()
    if (title === 'ready') throw new Error(`${what} came to nothing`)
    return title
  }, inFive)
}

describe('the packaged host as released', () => {
  it('is never in the app list, names its protocol, and weighs next to nothing', () => {
    const read = (key: string) =>
      execFileSync('plutil', ['-extract', key, 'raw', join(app, 'Contents', 'Info.plist')], {
        encoding: 'utf8',
      }).trim()
    expect(read('LSUIElement')).toBe('true')
    expect(read(HOST_PROTOCOL_KEY)).toBe(String(HOST_PROTOCOL))
    const bytes = readdirSync(app, { recursive: true, encoding: 'utf8' })
      .map(name => statSync(join(app, name)))
      .reduce((sum, file) => sum + (file.isFile() ? file.size : 0), 0)
    expect(bytes).toBeLessThan(5_000_000)
  })

  it.each([
    [{ channel: false }, 'noChannel'],
    [{ dataDirectory: false }, 'noDataDirectory'],
    [{ dataDirectory: false, args: ['--omne-host-data=relative'] }, 'noDataDirectory'],
  ] as const)('exits at once, with its own code, when started with %o', async (options, why) => {
    expect((await launch(options).ended).code).toBe(HOST_EXIT[why])
  })

  it('starts without ever becoming a foreground app and listens on no port, three times over', async () => {
    for (let start = 0; start < 3; start += 1) {
      const front = frontPid()
      const host = launch()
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
      expect(listening(host.child.pid!)).toBe('')
      expect(frontPid()).toBe(front)
      await host.stop()
    }
  })

  it('refuses at once what it cannot read when its ask can be read, and keeps running', async () => {
    const host = launch()
    await host.ready
    for (const command of [undefined, 7, {}, { do: 'fly' }, { do: 'open' }, { do: 'ask' }])
      expect(await host.send(command)).toBe('failed')
    for (const command of ['load', 'ask', 'input', 'picture'])
      expect(await host.send({ do: command, target: 'nobody', method: 'text' })).toBe('failed')
    host.channel.write('not json\n{"ask":-\n')
    for (const command of ['watch', 'use', 'attend', 'resize', 'answer', 'seen'])
      expect(await host.send({ do: command, target: 'nobody' })).toBe('failed')
    expect(await host.ask({ do: 'close', target: 'nobody' })).toEqual({ to: 'close' })
    expect(await host.ask({ do: 'seat' })).toEqual({ to: 'seat', visible: 0, unmuted: 0 })
  })

  it('is gone with all its helpers within two seconds of its channel closing, and wrote nothing', async () => {
    const others = new Set(engineHelpers())
    const host = launch()
    await host.ready
    await (await host.open('closing')).go(`${site.origin}/sign-in`)
    const running = [host.child.pid!, ...engineHelpers().filter(pid => !others.has(pid))]
    expect(running.length).toBeGreaterThan(1)
    // The engine may lay down the list of trackers that comes with the system: nothing of a page is in it.
    const ofSystem = /\/ContentRuleLists\/ContentRuleList-com\.apple\.[\w.]+$/u
    const kept = readdirSync(host.data, { recursive: true, encoding: 'utf8' }).filter(
      name => statSync(join(host.data, name)).isFile() && !ofSystem.test(name),
    )
    host.channel.destroy()
    await vi.waitFor(() => expect(running.filter(alive)).toEqual([]), {
      timeout: 2_000,
      interval: 20,
    })
    expect((await host.ended).code).toBe(HOST_EXIT.disconnected)
    expect(kept).toEqual([])
  })
})

describe('the sign-in state of an identity', () => {
  it('goes out whole, is taken by another host, and the site knows the person again', async () => {
    const cookiesOf = async (host: LaunchedHost) => {
      const out = await host.ask({ do: 'export', identity: 'carry' })
      if (typeof out === 'string' || out.to !== 'export') throw new Error(JSON.stringify(out))
      return out.cookies.toSorted((a, b) => a.name.localeCompare(b.name))
    }
    const titleAt = async (host: LaunchedHost, identity: string, path: string) => {
      const tab = await host.open(identity)
      await tab.go(`${site.origin}${path}`)
      return tab.title()
    }
    const first = launch()
    await first.ready
    await titleAt(first, 'carry', '/sign-in')
    await vi.waitFor(
      () => expect(first.events).toContainEqual({ event: 'cookies', identity: 'carry' }),
      inFive,
    )
    const cookies = await cookiesOf(first)
    expect(cookies).toMatchObject([
      { name: 'pref', value: 'dark', hostOnly: true, httpOnly: false },
      { name: 'sid', value: 'good', hostOnly: true, httpOnly: true, expires: null },
    ])
    expect(cookies[0]!.expires).toBeGreaterThan(Date.now() / 1000)
    const marked = [...cookies, { ...cookies[0]!, name: 'z-secure', secure: true }]

    const second = launch()
    await second.ready
    expect(await titleAt(second, 'carry', '/me')).toBe('signed out')
    await second.ask({ do: 'import', identity: 'carry', cookies: marked })
    expect(await titleAt(second, 'carry', '/me')).toBe('signed in')
    expect(await titleAt(second, 'other', '/me')).toBe('signed out')
    expect(await cookiesOf(second)).toEqual(marked)
  })

  // The engine goes silent about cookies once a store was read whole; the host must not.
  it('is told of every time it changes, however often it was read before', async () => {
    const host = launch()
    await host.ready
    const tab = await host.open('often')
    const told = () => host.events.filter(each => each.event === 'cookies').length
    for (let change = 0; change < 4; change += 1) {
      const before = told()
      await tab.go(`${site.origin}/set?mark=${String(change)}`)
      await vi.waitFor(() => expect(told()).toBeGreaterThan(before), inFive)
      await host.ask({ do: 'export', identity: 'often' })
    }
  })
})

describe('what a page cannot do from inside the host', () => {
  let host: LaunchedHost
  let tab: HostTab
  beforeAll(async () => {
    if (!darwin) return
    host = new LaunchedHost(executable)
    await host.ready
  }, 60_000)
  beforeEach(async () => {
    if (darwin) tab = await host.open('tenant-a')
  })
  afterAll(() => host?.stop())

  it('is refused every permission it asks for', async () => {
    expect(await tried(tab, 'where')).toBe('1')
    expect(await tried(tab, 'notify')).toBe('denied')
    expect(tab.heard('permission-refused')).toEqual([
      { kind: 'permission-refused', permission: 'geolocation' },
      { kind: 'permission-refused', permission: 'notifications' },
    ])
  })

  it('opens no new window, and reports where it would have gone', async () => {
    expect(await tried(tab, 'popup')).toBe('null')
    expect(tab.heard('window-refused')).toEqual([
      { kind: 'window-refused', url: `${site.origin}/plain?popup` },
    ])
  })

  it('cannot close its own tab', async () => {
    expect(await tried(tab, 'close')).toBe('still here')
  })

  it('downloads nothing, and reports what it would have saved', async () => {
    await tab.go(`${site.origin}/links`)
    await tab.click('save')
    await vi.waitFor(
      () =>
        expect(tab.heard('download-refused')).toEqual([
          { kind: 'download-refused', url: `${site.origin}/file` },
        ]),
      inFive,
    )
  })

  it('shows no dialog: each closes at once with its default, and its text is reported', async () => {
    expect(await tried(tab, 'confirm')).toBe('false')
    expect(await tried(tab, 'prompt')).toBe('null')
    expect(await tried(tab, 'print')).toBe('undefined')
    expect(tab.heard('dialog-closed')).toEqual([
      { kind: 'dialog-closed', message: 'sure?' },
      { kind: 'dialog-closed', message: 'name?' },
    ])
  })

  it('opens no file picker', async () => {
    expect(await tried(tab, 'pickers')).toBe('absent')
    await tried(tab, 'file')
    await vi.waitFor(() => expect(tab.heard('chooser-refused')).toHaveLength(1), inFive)
  })

  it('neither writes nor reads the pasteboard, and its own copy listeners never run', async () => {
    const before = pasteboardCount()
    expect(await tried(tab, 'copy')).toBe('unheard')
    expect(await tried(tab, 'write')).toBe('NotAllowedError')
    expect(await tried(tab, 'read')).toBe('NotAllowedError')
    expect(await tried(tab, 'forge')).toBe('NotAllowedError')
    expect(tab.heard('copy-refused')).toHaveLength(4)
    expect(pasteboardCount()).toBe(before)
  })

  it('gives a page a pasteboard of its own, never the person’s, even when its scripts hold nothing back', async ({
    skip,
  }) => {
    skip(!pasteboardIsPlainText(), 'the pasteboard holds more than plain text: it is not touched')
    const open = hostWithOpenPages()
    try {
      const loose = new LaunchedHost(open.executable)
      started.push(loose)
      await loose.ready
      const page = await loose.open('a')
      await keepingPasteboard(async () => {
        const before = pasteboardCount()
        expect(await tried(page, 'copy')).toBe('heard')
        expect(await tried(page, 'write')).toBe('written')
        await page.go(`${site.origin}/input`)
        const field = (await page.page('tree')).find(node => node.role === 'textbox')!
        await page.page('take', field.node)
        await loose.ask({ do: 'input', target: page.target, act: 'key', key: 'Meta+v' })
        await vi.waitFor(async () => {
          const now = (await page.page('tree')).find(node => node.node === field.node)
          expect(now?.value).toBe('from the page')
        }, inFive)
        expect(pasteboardCount()).toBe(before)
      })
    } finally {
      open.remove()
    }
  })

  it('speaks nothing, floats no video and fills no screen', async () => {
    expect(await tried(tab, 'speak')).toBe('undefined')
    expect(await tried(tab, 'pip')).toBe('NotAllowedError')
    expect(await tried(tab, 'screen')).toBe('absent')
  })

  // A person's click on these opens a menu or a panel of the system, which would be on the screen.
  it('opens no menu, calendar, colour panel or list of its own over the screen', async () => {
    await tab.go(`${site.origin}/controls`)
    for (const node of await tab.page('tree')) {
      if (!['Plan', 'Day', 'Tint', 'City'].includes(node.name)) continue
      const at = await tab.page('probe', node.node)
      await host.ask({ do: 'input', target: tab.target, act: 'click', x: at!.x, y: at!.y })
      await host.ask({ do: 'input', target: tab.target, act: 'text', text: 'P' })
      await sleep(300)
      expect(await host.ask({ do: 'seat' })).toEqual({ to: 'seat', visible: 0, unmuted: 0 })
    }
    expect(host.child.exitCode).toBe(null)
  })

  it('lets no list open that its script cannot reach, by a click or by a key', async () => {
    await tab.go(`${site.origin}/hidden-list`)
    for (const input of [
      { act: 'click', x: 100, y: 38 },
      { act: 'key', key: 'Space' },
      { act: 'key', key: 'ArrowDown' },
    ] as const) {
      await host.ask({ do: 'input', target: tab.target, ...input })
      expect(windowsOf(host.child.pid!)).toBe(0)
    }
    expect(await tab.title()).toMatch(/^(?:focused|key )/u)
  }, 15_000)

  it('does what the keys of a person do in a field, and gives a key it has no name for back', async () => {
    await tab.go(`${site.origin}/input`)
    const field = (await tab.page('tree')).find(node => node.role === 'textbox')!
    await tab.page('take', field.node)
    const input = (act: { act: 'text'; text: string } | { act: 'key'; key: string }) =>
      host.ask({ do: 'input', target: tab.target, ...act })
    const holds = async () => (await tab.page('tree')).find(node => node.role === 'textbox')?.value
    await input({ act: 'text', text: '第一 one' })
    await input({ act: 'key', key: 'Backspace' })
    await input({ act: 'key', key: 'Shift+X' })
    await vi.waitFor(async () => expect(await holds()).toBe('第一 onX'), inFive)
    await input({ act: 'key', key: 'Meta+a' })
    await input({ act: 'text', text: 'two' })
    await vi.waitFor(async () => expect(await holds()).toBe('two'), inFive)
    expect(await input({ act: 'key', key: 'Hyper' })).toEqual({ to: 'input', known: false })
  })

  it('lets a page that asks to stay be left', async () => {
    await tab.go(`${site.origin}/stay`)
    await host.ask({ do: 'input', target: tab.target, act: 'click', x: 40, y: 40 })
    await tab.go(`${site.origin}/plain`)
    expect(await tab.title()).toBe('plain')
  })

  it('keeps identities apart, and forgets one entirely', async () => {
    const at = async (identity: string, what: Try) => tried(await host.open(identity), what)
    expect(await at('cookie-a', 'mark')).toBe('mark=a')
    expect(await at('cookie-a', 'marked')).toBe('mark=a')
    expect(await at('cookie-b', 'marked')).toBe('none')
    expect(await host.ask({ do: 'forget', identity: 'cookie-a' })).toEqual({ to: 'forget' })
    expect(await at('cookie-a', 'marked')).toBe('none')
  })

  it("names itself as what it is, the system's engine, and leaves no trace of the host", async () => {
    const who = JSON.parse(await tried(tab, 'who')) as Record<string, unknown>
    expect(who).toMatchObject({ vendor: 'Apple Computer, Inc.', webdriver: false, brands: 'none' })
    expect(who.ua).toMatch(
      /AppleWebKit\/[\d.]+ \(KHTML, like Gecko\) Version\/[\d.]+ Safari\/[\d.]+$/u,
    )
    expect(who).toMatchObject({ traces: [], handlers: [] })
  })

  it('lists what shows, in wrappers without a box of their own too, and nothing that does not', async () => {
    await tab.go(`${site.origin}/contents`)
    const named = (await tab.page('tree')).filter(node => node.role === 'button')
    expect(named.map(node => node.name)).toEqual(['Inside', 'Back'])
  })

  it('keeps the keys a page makes, without the keychain of the person', async () => {
    expect(await tried(tab, 'key')).toBe('secret')
    expect(host.output.join('')).not.toContain('master key')
  })

  it('was never shown and never became the active app, and is still running', async () => {
    expect(await host.ask({ do: 'seat' })).toEqual({ to: 'seat', visible: 0, unmuted: 0 })
    expect(host.events.filter(each => each.event === 'trip')).toEqual([])
    expect(host.child.exitCode).toBe(null)
  })
})
