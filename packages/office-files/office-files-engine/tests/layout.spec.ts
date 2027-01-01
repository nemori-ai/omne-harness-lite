// @module-tag slow
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { layoutFaults } from '@omne-harness/office-files'
import {
  wholeBook as book,
  wholeDeck as deck,
  wholeText as text,
} from '@omne-harness/office-files/testing'
import { systemTime } from '@omne-harness/time-source'
import { unzipSync, zipSync } from 'fflate'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { createOfficeLayout, type OfficeLayout } from '@omne-harness/office-files-engine'
import { confined } from '../src/layout-place.ts'
import { createLayout, type Layout, type LayoutLimits } from '../src/layout.ts'

const LIMITS: LayoutLimits = {
  fileBytes: 50 * 1024 * 1024,
  concurrency: 2,
  timeMs: 60_000,
  memoryMegabytes: 2_048,
  images: 20,
  dpi: 96,
}
// Other programs of this kind may run on this machine: these cases see and clear only what is in a place of their own.
const shared = process.env['TMPDIR']
const place = realpathSync(mkdtempSync(join(tmpdir(), 'layout-spec-')))
process.env['TMPDIR'] = place
afterAll(() => {
  if (shared === undefined) delete process.env['TMPDIR']
  else process.env['TMPDIR'] = shared
  rmSync(place, { recursive: true, force: true })
})

const open: Layout[] = []
function layoutWith(limits: Partial<LayoutLimits> = {}) {
  const made = createLayout({ ...LIMITS, ...limits }, systemTime())
  open.push(made)
  return made
}
afterEach(async () => {
  await Promise.all(open.splice(0).map(made => made.close()))
})
const live = () => new AbortController().signal

const SUM = book('<c r="A1"><v>2</v></c><c r="B1"><f>A1*21</f></c>')
const cellIn = (bytes: Uint8Array, place: string) =>
  new RegExp(`<c r="${place}"[^>]*>.*?<v>([^<]*)</v>`, 'u').exec(
    new TextDecoder().decode(unzipSync(bytes)['xl/worksheets/sheet1.xml']),
  )?.[1]
const sizeOf = (png: Uint8Array) => {
  const view = new DataView(png.buffer, png.byteOffset)
  return [view.getUint32(16), view.getUint32(20)]
}
const programs = () =>
  execFileSync('ps', ['-Ao', 'pid=,command='], { encoding: 'utf8' })
    .split('\n')
    .filter(
      line =>
        /^\s*\d+ \S*\/(?:node|sandbox-exec|dsoffice) .*(?:layout-host|--operation)/u.test(line) &&
        line.includes(place),
    )
const folders = () => readdirSync(place).filter(name => name.startsWith('omne-office'))

const isConfined = process.platform === 'darwin'

