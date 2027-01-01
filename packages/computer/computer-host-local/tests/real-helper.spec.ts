/** @module-tag slow */
// Slow: starts the native helper and windows of the testbed on the screen, and reads them. Build both first:
// `node scripts/build.ts` in computer-testbed, `node scripts/build.ts --trial` in computer-helper.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { DesktopEyes, SeenElement } from '@omne-harness/computer'
import { type Told } from '@omne-harness/computer-testbed'
import { SUBJECT } from '@omne-harness/computer-testbed/apps'
import { MAY_USE_THE_SCREEN, Stage } from '@omne-harness/computer-testbed/stage'
import { screenBackendFor } from '@omne-harness/screen'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Helper, helperEyes, launchBySystem } from '../src/index.ts'
import { keepsToThePort } from './conformance.ts'

const TRIAL = join(import.meta.dirname, '../../computer-helper/out/trial/OMNE Trial Helper.app')
const ending: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const end of ending.splice(0)) await end()
})

function helperHere() {
  let socket = ''
  const launch = launchBySystem(TRIAL)
  const helper = new Helper({
    launch(path, token) {
      socket = path
      return launch(path, token)
    },
  })
  ending.push(() => helper.close())
  /** Only this run of it: nothing else has this path in its arguments. */
  const process = (...columns: readonly string[]) => {
    try {
      const pid = execFileSync('pgrep', ['-f', socket], { encoding: 'utf8' }).trim()
      return execFileSync('ps', ['-o', columns.map(one => `${one}=`).join(','), '-p', pid], {
        encoding: 'utf8',
      }).trim()
    } catch {
      return ''
    }
  }
  return { helper, eyes: helperEyes(helper), process }
}

async function subject(options: Readonly<Record<string, string | number>>) {
  const stage = new Stage()
  ending.push(() => stage.close())
  const { window } = await stage.subject(options)
  const { eyes } = helperHere()
  const app = (await eyes.apps()).find(({ app: { name } }) => name === SUBJECT.name)!
  return { eyes, app, window }
}
async function lookOf(eyes: DesktopEyes, run: string) {
  const windows = await eyes.windows(run)
  if (typeof windows === 'string') throw new Error(windows)
  const look = await eyes.look(windows[0]!.id, null)
  if (look.kind !== 'seen') throw new Error(look.kind)
  return { ...look, window: windows[0]!.id }
}

/** A picture as the points of it are told apart, read by a program of the system. */
function bitmapOf(png: Uint8Array) {
  const place = realpathSync(mkdtempSync(join(tmpdir(), 'omne-picture-')))
  try {
    writeFileSync(join(place, 'a.png'), png)
    const [from, to] = [join(place, 'a.png'), join(place, 'a.bmp')]
    execFileSync('sips', ['-s', 'format', 'bmp', from, '--out', to], { stdio: 'ignore' })
    const bitmap = readFileSync(to)
    const [start, width, height] = [10, 18, 22].map(at => bitmap.readInt32LE(at)) as [
      number,
      number,
      number,
    ]
    const depth = bitmap.readUInt16LE(28) / 8
    const line = Math.ceil((width * depth) / 4) * 4
    const redAt = (x: number, y: number) => {
      const row = height > 0 ? height - 1 - y : y
      return bitmap[start + row * line + x * depth + 2]!
    }
    return { width, height: Math.abs(height), redAt }
  } finally {
    rmSync(place, { recursive: true, force: true })
  }
}

/** The different values of red in one part of a picture. */
function shadesIn(
  png: Uint8Array,
  part: Readonly<{ x: number; y: number; width: number; height: number }>,
): readonly number[] {
  const { redAt } = bitmapOf(png)
  const shades = new Set<number>()
  for (let y = Math.ceil(part.y); y < part.y + part.height; y += 1)
    for (let x = Math.ceil(part.x); x < part.x + part.width; x += 1) shades.add(redAt(x, y))
  return [...shades].sort((a, b) => a - b)
}

/** The share of points that are plainly not the same in two pictures of one size. */
function unlike(one: Uint8Array, other: Uint8Array): number {
  const [a, b] = [bitmapOf(one), bitmapOf(other)]
  let different = 0
  for (let y = 0; y < a.height; y += 1)
    for (let x = 0; x < a.width; x += 1)
      if (Math.abs(a.redAt(x, y) - b.redAt(x, y)) > 8) different += 1
  return different / (a.width * a.height)
}

