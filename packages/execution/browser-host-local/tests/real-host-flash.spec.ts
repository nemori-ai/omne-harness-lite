/** @module-tag slow */
// Slow, and shown on the screen for a moment: these are run once, after the person was told, with
// OMNE_BROWSER_FLASH=1. Without it every case here says why it did not run.
import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { SEAT_MARK_FILE } from '../src/seat-mark.ts'
import {
  alive,
  appType,
  hostProcesses,
  readSeat,
  realWorld,
  serveSite,
  type Site,
} from './support/real.ts'

const flash = process.platform === 'darwin' && process.env['OMNE_BROWSER_FLASH'] === '1'
beforeEach(({ skip }) =>
  skip(!flash, 'shows on the screen: run once with OMNE_BROWSER_FLASH=1 after telling the person'),
)

let site: Site
const spawned: ChildProcess[] = []
const dirs: string[] = []
beforeAll(async () => {
  if (flash) site = await serveSite()
})
afterEach(() => {
  for (const child of spawned.splice(0)) if (child.exitCode === null) child.kill('SIGKILL')
})
afterAll(async () => {
  await site?.close()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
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

describe('a touched seat stops every browser of the machine', () => {
  it('stops this browser, marks the machine, stops a browser of another process within two seconds, and starts none after', async () => {
    const state = realpathSync(mkdtempSync(join(tmpdir(), 'omne-browser-trip-')))
    dirs.push(state)
    const world = await realWorld('run-trip', state)
    const other = spawn(
      process.execPath,
      [
        '--experimental-strip-types',
        join(import.meta.dirname, 'support', 'hold.ts'),
        site.origin,
        state,
        'run-trip',
      ],
      { stdio: ['pipe', 'pipe', 'inherit'] },
    )
    spawned.push(other)
    const next = lines(other)
    const held = JSON.parse(await next()) as { opened: { kind: string }; processes: number[] }
    expect(held.opened.kind).toBe('done')
    try {
      const opened = await world.instance.open('a', {
        tab: null,
        destination: { url: `${site.origin}/seat/plain` },
      })
      expect(opened.kind).toBe('done')
      const ours = hostProcesses()
      const touched = Date.now()
      execFileSync('osascript', [
        '-l',
        'JavaScript',
        '-e',
        `ObjC.import('AppKit'); $.NSRunningApplication.runningApplicationWithProcessIdentifier(${String(ours[0])}).activateWithOptions($.NSApplicationActivateIgnoringOtherApps)`,
      ])
      while (ours.some(alive) && Date.now() - touched < 5_000) await sleep(20)
      expect(ours.filter(alive)).toEqual([])
      expect(JSON.parse(readFileSync(join(state, SEAT_MARK_FILE), 'utf8'))).toMatchObject({
        run: 'run-trip',
        which: 'became-active',
      })
      while (held.processes.some(alive) && Date.now() - touched < 5_000) await sleep(20)
      expect(held.processes.filter(alive)).toEqual([])
      expect(Date.now() - touched).toBeLessThan(2_000 + 1_000)
      const again = await world.instance.open('a', {
        tab: null,
        destination: { url: `${site.origin}/seat/plain` },
      })
      expect(again).toMatchObject({ kind: 'rejected', reason: 'unavailable' })
      other.stdin!.write('again\n')
      const later = JSON.parse(await next()) as {
        opened: { kind: string; reason?: string }
        processes: number[]
      }
      expect(later.opened).toMatchObject({ kind: 'rejected', reason: 'unavailable' })
      expect(later.processes).toEqual([])
    } finally {
      await world.dispose()
    }
  })
})

describe('the seat check can see a browser that does take the seat', () => {
  it('reads a headed Chrome as in the Dock, in front and on the screen', async () => {
    const profile = realpathSync(mkdtempSync(join(tmpdir(), 'omne-headed-chrome-')))
    dirs.push(profile)
    const chrome = spawn(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      [
        `--user-data-dir=${profile}`,
        '--no-first-run',
        '--no-default-browser-check',
        `${site.origin}/seat/plain`,
      ],
      { stdio: 'ignore' },
    )
    spawned.push(chrome)
    const pid = chrome.pid!
    // A Chrome just updated takes longer than three seconds to be in the app list on this machine.
    const { type, windows } = await vi.waitFor(
      () => {
        const read = { type: appType(pid), windows: readSeat([pid]).windows }
        if (read.type === undefined || read.windows === 0) throw new Error('not up yet')
        return read
      },
      { timeout: 20_000, interval: 250 },
    )
    chrome.kill('SIGKILL')
    expect(type).toBe('Foreground')
    expect(windows).toBeGreaterThan(0)
  })
})

describe('a page that asks to choose a file', () => {
  it('shows no file chooser, and the agent hears that one was refused', async () => {
    const world = await realWorld()
    try {
      const before = readSeat([])
      const opened = await world.instance.open('a', {
        tab: null,
        destination: { url: `${site.origin}/seat/file-input` },
      })
      if (opened.kind !== 'done') throw new Error(JSON.stringify(opened))
      const acted = await world.instance.act('a', {
        tab: opened.value.tab,
        steps: [{ do: 'click', on: { by: 'name', role: 'button', name: 'Choose' } }],
      })
      await sleep(500)
      const later = await world.instance.act('a', {
        tab: opened.value.tab,
        steps: [{ do: 'press', key: 'Shift' }],
      })
      const events = [acted, later].flatMap(each => (each.kind === 'done' ? each.value.events : []))
      expect(events.map(each => each.kind)).toContain('chooser-refused')
      const hosts = hostProcesses()
      const now = readSeat(hosts)
      expect(hosts).not.toContain(now.front)
      expect(now.windows).toBe(0)
      expect(now.front).toBe(before.front)
    } finally {
      await world.dispose()
    }
  })
})

describe('a window the person asked for', () => {
  const until = async (done: () => boolean, what: string) => {
    for (const end = Date.now() + 5_000; Date.now() < end; await sleep(20)) if (done()) return
    throw new Error(`${what} did not happen within five seconds`)
  }

  it("shows in front as the person's, stays out of the app list, and gives the front back when hidden", async () => {
    const world = await realWorld()
    try {
      const before = readSeat([]).front
      const opened = await world.instance.open('a', {
        tab: null,
        destination: { url: `${site.origin}/seat/plain` },
      })
      if (opened.kind !== 'done') throw new Error(JSON.stringify(opened))
      const tab = opened.value.tab
      const hosts = hostProcesses()
      const main = hosts[0]!
      expect(await world.instance.show(tab, 'yes')).toBe('shown')
      await until(() => readSeat(hosts).front === main, 'the shown window in front')
      expect(appType(main)).toBe('UIElement')
      expect(readSeat(hosts).windows).toBe(1)
      expect(await world.instance.hide(tab)).toBe('hidden')
      await until(() => readSeat(hosts).front === before, 'the front back to where it was')
      expect(readSeat(hosts).windows).toBe(0)
      expect(world.log.filter(line => line.includes('the seat was touched'))).toEqual([])
    } finally {
      await world.dispose()
    }
  })

  it('hidden before it came to the front, gives the front back and touches no seat', async () => {
    const world = await realWorld()
    try {
      const before = readSeat([]).front
      const opened = await world.instance.open('a', {
        tab: null,
        destination: { url: `${site.origin}/seat/plain` },
      })
      if (opened.kind !== 'done') throw new Error(JSON.stringify(opened))
      const tab = opened.value.tab
      const hosts = hostProcesses()
      expect(await world.instance.show(tab, 'yes')).toBe('shown')
      expect(await world.instance.hide(tab)).toBe('hidden')
      // The activation the show asked for may land after the hide; a second is long past it.
      await sleep(1_000)
      expect(readSeat(hosts)).toMatchObject({ front: before, windows: 0 })
      expect(world.log.filter(line => line.includes('the seat was touched'))).toEqual([])
      expect(await world.instance.giveBack(tab, null)).toBe('returned')
      const read = await world.instance.read('a', { tab, what: 'text', scope: null, cursor: null })
      expect(read.kind).toBe('done')
    } finally {
      await world.dispose()
    }
  })
})
