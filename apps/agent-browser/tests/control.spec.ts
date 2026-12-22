import type {
  BrowserCookie,
  BrowserStorageOrigin,
  HostCommand,
} from '@omne-harness/browser-host-local/host-protocol'
import { describe, expect, it } from 'vitest'
import { answer, respond, type HostPhase, type HostTabs } from '../src/control.ts'
import { readRendererReport } from '../src/page-report.ts'
import { refusalAtStart } from '../src/start.ts'

class RecordedTabs implements HostTabs {
  readonly done: string[] = []
  failing = false
  async open(identity: string): Promise<string> {
    if (this.failing) throw new Error('no window')
    this.done.push(`open ${identity}`)
    return `target-${identity}`
  }
  close(target: string): void {
    this.done.push(`close ${target}`)
  }
  async forget(identity: string): Promise<void> {
    this.done.push(`forget ${identity}`)
  }
  seat() {
    return { visible: 0, unmuted: 0 }
  }
  async show(target: string): Promise<boolean> {
    this.done.push(`show ${target}`)
    return target === 't'
  }
  hide(target: string): void {
    this.done.push(`hide ${target}`)
  }
  async export(identity: string): Promise<readonly BrowserCookie[]> {
    this.done.push(`export ${identity}`)
    return [SID]
  }
  async import(identity: string, cookies: readonly BrowserCookie[]): Promise<void> {
    this.done.push(`import ${identity} ${cookies.map(cookie => cookie.name).join(',')}`)
  }
  async exportStorage(identity: string): Promise<readonly BrowserStorageOrigin[]> {
    this.done.push(`export-storage ${identity}`)
    return [{ origin: 'https://a.test', items: { jwt: 'v' } }]
  }
  async importStorage(identity: string, origins: readonly BrowserStorageOrigin[]): Promise<void> {
    this.done.push(`import-storage ${identity} ${origins.map(each => each.origin).join(',')}`)
  }
  async proxy(proxy: { readonly rules: string } | null): Promise<void> {
    this.done.push(`proxy ${proxy === null ? 'off' : proxy.rules}`)
  }
}

const SID: BrowserCookie = {
  name: 'sid',
  value: 'v',
  domain: 'a.test',
  hostOnly: true,
  path: '/',
  secure: false,
  httpOnly: true,
  sameSite: 'lax',
  expires: null,
}

const COMMANDS: readonly HostCommand[] = [
  { do: 'open', identity: 'a' },
  { do: 'close', target: 't' },
  { do: 'forget', identity: 'a' },
  { do: 'seat' },
  { do: 'show', target: 't' },
  { do: 'show', target: 'gone' },
  { do: 'hide', target: 't' },
  { do: 'export', identity: 'a' },
  { do: 'import', identity: 'a', cookies: [SID] },
  { do: 'export-storage', identity: 'a' },
  {
    do: 'import-storage',
    identity: 'a',
    origins: [{ origin: 'https://a.test', items: { jwt: 'v' } }],
  },
  {
    do: 'proxy',
    proxy: { rules: 'http://127.0.0.1:8888', bypass: null, username: 'u', password: 'p' },
  },
]