describe('the eyes on this machine', { skip: !MAY_USE_THE_SCREEN }, () => {
  keepsToThePort(async () => {
    const { eyes, app, window } = await subject({ show: 'twin' })
    return {
      eyes,
      key: app.app.key,
      words: 'Twin',
      async reopen() {
        window.signal('USR1')
        await window.first('again')
      },
    }
  })

  /** What a kind of control of the test window is told as, and what of it its value becomes. */
  const TOLD_AS: Readonly<Record<string, Readonly<{ role: string; value?: RegExp | string }>>> = {
    'static text': { role: 'static text' },
    'text field': { role: 'text field' },
    'secure text field': { role: 'password field', value: '[password]' },
    'text area': { role: 'text area' },
    button: { role: 'button' },
    'disabled button': { role: 'button' },
    checkbox: { role: 'check box' },
    'radio button': { role: 'radio button' },
    'pop up button': { role: 'pop up button' },
    'combo box': { role: 'combo box' },
    'date picker': { role: 'date time area', value: /^2020-09-13T/ },
    slider: { role: 'slider' },
    'level indicator': { role: 'level indicator' },
  }

  it('tell every control as its window says it holds it, and of a password only that there is one', async () => {
    const { eyes, app, window } = await subject({ show: 'controls' })
    const told = (await window.first('truth'))['controls'] as readonly Told[]
    const { elements, complete } = await lookOf(eyes, app.run!)
    expect(complete).toBe(true)
    const one = (name: string, role?: string) =>
      elements.find(each => each.name === name && (role === undefined || each.role === role))
    const plain = told.filter(({ kind }) => kind in TOLD_AS)
    expect(plain).toHaveLength(told.length - 4)
    for (const { kind, name, value } of plain) {
      const as = TOLD_AS[kind]!
      const seen = one(name === '' ? value : name, as.role)
      expect(seen, `${kind} ${name}`).toBeDefined()
      if (kind === 'static text') continue
      const wanted = as.value ?? (value === '' ? null : value)
      if (wanted instanceof RegExp) expect(seen!.value).toMatch(wanted)
      else expect(seen!.value).toBe(wanted)
    }
    expect(one('Not now')!.states).toContain('disabled')
    expect(
      elements.flatMap(each => (each.value === '1' && each.name !== '' ? [each.name] : [])),
    ).toEqual(['Express', 'Morning', 'Week'])
    expect(JSON.stringify(elements)).not.toContain('hunter')
    const values = elements.map(each => each.value ?? each.name)
    expect(values).toEqual(expect.arrayContaining(['Amount', 'Item 40', '5000', 'Fruit', 'Plums']))
  })

  it('paint over a password field in the picture, all of it and nothing else', async () => {
    const { eyes, app, window } = await subject({ show: 'controls' })
    const told = (await window.first('truth'))['controls'] as readonly Told[]
    const { window: id } = await lookOf(eyes, app.run!)
    const picture = await eyes.picture(id, null, 760)
    if (typeof picture === 'string') throw new Error(picture)
    const shadesOf = (name: string) => {
      const [x, y, width, height] = told.find(one => one.id === name)!.box
      return shadesIn(picture.image.bytes, { x, y, width, height })
    }
    expect(shadesOf('secret')).toHaveLength(1)
    expect(shadesOf('field').length).toBeGreaterThan(3)
  })

  it('paint over a password field that a table of thousands of cells comes before', async () => {
    const { eyes, app, window } = await subject({ show: 'controls', rows: 3000 })
    const told = (await window.first('truth'))['controls'] as readonly Told[]
    const { window: id } = await lookOf(eyes, app.run!)
    const picture = await eyes.picture(id, null, 760)
    if (typeof picture === 'string') throw new Error(picture)
    const [x, y, width, height] = told.find(one => one.id === 'secret')!.box
    expect(shadesIn(picture.image.bytes, { x, y, width, height })).toHaveLength(1)
  })

  it('say of an application that hangs that it does not answer, keep nobody else waiting, and know its window again', async () => {
    const { eyes, app, window } = await subject({ show: 'controls' })
    const { window: id, elements } = await lookOf(eyes, app.run!)
    window.signal('STOP')
    try {
      const began = performance.now()
      const hanging = Promise.all([
        eyes.windows(app.run!),
        eyes.look(id, null),
        eyes.picture(id, null, 100),
        eyes.site(id),
      ])
      expect((await eyes.screens()).length).toBeGreaterThan(0)
      expect((await eyes.apps()).length).toBeGreaterThan(10)
      expect(performance.now() - began).toBeLessThan(1500)
      expect(await hanging).toEqual(['no-answer', { kind: 'no-answer' }, 'no-answer', null])
      expect(performance.now() - began).toBeLessThan(15_000)
    } finally {
      window.signal('CONT')
    }
    const again = await eyes.look(id, null)
    if (again.kind !== 'seen') throw new Error(again.kind)
    expect(again.elements.map(each => each.id)).toEqual(elements.map(each => each.id))
  })

  it('call what a look was cut short of by the name it had, once it is seen again', async () => {
    const { eyes, app, window } = await subject({ show: 'controls', rows: 3000 })
    const { window: id, elements } = await lookOf(eyes, app.run!)
    let seen = elements.length
    // It hangs in the middle of a look: sooner each time until it does not come to the end of it.
    for (let after = 160; seen === elements.length && after > 0; after -= 10) {
      const looking = eyes.look(id, null)
      await sleep(after)
      window.signal('STOP')
      const cut = await looking.finally(() => window.signal('CONT'))
      if (cut.kind === 'seen') seen = cut.elements.length
    }
    expect(seen, 'one was cut short').toBeLessThan(elements.length)
    const again = await eyes.look(id, null)
    if (again.kind !== 'seen') throw new Error(again.kind)
    expect(again.elements.map(each => each.id)).toEqual(elements.map(each => each.id))
  })

  it('leave out of a long table what does not fit, say so, and read it on when asked for it alone', async () => {
    const { eyes, app } = await subject({ show: 'controls', rows: 3000 })
    const { elements, complete, window } = await lookOf(eyes, app.run!)
    const table = elements.find(({ role }) => role === 'table')!
    expect({ complete, states: table.states }).toEqual({
      complete: false,
      states: ['showing 1-200 of 3000'],
    })
    expect(elements.some(({ value }) => value === 'Fruit')).toBe(true)
    const began = performance.now()
    const alone = await eyes.look(window, table.id)
    const took = performance.now() - began
    if (alone.kind !== 'seen') throw new Error(alone.kind)
    process.stdout.write(
      `${alone.elements.length} elements of one table in ${took.toFixed(0)} ms\n`,
    )
    expect(alone.elements.length).toBeGreaterThan(3000)
    if (alone.complete) expect(alone.elements.some(({ value }) => value === 'Item 3000')).toBe(true)
  })

  it('find no structure in what only draws itself, and give its picture', async () => {
    const { eyes, app } = await subject({ show: 'canvas' })
    const { elements, building, window } = await lookOf(eyes, app.run!)
    expect({ elements, building }).toEqual({
      elements: [] satisfies SeenElement[],
      building: false,
    })
    expect(typeof (await eyes.picture(window, null, 800))).toBe('object')
  })
})

