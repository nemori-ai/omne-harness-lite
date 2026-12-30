/** @module-tag slow */
// Slow: every case starts the packaged host program on this machine and reads the person's seat around it.
import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { createServer as createHttpServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { instanceFacility } from '@omne-harness/browser'
import { memoryTenantIdentity, NO_SECRETS, secretsFrom } from '@omne-harness/browser/testing'
import { originRef } from '@omne-harness/execution-environment-contract'
import {
  type BrowserIdentity,
  type BrowserTarget,
  type PageEvent,
} from '@omne-harness/browser-contract'
import { runConformanceCase } from '@omne-harness/execution-environment-contract/testing'
import { browserFacilityConformance } from '@omne-harness/browser-contract/testing'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { macosSeatProbe } from '../src/macos-seat.ts'
import { diagnoseBrowser } from '../src/platforms.ts'
import { seatMarkAt } from '../src/seat-mark.ts'
import {
  SEAT_PATHS,
  alive,
  appType,
  copyAgain,
  filesHolding,
  hostProcesses,
  listeningPorts,
  packagedHost,
  pasteboardIsPlainText,
  readSeat,
  realWorld,
  serveSite,
  type RealWorld,
  type SeatReading,
  type Site,
} from './support/real.ts'

const darwin = process.platform === 'darwin'
beforeEach(({ skip }) => skip(!darwin, 'the host is packed and checked on macOS only'))

let site: Site
beforeAll(async () => {
  if (darwin) site = await serveSite()
})
afterAll(async () => {
  await site?.close()
})

let request = 0
const facilityRequest = () => ({
  requestId: `request-${String(++request)}`,
  access: { principal: 'someone', tenant: 'tenant' as never },
  origin: originRef('real-host'),
  binding: { kind: 'host_machine' as const },
})

describe('the facility contract over the real backend', () => {
  const cases = browserFacilityConformance({
    async subject() {
      const secret = {
        reference: 'secret-ref:test:cmVhbA',
        text: 'hunter2-real',
      }
      const remembered = {
        reference: 'secret-ref:test:a2VwdA',
        text: 'kept-real',
      }
      const world = await realWorld(
        undefined,
        undefined,
        undefined,
        secretsFrom({
          [secret.reference]: { text: secret.text, destination: site.origin },
          [remembered.reference]: {
            text: remembered.text,
            destination: site.origin,
            remembered: true,
          },
        }),
      )
      return {
        facility: instanceFacility(world.instance, 'scope'),
        request: facilityRequest,
        site: path => `${site.origin}${path}`,
        secret,
        remembered,
        control: {
          crash() {
            for (const pid of hostProcesses()) if (alive(pid)) process.kill(pid, 'SIGKILL')
          },
        },
        dispose: () => world.dispose(),
      }
    },
    waitMs: 60_000,
  })
  it.each(cases.map(each => [each.name, each] as const))('%s holds', async (name, each) => {
    expect(await runConformanceCase(each)).toEqual({ name, status: 'pass' })
  })
})

const lines = (child: ChildProcess) => {
  const queue: string[] = []
  const waiting: ((line: string) => void)[] = []
  createInterface({ input: child.stdout! }).on('line', line => {
    const next = waiting.shift()
    if (next === undefined) queue.push(line)
    else next(line)
  })
  return () =>
    new Promise<string>(resolve => {
      const line = queue.shift()
      if (line === undefined) waiting.push(resolve)
      else resolve(line)
    })
}

const byName = (role: string, name: string): BrowserTarget => ({ by: 'name', role, name })

/** What a page under each path does when its one control is used, and what the agent hears of it. */
const SEAT_CASES: Readonly<
  Record<string, { control: BrowserTarget; heard: PageEvent['kind'] | null }>
> = {
  '/seat/dialog': { control: byName('button', 'Ask'), heard: 'dialog-closed' },
  '/seat/popup': { control: byName('button', 'Pop'), heard: 'window-refused' },
  '/seat/notify': { control: byName('button', 'Notify'), heard: 'permission-refused' },
  '/seat/where': { control: byName('button', 'Where'), heard: 'permission-refused' },
  '/seat/camera': { control: byName('button', 'Camera'), heard: null },
  '/seat/full': { control: byName('button', 'Full'), heard: null },
  '/seat/download': { control: byName('link', 'Save'), heard: 'download-refused' },
  '/seat/external': { control: byName('link', 'Mail'), heard: 'permission-refused' },
  '/seat/sound': { control: byName('button', 'Sound'), heard: null },
  '/seat/copy': { control: byName('button', 'Copy'), heard: 'copy-refused' },
  '/seat/closer': { control: byName('button', 'Close'), heard: null },
}

describe('the person keeps their seat while the agent browses', () => {
  let world: RealWorld
  let before: SeatReading
  const readings: SeatReading[] = []
  // The person keeps working meanwhile: what is asserted is that no process of ours took the seat.
  // The pointer and the input method are recorded each time; protocol input never reaches either.
  const unchanged = () => {
    const hosts = hostProcesses()
    const now = readSeat(hosts)
    readings.push(now)
    expect(hosts).not.toContain(now.front)
    expect(now.windows).toBe(0)
    expect(now.pasteboard).toBe(before.pasteboard)
    expect(hosts[0] === undefined ? undefined : appType(hosts[0])).toBe('UIElement')
  }

  beforeAll(async () => {
    if (!darwin) return
    world = await realWorld()
    before = readSeat([])
  }, 120_000)
  afterAll(async () => {
    await world?.dispose()
    if (readings.length > 0)
      process.stdout.write(`seat readings: ${JSON.stringify({ before, after: readings })}\n`)
  })

  it('opens, fills, clicks and pictures an ordinary page, which renders unshown', async () => {
    const opened = await world.instance.open('a', {
      tab: null,
      destination: { url: `${site.origin}/seat/plain` },
    })
    expect(opened.kind).toBe('done')
    if (opened.kind !== 'done') return
    unchanged()
    expect(listeningPorts([process.pid])).not.toEqual([])
    expect(listeningPorts(hostProcesses())).toEqual([])
    const tab = opened.value.tab
    const acted = await world.instance.act('a', {
      tab,
      steps: [
        { do: 'fill', on: byName('textbox', 'Name'), value: { kind: 'text', text: 'Ada' } },
        { do: 'click', on: byName('button', 'Go') },
      ],
    })
    expect(acted).toMatchObject({ kind: 'done', value: { title: 'clicked' } })
    unchanged()
    const read = await world.instance.read('a', { tab, what: 'text', scope: null, cursor: null })
    expect(read).toMatchObject({
      kind: 'done',
      value: { content: expect.stringContaining('plain page') },
    })
    const shot = await world.instance.shot('a', { tab, scope: null, longSide: 1568 })
    expect(shot.kind === 'done' && shot.value.image.bytes.length > 1000).toBe(true)
    unchanged()
  })

  it.each(SEAT_PATHS)('stays put when the page at %s does something by itself', async path => {
    const expected = SEAT_CASES[path]!
    const opened = await world.instance.open('a', {
      tab: null,
      destination: { url: `${site.origin}${path}` },
    })
    if (opened.kind !== 'done') throw new Error(JSON.stringify(opened))
    const tab = opened.value.tab
    const events: PageEvent[] = []
    const acted = await world.instance.act('a', {
      tab,
      steps: [{ do: 'click', on: expected.control }],
    })
    if (acted.kind === 'done') events.push(...acted.value.events)
    await sleep(500)
    const later = await world.instance.act('a', { tab, steps: [{ do: 'press', key: 'Shift' }] })
    expect(later.kind).toBe('done')
    if (later.kind === 'done') events.push(...later.value.events)
    if (expected.heard !== null) expect(events.map(each => each.kind)).toContain(expected.heard)
    unchanged()
    await world.instance.tabs('a', { close: tab })
  })

  it('keeps one identity out of another, and forgets one entirely', async () => {
    const started = await world.backend.start({
      tripped: () => {},
      signal: new AbortController().signal,
    })
    if ('unavailable' in started) throw new Error(started.unavailable)
    const cookie = async (identity: string, query = '') => {
      const page = await started.open(identity, () => true)
      expect(await page.go({ url: `${site.origin}/seat/cookie${query}` })).toBe('arrived')
      const shown = (await page.text(null)).trim()
      await page.close()
      return shown
    }
    try {
      await cookie('one', '?set=1')
      expect(await cookie('one')).toBe('cookie:mark=1')
      expect(await cookie('two')).toBe('cookie:')
      await started.forget('one')
      expect(await cookie('one')).toBe('cookie:')
    } finally {
      await started.stop()
    }
  })
})

describe('a picture of a page', () => {
  it('shows a password field the same whatever it holds, where an ordinary field shows what it holds', async () => {
    const world = await realWorld()
    const pictureWith = async (field: string, text: string): Promise<string> => {
      const opened = await world.instance.open('a', {
        tab: null,
        destination: { url: `${site.origin}/form` },
      })
      if (opened.kind !== 'done') throw new Error(JSON.stringify(opened))
      const tab = opened.value.tab
      const acted = await world.instance.act('a', {
        tab,
        steps: [
          { do: 'fill', on: byName('textbox', field), value: { kind: 'text', text } },
          { do: 'click', on: byName('heading', 'Profile') },
        ],
      })
      if (acted.kind !== 'done') throw new Error(JSON.stringify(acted))
      const shot = await world.instance.shot('a', { tab, scope: null, longSide: 1568 })
      await world.instance.tabs('a', { close: tab })
      if (shot.kind !== 'done') throw new Error(JSON.stringify(shot))
      return Buffer.from(shot.value.image.bytes).toString('base64')
    }
    try {
      expect(await pictureWith('Secret', 'ab12cd3')).toBe(await pictureWith('Secret', 'zz98yx7'))
      expect(await pictureWith('Name', 'ab12cd3')).not.toBe(await pictureWith('Name', 'zz98yx7'))
    } finally {
      await world.dispose()
    }
  })
})

describe('a click at a point of a picture', () => {
  it('lands on the page where the picture shows it, at whatever size the picture was taken', async () => {
    const world = await realWorld()
    try {
      const opened = await world.instance.open('a', {
        tab: null,
        destination: { url: `${site.origin}/board` },
      })
      if (opened.kind !== 'done') throw new Error(JSON.stringify(opened))
      const tab = opened.value.tab
      for (const longSide of [1568, 400]) {
        const shot = await world.instance.shot('a', { tab, scope: null, longSide })
        if (shot.kind !== 'done') throw new Error(JSON.stringify(shot))
        const { width, height } = shot.value.image
        const [x, y] = [Math.floor(width / 3), Math.floor((height * 3) / 4)]
        const acted = await world.instance.act('a', {
          tab,
          steps: [{ do: 'click', on: { by: 'point', x, y } }],
        })
        expect(acted).toMatchObject({ kind: 'done' })
        const read = await world.instance.read('a', {
          tab,
          what: 'text',
          scope: null,
          cursor: null,
        })
        if (read.kind !== 'done') throw new Error(JSON.stringify(read))
        const clicked = /Clicked (\d+),(\d+) in (\d+),(\d+)/.exec(read.value.content)
        if (clicked === null) throw new Error(read.value.content)
        const [px, py, vw, vh] = clicked.slice(1).map(Number) as [number, number, number, number]
        expect(Math.abs(px - (x / width) * vw)).toBeLessThanOrEqual(vw / width + 1)
        expect(Math.abs(py - (y / height) * vh)).toBeLessThanOrEqual(vh / height + 1)
      }
    } finally {
      await world.dispose()
    }
  })
})

describe('keys and the history of a tab', () => {
  it('types with keys into the focused field, refuses a key it does not know, goes back and forward, and answers where there is nowhere to go', async () => {
    const world = await realWorld()
    try {
      const opened = await world.instance.open('a', {
        tab: null,
        destination: { url: `${site.origin}/form` },
      })
      if (opened.kind !== 'done') throw new Error(JSON.stringify(opened))
      const tab = opened.value.tab
      expect(
        await world.instance.act('a', {
          tab,
          steps: [
            { do: 'click', on: byName('textbox', 'Name') },
            { do: 'press', key: 'Shift+A' },
            { do: 'press', key: 'b' },
          ],
        }),
      ).toMatchObject({
        kind: 'done',
        value: { outcomes: [{ kind: 'done' }, { kind: 'done' }, { kind: 'done' }] },
      })
      const read = await world.instance.read('a', {
        tab,
        what: 'structure',
        scope: null,
        cursor: null,
      })
      expect(read.kind === 'done' && read.value.content).toContain('textbox "Name" value="Ab"')
      expect(
        await world.instance.act('a', { tab, steps: [{ do: 'press', key: 'NoSuchKey' }] }),
      ).toMatchObject({
        kind: 'done',
        value: { outcomes: [{ kind: 'refused', reason: 'unsuitable' }] },
      })
      await world.instance.act('a', { tab, steps: [{ do: 'click', on: byName('link', 'Help') }] })
      const back = await world.instance.open('a', { tab, destination: { go: 'back' } })
      expect(back.kind === 'done' && back.value.title).toBe('Profile')
      const forward = await world.instance.open('a', { tab, destination: { go: 'forward' } })
      expect(forward.kind === 'done' && forward.value.title).toBe('Help')
      const fresh = await world.instance.open('a', {
        tab: null,
        destination: { url: `${site.origin}/help` },
      })
      if (fresh.kind !== 'done') throw new Error(JSON.stringify(fresh))
      expect(
        await world.instance.open('a', { tab: fresh.value.tab, destination: { go: 'back' } }),
      ).toMatchObject({ kind: 'done' })
      expect(
        await world.instance.open('a', {
          tab: null,
          destination: { url: 'http://127.0.0.1:9/' },
        }),
      ).toMatchObject({ kind: 'done', value: { outline: [], events: [{ kind: 'not-opened' }] } })
    } finally {
      await world.dispose()
    }
  })
})

describe('a scope released at the instance', () => {
  it('closes its tabs and forgets its cookies on the host, and leaves another scope alone', async () => {
    const world = await realWorld()
    const visit = async (scope: string, query = '') => {
      const opened = await world.instance.open(scope, {
        tab: null,
        destination: { url: `${site.origin}/seat/cookie${query}` },
      })
      if (opened.kind !== 'done') throw new Error(JSON.stringify(opened))
      const read = await world.instance.read(scope, {
        tab: opened.value.tab,
        what: 'text',
        scope: null,
        cursor: null,
      })
      if (read.kind !== 'done') throw new Error(JSON.stringify(read))
      return { tab: opened.value.tab, shown: read.value.content }
    }
    const cookieOf = async (identity: string) => {
      const page = await world.driver()!.open(identity, () => true)
      expect(await page.go({ url: `${site.origin}/seat/cookie` })).toBe('arrived')
      const shown = (await page.text(null)).trim()
      await page.close()
      return shown
    }
    try {
      const kept = await visit('a', '?set=1')
      await visit('b', '?set=2')
      expect((await visit('a')).shown).toContain('cookie:mark=1')
      await world.instance.release('a')
      expect(
        await world.instance.find('a', { tab: kept.tab, query: 'cookie', role: null }),
      ).toMatchObject({ kind: 'rejected', reason: 'closed' })
      expect(await cookieOf('session:a')).toBe('cookie:')
      expect(await cookieOf('session:b')).toBe('cookie:mark=2')
      expect((await visit('b')).shown).toContain('cookie:mark=2')
    } finally {
      await world.dispose()
    }
  })
})

describe('the login state the sessions of a tenant share', () => {
  it('is there in another session and after the browser stopped, and none of it is on the disk', async () => {
    const kept = memoryTenantIdentity()
    const state = realpathSync(mkdtempSync(join(tmpdir(), 'omne-browser-identity-')))
    const visit = async (
      world: RealWorld,
      scope: string,
      identity: BrowserIdentity,
      query = '',
    ) => {
      const opened = await world.instance.open(scope, {
        tab: null,
        destination: { url: `${site.origin}/seat/cookie${query}` },
        identity,
      })
      if (opened.kind !== 'done') throw new Error(JSON.stringify(opened))
      const read = await world.instance.read(scope, {
        tab: opened.value.tab,
        what: 'text',
        scope: null,
        cursor: null,
      })
      if (read.kind !== 'done') throw new Error(JSON.stringify(read))
      return read.value.content
    }
    try {
      const first = await realWorld('run-identity', state, undefined, NO_SECRETS, kept.keep)
      await visit(first, 'a', 'tenant', '?set=identity-41')
      expect(await visit(first, 'b', 'tenant')).toContain('cookie:mark=identity-41')
      expect(await visit(first, 'c', 'session')).not.toContain('identity-41')
      await first.instance.stop()
      expect([...kept.entries.keys()]).toHaveLength(1)
      expect(filesHolding(state, 'identity-41')).toEqual([])
      const second = await realWorld('run-identity', state, undefined, NO_SECRETS, kept.keep)
      try {
        expect(await visit(second, 'd', 'tenant')).toContain('cookie:mark=identity-41')
        expect(await second.instance.clearTenantIdentity()).toBe('cleared')
        expect(await visit(second, 'e', 'tenant')).not.toContain('identity-41')
      } finally {
        await second.instance.stop()
      }
    } finally {
      rmSync(state, { recursive: true, force: true })
    }
  })
})

describe('the cookies of an identity through the driver', () => {
  it('go out whole, come into another identity, and each change of them is told', async () => {
    const world = await realWorld()
    try {
      const opened = await world.instance.open('a', {
        tab: null,
        destination: { url: `${site.origin}/seat/cookie?set=7` },
      })
      if (opened.kind !== 'done') throw new Error(JSON.stringify(opened))
      const driver = world.driver()!
      const told: string[] = []
      driver.onCookies(identity => told.push(identity))
      const page = await driver.open('a', () => true)
      expect(await page.go({ url: `${site.origin}/seat/cookie?set=8` })).toBe('arrived')
      await page.close()
      await vi.waitFor(() => expect(told).toContain('a'), { timeout: 5_000 })
      const out = await driver.export('a')
      expect(out).toMatchObject([{ name: 'mark', value: '8', hostOnly: true }])
      await driver.import('b', out)
      const other = await driver.open('b', () => true)
      expect(await other.go({ url: `${site.origin}/seat/cookie` })).toBe('arrived')
      expect((await other.text(null)).trim()).toBe('cookie:mark=8')
      await other.close()
    } finally {
      await world.dispose()
    }
  })
})

describe('references to what a page replaced', () => {
  it('refuses a reference to an element the page replaced with the same markup', async () => {
    const world = await realWorld()
    try {
      const opened = await world.instance.open('a', {
        tab: null,
        destination: { url: `${site.origin}/seat/replace` },
      })
      if (opened.kind !== 'done') throw new Error(JSON.stringify(opened))
      const ref = opened.value.outline.find(item => item.name === 'Again')?.ref
      if (ref === undefined) throw new Error('no reference to the button')
      const click = { do: 'click' as const, on: { by: 'ref' as const, ref } }
      expect(
        await world.instance.act('a', { tab: opened.value.tab, steps: [click] }),
      ).toMatchObject({ kind: 'done' })
      expect(
        await world.instance.act('a', { tab: opened.value.tab, steps: [click] }),
      ).toMatchObject({
        kind: 'done',
        value: { outcomes: [{ kind: 'refused', reason: 'stale' }] },
      })
    } finally {
      await world.dispose()
    }
  })
})

describe('the browser process ends with whoever started it', () => {
  it('is gone with all its helpers within two seconds of its starter being killed', async () => {
    const holder = spawn(
      process.execPath,
      ['--experimental-strip-types', join(import.meta.dirname, 'support', 'hold.ts'), site.origin],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    )
    const line = await new Promise<string>(resolve =>
      holder.stdout.once('data', (chunk: Buffer) => resolve(chunk.toString())),
    )
    const { opened, processes } = JSON.parse(line) as {
      opened: { kind: string }
      processes: number[]
    }
    expect(opened.kind).toBe('done')
    expect(processes.length).toBeGreaterThan(1)
    const killed = Date.now()
    holder.kill('SIGKILL')
    while (processes.some(alive) && Date.now() - killed < 5_000) await sleep(20)
    expect(processes.filter(alive)).toEqual([])
    expect(Date.now() - killed).toBeLessThan(2_000)
  })
})

describe('a mark another worker writes', () => {
  it('stops a running browser within two seconds, and none starts after it in that run', async () => {
    const state = realpathSync(mkdtempSync(join(tmpdir(), 'omne-browser-mark-')))
    const holder = spawn(
      process.execPath,
      [
        '--experimental-strip-types',
        join(import.meta.dirname, 'support', 'hold.ts'),
        site.origin,
        state,
        'run-mark',
      ],
      { stdio: ['pipe', 'pipe', 'inherit'] },
    )
    try {
      const next = lines(holder)
      const held = JSON.parse(await next()) as { opened: { kind: string }; processes: number[] }
      expect(held.opened.kind).toBe('done')
      const marked = Date.now()
      seatMarkAt(state, 'run-mark').write('window-shown', new Date(0).toISOString())
      while (held.processes.some(alive) && Date.now() - marked < 5_000) await sleep(20)
      expect(held.processes.filter(alive)).toEqual([])
      expect(Date.now() - marked).toBeLessThan(2_000)
      holder.stdin.write('again\n')
      const later = JSON.parse(await next()) as {
        opened: { kind: string; reason?: string }
        processes: number[]
      }
      expect(later.opened).toMatchObject({ kind: 'rejected', reason: 'unavailable' })
      expect(later.processes).toEqual([])
    } finally {
      holder.kill('SIGKILL')
      rmSync(state, { recursive: true, force: true })
    }
  })
})

describe('the seat checks of the backend itself', () => {
  it('keeps the browser running while the person copies something of their own', async ({
    skip,
  }) => {
    skip(!pasteboardIsPlainText(), 'the pasteboard holds more than plain text: it is not touched')
    const world = await realWorld('run-paste')
    try {
      const opened = await world.instance.open('a', {
        tab: null,
        destination: { url: `${site.origin}/seat/plain` },
      })
      if (opened.kind !== 'done') throw new Error(JSON.stringify(opened))
      const before = readSeat([]).pasteboard
      const copied = copyAgain()
      for (let times = 0; times < 5; times += 1)
        expect(
          await world.instance.act('a', {
            tab: opened.value.tab,
            steps: [{ do: 'press', key: 'Shift' }],
          }),
        ).toMatchObject({ kind: 'done' })
      await copied
      expect(readSeat([]).pasteboard).toBeGreaterThan(before)
      expect(seatMarkAt(world.stateDirectory, 'run-paste').read()).toBeUndefined()
      expect(hostProcesses().filter(alive)).toHaveLength(1)
    } finally {
      await world.dispose()
    }
  })

  it('refuses a browser that fails its seat check after it starts, and marks the machine', async () => {
    const world = await realWorld('run-check', undefined, {
      ...macosSeatProbe,
      appType: async () => 'Foreground',
    })
    try {
      const opened = await world.instance.open('a', {
        tab: null,
        destination: { url: `${site.origin}/seat/plain` },
      })
      expect(opened).toMatchObject({ kind: 'rejected', reason: 'unavailable' })
      expect(seatMarkAt(world.stateDirectory, 'run-check').read()).toBe('self-check-failed')
      expect(hostProcesses()).toEqual([])
    } finally {
      await world.dispose()
    }
  })

  it('merges same-process child iframe controls and projects clicks into top-viewport coordinates', async () => {
    const world = await realWorld()
    try {
      const opened = await world.instance.open('a', {
        tab: null,
        destination: { url: `${site.origin}/extra/iframe-parent` },
      })
      expect(opened.kind).toBe('done')
      if (opened.kind !== 'done') return
      const tab = opened.value.tab
      const foundInput = await world.instance.find('a', {
        tab,
        query: 'Child Code',
        role: null,
      })
      const foundSelect = await world.instance.find('a', {
        tab,
        query: 'Child Tier',
        role: null,
      })
      const foundBtn = await world.instance.find('a', {
        tab,
        query: 'Apply',
        role: 'button',
      })
      expect(foundInput.kind === 'done' && foundInput.value.items.length).toBeGreaterThan(0)
      expect(foundSelect.kind === 'done' && foundSelect.value.items.length).toBeGreaterThan(0)
      expect(foundBtn.kind === 'done' && foundBtn.value.items.length).toBeGreaterThan(0)
      if (foundInput.kind !== 'done' || foundSelect.kind !== 'done' || foundBtn.kind !== 'done')
        return
      const acted = await world.instance.act('a', {
        tab,
        steps: [
          {
            do: 'fill',
            on: { by: 'ref', ref: foundInput.value.items[0]!.ref },
            value: { kind: 'text', text: 'IFR-42' },
          },
          {
            do: 'select',
            on: { by: 'ref', ref: foundSelect.value.items[0]!.ref },
            option: 'Pro Annual',
          },
          { do: 'click', on: { by: 'ref', ref: foundBtn.value.items[0]!.ref } },
        ],
      })
      expect(acted.kind).toBe('done')
      const read = await world.instance.read('a', {
        tab,
        what: 'text',
        scope: null,
        cursor: null,
      })
      expect(read).toMatchObject({
        kind: 'done',
        value: { content: expect.stringContaining('DONE:IFR-42-pro') },
      })
    } finally {
      await world.dispose()
    }
  })

  it('selects an option from a custom ARIA combobox popup', async () => {
    const world = await realWorld()
    try {
      const opened = await world.instance.open('a', {
        tab: null,
        destination: { url: `${site.origin}/extra/combobox` },
      })
      expect(opened.kind).toBe('done')
      if (opened.kind !== 'done') return
      const tab = opened.value.tab
      const found = await world.instance.find('a', {
        tab,
        query: 'Tier',
        role: null,
      })
      expect(found.kind === 'done' && found.value.items.length).toBeGreaterThan(0)
      if (found.kind !== 'done') return
      const acted = await world.instance.act('a', {
        tab,
        steps: [
          {
            do: 'select',
            on: { by: 'ref', ref: found.value.items[0]!.ref },
            option: 'Enterprise',
          },
        ],
      })
      expect(acted.kind).toBe('done')
      const read = await world.instance.read('a', {
        tab,
        what: 'text',
        scope: null,
        cursor: null,
      })
      expect(read).toMatchObject({
        kind: 'done',
        value: { content: expect.stringContaining('TIER:Enterprise') },
      })
    } finally {
      await world.dispose()
    }
  })

  it('promotes clickable divs into the outline, settles in-flight fetches, and reads informative img alt text', async () => {
    const world = await realWorld()
    try {
      const opened = await world.instance.open('a', {
        tab: null,
        destination: { url: `${site.origin}/extra/graft-and-alt` },
      })
      expect(opened.kind).toBe('done')
      if (opened.kind !== 'done') return
      const tab = opened.value.tab
      const promoted = opened.value.outline.find(i => i.name.includes('Thursday, July 18'))
      expect(promoted?.role).toBe('button')
      const acted = await world.instance.act('a', {
        tab,
        steps: [{ do: 'click', on: { by: 'ref', ref: promoted!.ref } }],
      })
      expect(acted.kind).toBe('done')
      const read = await world.instance.read('a', {
        tab,
        what: 'text',
        scope: null,
        cursor: null,
      })
      expect(read).toMatchObject({
        kind: 'done',
        value: {
          content: expect.stringMatching(
            /FETCH-SETTLED:2024-07-18[\s\S]*\[img: d\/dx\(x\^2\) = 11\.2\]/u,
          ),
        },
      })
    } finally {
      await world.dispose()
    }
  })

  it('opens a page once its scripts have drawn something, and one that has none to draw it at once', async () => {
    const world = await realWorld()
    try {
      const open = (path: string) =>
        world.instance.open('a', { tab: null, destination: { url: `${site.origin}${path}` } })
      const drawn = await open('/extra/late')
      if (drawn.kind !== 'done') throw new Error(JSON.stringify(drawn))
      expect(drawn.value.outline.map(each => each.name)).toContain('Late')
      const began = Date.now()
      expect((await open('/extra/nothing')).kind).toBe('done')
      expect(Date.now() - began).toBeLessThan(3_000)
    } finally {
      await world.dispose()
    }
  })

  it.each([
    ['a click', { do: 'click', on: byName('button', 'Go') }],
    ['a key', { do: 'press', key: 'Enter' }],
  ] as const)('reports the page %s led to, though it took its time to come', async (_, step) => {
    const world = await realWorld()
    try {
      const opened = await world.instance.open('a', {
        tab: null,
        destination: { url: `${site.origin}/extra/to-slow` },
      })
      if (opened.kind !== 'done') throw new Error(JSON.stringify(opened))
      const word = { do: 'fill', on: byName('textbox', 'Word') } as const
      expect(
        await world.instance.act('a', {
          tab: opened.value.tab,
          steps: [{ ...word, value: { kind: 'text', text: 'x' } }, step],
        }),
      ).toMatchObject({ kind: 'done', value: { title: 'came' } })
    } finally {
      await world.dispose()
    }
  })

  it('routes traffic through an authenticated upstream proxy without leaking credentials on argv and preserves link hrefs', async () => {
    const seenAuth: string[] = []
    const expectedAuth = `Basic ${Buffer.from('res-user:s3cr3t-pass').toString('base64')}`
    const proxyServer = createHttpServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(
        '<div data-asin="B09TEST777"><a href="http://residential-check.invalid/dp/B09TEST777/ref=sr_1_1">Proxied Item</a><input type="password" value="top-secret"></div><p>PROXIED-OK:US-RESIDENTIAL</p>',
      )
    })
    proxyServer.on('connect', (req, socket) => {
      const auth = req.headers['proxy-authorization'] ?? ''
      seenAuth.push(String(auth))
      if (auth !== expectedAuth)
        socket.end(
          'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="ResidentialProxy"\r\nContent-Length: 0\r\n\r\n',
        )
      else {
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
        proxyServer.emit('connection', socket)
      }
    })
    await new Promise<void>(resolve => proxyServer.listen(0, '127.0.0.1', resolve))
    const proxyPort = (proxyServer.address() as AddressInfo).port
    const world = await realWorld('run-proxy', undefined, undefined, NO_SECRETS, undefined, {
      server: `http://res-user:s3cr3t-pass@127.0.0.1:${String(proxyPort)}`,
    })
    try {
      const opened = await world.instance.open('a', {
        tab: null,
        destination: { url: 'http://residential-check.invalid/catalog' },
      })
      expect(opened.kind).toBe('done')
      if (opened.kind !== 'done') return
      const tab = opened.value.tab
      const pids = hostProcesses()
      expect(pids.length).toBeGreaterThan(0)
      const argsOut = execFileSync('ps', ['-o', 'command=', '-p', pids.join(',')], {
        encoding: 'utf8',
      })
      expect(argsOut).not.toContain('s3cr3t-pass')
      expect(seenAuth).toContain(expectedAuth)
      const textRead = await world.instance.read('a', {
        tab,
        what: 'text',
        scope: null,
        cursor: null,
      })
      expect(textRead).toMatchObject({
        kind: 'done',
        value: { content: expect.stringContaining('PROXIED-OK:US-RESIDENTIAL') },
      })
      const structRead = await world.instance.read('a', {
        tab,
        what: 'structure',
        scope: null,
        cursor: null,
      })
      expect(structRead).toMatchObject({
        kind: 'done',
        value: {
          content: expect.stringContaining(
            'link "Proxied Item" value="http://residential-check.invalid/dp/B09TEST777/ref=sr_1_1"',
          ),
        },
      })
      expect(structRead).toMatchObject({
        kind: 'done',
        value: {
          content: expect.not.stringContaining('top-secret'),
        },
      })
    } finally {
      await world.dispose()
      await new Promise<void>(resolve => proxyServer.close(() => resolve()))
    }
  })
})

describe('what this machine has', () => {
  it('diagnoses the packaged host as usable', async () => {
    const executable = packagedHost()
    expect(
      await diagnoseBrowser('darwin', {
        host: () => ({ executable, stateDirectory: '/nonexistent-state' }),
        run: 'run-diagnose',
        clock: () => new Date(0).toISOString(),
        log: () => {},
      }),
    ).toEqual({
      platform: 'darwin',
      backend: 'macos',
      executable,
      problem: null,
      seatTouched: null,
    })
  })
})