describe.runIf(isConfined)('the layout program', () => {
  it('counts a workbook', async () => {
    const counted = await layoutWith().recalculated(SUM, live())
    if ('none' in counted) throw new Error(counted.said)
    expect(cellIn(counted.bytes, 'B1')).toBe('42')
  })

  it('draws the pages asked for, as large as they are', async () => {
    const layout = layoutWith()
    const slides = await layout.drawn(deck(['一', '二', '三']), 'pptx', { pages: [3, 1] }, live())
    if ('none' in slides) throw new Error(slides.said)
    expect(slides.pages).toBe(3)
    expect(slides.pictures.map(({ page }) => page).sort()).toEqual([1, 3])
    for (const { bytes, width, height } of slides.pictures)
      expect(sizeOf(bytes)).toEqual([width, height])
    const page = await layout.drawn(text(['付款']), 'docx', {}, live())
    if ('none' in page) throw new Error(page.said)
    const [{ width, height } = { width: 0, height: 0 }] = page.pictures
    expect(height / width).toBeCloseTo(16838 / 11906, 1)
    const block = await layout.drawn(SUM, 'xlsx', { sheet: '表', range: 'A1:B1' }, live())
    if ('none' in block) throw new Error(block.said)
    expect(block.pictures).toMatchObject([{ sheet: '表', range: 'A1:B1' }])
  })

  it('draws the first pages where a hidden slide makes them more than are taken', async () => {
    const parts = unzipSync(deck(['一', '二', '三']))
    const second = new TextDecoder().decode(parts['ppt/slides/slide2.xml'])
    const hidden = new TextEncoder().encode(second.replace('<p:sld ', '<p:sld show="0" '))
    const made = zipSync({ ...parts, 'ppt/slides/slide2.xml': hidden })
    const drawn = await layoutWith({ images: 2 }).drawn(made, 'pptx', {}, live())
    if ('none' in drawn) throw new Error(drawn.said)
    expect([drawn.pages, drawn.pictures.map(({ page }) => page)]).toEqual([3, [1, 2]])
  })

  it('tells where the words of each page stand, and how they stand off', async () => {
    const layout = layoutWith({ dpi: 144 })
    const made = deck(['少等五分钟', '第二页'])
    const drawn = await layout.drawn(made, 'pptx', { pages: [2] }, live())
    if ('none' in drawn) throw new Error(drawn.said)
    expect(drawn.laid).toMatchObject([{ number: 2, runs: [{ text: '第二页' }] }])
    const [{ width, runs } = { width: 0, runs: [] }] = drawn.laid
    expect(width).toBeCloseTo(960, 0)
    const { x, y, height } = runs[0]!.box
    expect([x > 39 && x < 60, y > 39 && y < 60, Math.round(height)]).toEqual([true, true, 32])
    expect(runs[0]!.contrast).toBeGreaterThan(15)
    expect(layoutFaults(made, drawn.laid, { entries: 100, expandedBytes: 1e7 })).toEqual({
      found: [],
      unmeasured: [],
    })
    const long = await layout.drawn(deck(['很长的一句话。'.repeat(20)]), 'pptx', {}, live())
    if ('none' in long) throw new Error(long.said)
    const told = layoutFaults(deck(['很长的一句话。'.repeat(20)]), long.laid, {
      entries: 100,
      expandedBytes: 1e7,
    })
    expect(told).toMatchObject({
      found: [{ at: '第 1 张 › 标题 1', says: expect.stringContaining('at the bottom') }],
    })
  })

  it('tells a file that it does not open from a fault of its own', async () => {
    const parts = unzipSync(text(['一']))
    const rels = new TextDecoder().decode(parts['_rels/.rels'])
    const prefixed = rels
      .replace('<Relationships', '<ns0:Relationships xmlns:ns0="urn:x"')
      .replace('</Relationships', '</ns0:Relationships')
    const shut = zipSync({ ...parts, '_rels/.rels': new TextEncoder().encode(prefixed) })
    expect(await layoutWith().drawn(shut, 'docx', {}, live())).toEqual({
      none: 'unreadable',
      said: 'LibreOffice does not open it',
    })
  })

  it('says why there is no answer', async () => {
    const layout = layoutWith()
    expect(await layout.recalculated(new Uint8Array(100), live())).toMatchObject({
      none: 'unreadable',
    })
    expect(await layoutWith({ fileBytes: 10 }).recalculated(SUM, live())).toMatchObject({
      none: 'too-large',
    })
    expect(await layout.drawn(deck(['一']), 'pptx', { pages: [9] }, live())).toMatchObject({
      none: 'failed',
      said: expect.stringContaining('1-page document'),
    })
  })

  it.each<[string, Partial<LayoutLimits>, string]>([
    ['time', { timeMs: 300 }, 'too-long'],
    ['memory', { memoryMegabytes: 30 }, 'too-large'],
  ])('ends it at the limit of %s, and leaves nothing behind', async (_, limits, none) => {
    const layout = layoutWith(limits)
    expect(await layout.recalculated(SUM, live())).toMatchObject({ none })
    expect(layout.programs()).toBe(0)
    await layout.close()
    expect([programs(), folders()]).toEqual([[], []])
  })

  it('ends it when the call is stopped, in its turn and before it, and when it is closed', async () => {
    const layout = layoutWith({ concurrency: 1 })
    const stops = [new AbortController(), new AbortController()]
    const answers = stops.map(stop => layout.recalculated(SUM, stop.signal))
    await expect.poll(() => layout.programs()).toBe(1)
    stops[1]!.abort()
    expect(await answers[1]).toMatchObject({ none: 'stopped' })
    stops[0]!.abort()
    expect(await answers[0]).toMatchObject({ none: 'stopped' })
    const last = layout.recalculated(SUM, live())
    await expect.poll(() => layout.programs()).toBe(1)
    await layout.close()
    expect(await last).toMatchObject({ none: 'stopped' })
    expect(await layout.recalculated(SUM, live())).toMatchObject({ none: 'stopped' })
    expect([programs(), folders()]).toEqual([[], []])
  })

  it('reaches no address a file names', async () => {
    const asked: string[] = []
    const server = createServer((request, response) => {
      asked.push(request.url ?? '')
      response.end('77')
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as { port: number }
    const at = `http://127.0.0.1:${String(port)}`
    const layout = layoutWith()
    const calling = book(`<c r="A1"><f>_xlfn.WEBSERVICE("${at}/formula")</f></c>`)
    const answers = [
      await layout.recalculated(calling, live()),
      await layout.drawn(text(['图'], `${at}/picture.png`), 'docx', {}, live()),
    ]
    server.close()
    expect(answers.map(answer => ('none' in answer ? answer.said : 'done'))).toEqual([
      'done',
      'done',
    ])
    expect(asked).toEqual([])
  })
})

describe('a computer with no way to confine it', () => {
  it('has no layout program, and starts nothing', async () => {
    expect(confined(['node'], [], 'linux')).toBeUndefined()
    const layout = createLayout(LIMITS, systemTime(), () => undefined)
    open.push(layout)
    const answer = layout.recalculated(SUM, live())
    await expect(answer).resolves.toMatchObject({
      none: 'unavailable',
      said: expect.stringContaining('network'),
    })
    expect(programs()).toEqual([])
  })
})

describe.runIf(isConfined)('a file between the sums over it and the layout program', () => {
  const made: OfficeLayout[] = []
  afterEach(async () => {
    await Promise.all(made.splice(0).map(each => each.close()))
  })
  function officeLayout() {
    const sums = { entries: 1_000, expandedBytes: 1e8, saidCharacters: 1e6 }
    made.push(
      createOfficeLayout({ ...LIMITS, ...sums, heapMegabytes: 512, idleMs: 1_000 }, systemTime()),
    )
    return made.at(-1)!
  }

  it('gets the values of its formulas and keeps all else', async () => {
    const counted = await officeLayout().recounted({ bytes: SUM }, live())
    if ('none' in counted) throw new Error(counted.said)
    expect(counted.written).toEqual([{ at: '表!B1', value: '42' }])
    expect(cellIn(counted.bytes, 'B1')).toBe('42')
    const again = await officeLayout().recounted({ bytes: counted.bytes, base: SUM }, live())
    expect(again).toMatchObject({ written: [], apart: [], uncounted: [] })
  })

  it('is seen with what is wrong in it', async () => {
    const long = deck(['好', '很长的一句话。'.repeat(20)])
    const seen = await officeLayout().seen({ bytes: long, part: { pages: [2] } }, live())
    if ('none' in seen) throw new Error(seen.said)
    expect(seen).toMatchObject({
      pages: 2,
      pictures: [{ page: 2 }],
      found: [{ at: '第 2 张 › 标题 1' }],
    })
  })

  it('passes over a number that has its unit in the cell', async () => {
    const typed = ['31万', '１２'].map(
      (text, at) => `<c r="${'AB'[at]!}1" t="inlineStr"><is><t>${text}</t></is></c>`,
    )
    const bytes = book(`${typed.join('')}<c r="C1"><v>5</v></c><c r="D1"><f>SUM(A1:C1)</f></c>`)
    expect(await officeLayout().recounted({ bytes }, live())).toMatchObject({
      written: [{ at: '表!D1', value: '5' }],
    })
  })

  it('is looked into without being laid out', async () => {
    expect(await officeLayout().checked(SUM, live())).toEqual({
      said: 'Wrong in the file:\n- no value is stored: 表!B1',
    })
  })

  it('says why it cannot be', async () => {
    const layout = officeLayout()
    expect(await layout.recounted({ bytes: text(['字']) }, live())).toMatchObject({
      none: 'unreadable',
      said: expect.stringContaining('only an Excel workbook'),
    })
    expect(await layout.seen({ bytes: new Uint8Array(9), part: {} }, live())).toEqual({
      none: 'unreadable',
      said: 'it is no whole office file',
    })
  })
})

describe.runIf(isConfined)('the place the layout program runs in', () => {
  const own = realpathSync(mkdtempSync(join(tmpdir(), 'own-')))
  afterAll(() => rmSync(own, { recursive: true }))
  const tried = (code: string) => {
    const [command, ...args] = confined(
      [process.execPath, '-e', `try{${code};console.log('done')}catch(e){console.log(e.code)}`],
      [own],
    )!
    return execFileSync(command, args, { encoding: 'utf8', cwd: own }).trim()
  }
  const fs = "const fs=require('node:fs')"

  it('has no network', () => {
    const connect = `const s=require('node:net').connect(9,'127.0.0.1');s.on('error',e=>console.log(e.code));return`
    expect(tried(`(()=>{${connect}})()`)).toContain('EPERM')
  })

  it('writes in its own folder and nowhere else, and reads nothing of the person', () => {
    expect(tried(`${fs};fs.writeFileSync(${JSON.stringify(join(own, 'a'))},'x')`)).toBe('done')
    const out = join(realpathSync(tmpdir()), 'not-own')
    expect(tried(`${fs};fs.writeFileSync(${JSON.stringify(out)},'x')`)).toBe('EPERM')
    expect(tried(`${fs};fs.readdirSync(${JSON.stringify(homedir())})`)).toBe('EPERM')
  })

  it('is left by all in it when who started it is gone', async () => {
    const host = JSON.stringify(new URL('../dist/layout.js', import.meta.url).href)
    const code = `Promise.all([import(${host}),import('@omne-harness/time-source')]).then(([{createLayout},{systemTime}])=>{createLayout(${JSON.stringify(LIMITS)},systemTime()).recalculated(Buffer.from(process.argv[1],'base64'),new AbortController().signal)})`
    const parent = spawn(process.execPath, ['-e', code, Buffer.from(SUM).toString('base64')])
    await expect.poll(() => programs().length, { timeout: 10_000 }).toBeGreaterThan(0)
    parent.kill('SIGKILL')
    await expect.poll(programs, { timeout: 5_000 }).toEqual([])
    const copies = folders().flatMap(name => readdirSync(join(place, name)))
    expect(copies).not.toContain('tmp')
  })
})