it(
  'do not take a window for one that eyes before them told of',
  { skip: !MAY_USE_THE_SCREEN },
  async () => {
    const { eyes, app } = await subject({ show: 'twin' })
    const { window } = await lookOf(eyes, app.run!)
    for (const end of ending.splice(1)) await end()
    const { eyes: later } = helperHere()
    const readiness = await later.readiness()
    expect(readiness.kind).toBe('ready')
    await later.windows(app.run!)
    expect(await later.look(window, null)).toEqual({ kind: 'gone' })
  },
)

/** Whether the system lets whoever runs the tests take pictures, which the helper has a permission of its own for. */
const mayPicture = () =>
  execFileSync(
    '/usr/bin/osascript',
    [
      '-l',
      'JavaScript',
      '-e',
      "ObjC.import('CoreGraphics'); ObjC.bindFunction('CGPreflightScreenCaptureAccess', ['bool', []]); $.CGPreflightScreenCaptureAccess()",
    ],
    { encoding: 'utf8' },
  ).trim() === 'true'

describe('the screens of this machine', { skip: !MAY_USE_THE_SCREEN }, () => {
  /** The place of the test window on its screen, and the picture of that place with some windows named. */
  async function placeOf(eyes: DesktopEyes, run: string) {
    const shown = await eyes.shown()
    const mine = shown.find(each => each.of === 'app' && each.run === run)!
    const { bounds } = mine
    const screen = (await eyes.screens()).find(({ origin, pixels, scale }) => {
      const [x, y] = [bounds.x - origin.x, bounds.y - origin.y]
      return x >= 0 && y >= 0 && x < pixels.width / scale && y < pixels.height / scale
    })!
    const part = {
      x: Math.round((bounds.x - screen.origin.x) * screen.scale),
      y: Math.round((bounds.y - screen.origin.y) * screen.scale),
      width: Math.floor(bounds.width * screen.scale),
      height: Math.floor(bounds.height * screen.scale),
    }
    const picture = async (windows: readonly string[]) => {
      const frame = await eyes.frame(screen.id, part, windows)
      if (frame === 'gone') throw new Error(frame)
      return frame.png
    }
    return { shown: shown.map(({ window }) => window), mine: mine.window, screen, part, picture }
  }

  it('show the window that is named and what is behind one that is not, though it came up only after the others were named', async () => {
    const { eyes, app, window } = await subject({ show: 'twin' })
    const { shown, mine, picture } = await placeOf(eyes, app.run!)
    const others = shown.filter(each => each !== mine)
    const [all, without] = [await picture(shown), await picture(others)]
    expect(unlike(all, without)).toBeGreaterThan(0.05)
    window.signal('USR1')
    await window.first('again')
    await vi.waitFor(
      async () => {
        const [now] = (await eyes.shown()).filter(each => each.of === 'app' && each.run === app.run)
        expect(now?.window ?? mine).not.toBe(mine)
      },
      { timeout: 3000, interval: 50 },
    )
    expect(unlike(await picture(others), without)).toBeLessThan(0.01)
  })

  it('are pictured as the system itself pictures them, and about as fast', async context => {
    if (!mayPicture()) return context.skip('whoever runs this may not take pictures of the screen')
    const { eyes, app } = await subject({ show: 'controls' })
    const { shown, screen, part, picture } = await placeOf(eyes, app.run!)
    const library = (await screenBackendFor(process.platform))!
    const theirs = await library.capture({ screen: screen.id, region: part })
    if (theirs === 'not-found') throw new Error(theirs)
    expect(unlike(await picture(shown), theirs.png)).toBeLessThan(0.001)
    const whole = { x: 0, y: 0, ...screen.pixels }
    const times: number[] = []
    for (let round = 0; round < 5; round += 1) {
      const began = performance.now()
      await eyes.frame(screen.id, whole, shown)
      times.push(performance.now() - began)
    }
    const fastest = Math.min(...times)
    process.stdout.write(`a whole screen in ${fastest.toFixed(0)} ms at best of five\n`)
    expect(fastest).toBeLessThan(500)
  })
})