describe('what the host answers, for each phase and command', () => {
  it.each([
    ['starting', 'not-ready'],
    ['exiting', 'exiting'],
  ] as const)('refuses every command while %s, touching no tab', async (phase, refused) => {
    const tabs = new RecordedTabs()
    for (const command of COMMANDS) expect(await answer(phase, command, tabs)).toBe(refused)
    expect(tabs.done).toEqual([])
  })

  it('performs each command once it is ready', async () => {
    const tabs = new RecordedTabs()
    const ready: HostPhase = 'ready'
    expect(await answer(ready, COMMANDS[0]!, tabs)).toEqual({ to: 'open', target: 'target-a' })
    expect(await answer(ready, COMMANDS[1]!, tabs)).toEqual({ to: 'close' })
    expect(await answer(ready, COMMANDS[2]!, tabs)).toEqual({ to: 'forget' })
    expect(await answer(ready, COMMANDS[3]!, tabs)).toEqual({
      to: 'seat',
      visible: 0,
      unmuted: 0,
    })
    expect(await answer(ready, COMMANDS[4]!, tabs)).toEqual({ to: 'show', shown: true })
    expect(await answer(ready, COMMANDS[5]!, tabs)).toEqual({ to: 'show', shown: false })
    expect(await answer(ready, COMMANDS[6]!, tabs)).toEqual({ to: 'hide' })
    expect(await answer(ready, COMMANDS[7]!, tabs)).toEqual({ to: 'export', cookies: [SID] })
    expect(await answer(ready, COMMANDS[8]!, tabs)).toEqual({ to: 'import' })
    expect(await answer(ready, COMMANDS[9]!, tabs)).toEqual({
      to: 'export-storage',
      origins: [{ origin: 'https://a.test', items: { jwt: 'v' } }],
    })
    expect(await answer(ready, COMMANDS[10]!, tabs)).toEqual({ to: 'import-storage' })
    expect(await answer(ready, COMMANDS[11]!, tabs)).toEqual({ to: 'proxy' })
    expect(tabs.done).toEqual([
      'open a',
      'close t',
      'forget a',
      'show t',
      'show gone',
      'hide t',
      'export a',
      'import a sid',
      'export-storage a',
      'import-storage a https://a.test',
      'proxy http://127.0.0.1:8888',
    ])
  })

  it.each([
    ['a command it does not know', { ask: 7, command: { do: 'fly' } }],
    ['an identity past its bound', { ask: 7, command: { do: 'open', identity: 'x'.repeat(4097) } }],
    [
      'a proxy with a line break',
      {
        ask: 7,
        command: {
          do: 'proxy',
          proxy: { rules: 'a\r\nb', bypass: null, username: null, password: null },
        },
      },
    ],
  ])('refuses at once a request it cannot read but whose ask it can: %s', async (_, raw) => {
    const tabs = new RecordedTabs()
    expect(await respond('ready', raw, tabs)).toEqual({ ask: 7, refused: 'failed' })
    expect(tabs.done).toEqual([])
  })

  it.each([
    ['no ask', { command: { do: 'close', target: 't' } }],
    ['an ask that is no count', { ask: -1, command: { do: 'close', target: 't' } }],
    ['nothing at all', 'close'],
  ])('answers nothing to a message with %s', async (_, raw) => {
    expect(await respond('ready', raw, new RecordedTabs())).toBeUndefined()
  })

  it('answers a request it reads under its own ask, and tells who heard it first', async () => {
    const heard: string[] = []
    const tabs = new RecordedTabs()
    expect(
      await respond('ready', { ask: 3, command: COMMANDS[1] }, tabs, command =>
        heard.push(command.do),
      ),
    ).toEqual({ ask: 3, reply: { to: 'close' } })
    expect(await respond('starting', { ask: 4, command: COMMANDS[1] }, tabs)).toEqual({
      ask: 4,
      refused: 'not-ready',
    })
    expect(heard).toEqual(['close'])
  })

  it('answers failed when a window cannot be made', async () => {
    const tabs = new RecordedTabs()
    tabs.failing = true
    expect(await answer('ready', COMMANDS[0]!, tabs)).toBe('failed')
  })
})

describe('the command line the host starts with', () => {
  const line = (switches: Record<string, string>, channel = true) => ({
    hasSwitch: (name: string) => Object.hasOwn(switches, name),
    switchValue: (name: string) => switches[name] ?? '',
    channel,
  })
  const started = { 'remote-debugging-pipe': '', 'omne-host-data': '/state/host-1' }

  it('runs with its pipe, its channel and an absolute data directory', () => {
    expect(refusalAtStart(line(started))).toBeUndefined()
  })

  it.each([
    ['a debugging port', line({ ...started, 'remote-debugging-port': '9222' }), 'debugPort'],
    ['no pipe', line({ 'omne-host-data': '/state/host-1' }), 'noPipe'],
    ['no channel', line(started, false), 'noChannel'],
    ['no data directory', line({ 'remote-debugging-pipe': '' }), 'noDataDirectory'],
    [
      'a relative data directory',
      line({ ...started, 'omne-host-data': 'state' }),
      'noDataDirectory',
    ],
  ] as const)('refuses to run with %s', (_name, given, refusal) => {
    expect(refusalAtStart(given)).toBe(refusal)
  })
})

describe('what a renderer may report', () => {
  it.each([
    [{ kind: 'dialog-closed', message: 'sure?' }],
    [{ kind: 'chooser-refused' }],
    [{ kind: 'copy-refused' }],
  ])('takes what a preload holds back: %o', value => {
    expect(readRendererReport(value)).toEqual(value)
  })

  it.each([
    [{ kind: 'navigated', url: 'http://elsewhere.test' }],
    [{ kind: 'permission-refused', permission: 'geolocation' }],
    [{ kind: 'window-refused', url: 'http://popup.test' }],
    [{ kind: 'dialog-closed' }],
    ['copy-refused'],
  ])('drops what only the host itself can see: %o', value => {
    expect(readRendererReport(value)).toBeUndefined()
  })
})
