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
import { afterEach, describe, expect, it } from 'vitest'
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

/** The different values of red in one part of a picture, read by a program of the system. */
function shadesIn(
  png: Uint8Array,
  part: Readonly<{ x: number; y: number; width: number; height: number }>,
): readonly number[] {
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
    const shades = new Set<number>()
    for (let y = Math.ceil(part.y); y < part.y + part.height; y += 1)
      for (let x = Math.ceil(part.x); x < part.x + part.width; x += 1) {
        const row = height > 0 ? height - 1 - y : y
        shades.add(bitmap[start + row * line + x * depth + 2]!)
      }
    return [...shades].sort((a, b) => a - b)
  } finally {
    rmSync(place, { recursive: true, force: true })
  }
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
      return shadesIn(picture.bytes, { x, y, width, height })
    }
    expect(shadesOf('secret')).toHaveLength(1)
    expect(shadesOf('field').length).toBeGreaterThan(3)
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