describe('the native helper', { skip: !MAY_USE_THE_SCREEN }, () => {
  it('is started by the system, has no place in the Dock, holds both permissions, and names applications within a second', async () => {
    const { eyes, process } = helperHere()
    expect(await eyes.readiness()).toEqual({ kind: 'ready', missing: [] })
    const [parent, pid] = process('ppid', 'pid').split(/\s+/)
    expect(parent).toBe('1')
    expect(
      execFileSync('lsappinfo', ['info', '-only', 'ApplicationType', pid!], { encoding: 'utf8' }),
    ).toContain('UIElement')
    const began = performance.now()
    expect((await eyes.apps()).length).toBeGreaterThan(10)
    expect(performance.now() - began).toBeLessThan(1000)
  })

  it('keeps nothing of the lines it has read: a window watched for hours sends one for each picture', async () => {
    const { helper, process } = helperHere()
    await helper.ask('ping', {}, 10_000)
    const tells = async (lines: number) => {
      for (let told = 0; told < lines; told += 500)
        await Promise.all(
          Array.from({ length: 500 }, () =>
            helper.ask('seen', { window: 'none', number: 1 }, 10_000),
          ),
        )
    }
    /** What is alive in it, and not the room it once took. */
    const megabytes = () => {
      const told = execFileSync('heap', [process('pid')], { encoding: 'utf8' })
      return Number(/All zones: \d+ nodes \((\d+) bytes\)/u.exec(told)![1]) / 1e6
    }
    await tells(5_000)
    const before = megabytes()
    await tells(30_000)
    const more = megabytes() - before
    globalThis.process.stdout.write(`${more.toFixed(1)} MB more after 30000 lines\n`)
    expect(more).toBeLessThan(1)
  })

  it('goes within two seconds of its line, and is the only one of this login user while it stays', async () => {
    const [first, second] = [helperHere(), helperHere()]
    expect((await first.eyes.readiness()).kind).toBe('ready')
    expect(await second.eyes.readiness()).toEqual({ kind: 'away', because: 'another-server' })
    await first.helper.close()
    const until = Date.now() + 2000
    while (first.process('pid') !== '' && Date.now() < until) await sleep(50)
    expect(first.process('pid')).toBe('')
    expect((await second.eyes.readiness()).kind).toBe('ready')
  })
})
