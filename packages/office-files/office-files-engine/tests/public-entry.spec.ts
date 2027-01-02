import { getEventListeners } from 'node:events'
import { afterEach, describe, expect, it } from 'vitest'
import { declarationProblem, engineAccepts, type EngineInput } from '@omne-harness/media-contract'
import { engineConformanceCases, type EngineSample } from '@omne-harness/media-contract/testing'
import {
  createOfficeComparer,
  createOfficeTextEngine,
  type OfficeTextLimits,
} from '@omne-harness/office-files-engine'
import { systemTime } from '@omne-harness/time-source'
import {
  document,
  packed,
  paragraph,
  shape,
  sheetXml,
  slides,
  workbook,
} from '@omne-harness/office-files/testing'

const rootEntry = await import('@omne-harness/office-files-engine')

const OPEN = 'application/vnd.openxmlformats-officedocument'
const WORD = `${OPEN}.wordprocessingml.document`
const EXCEL = `${OPEN}.spreadsheetml.sheet`
const SLIDES = `${OPEN}.presentationml.presentation`
const LIMITS: OfficeTextLimits = {
  fileBytes: 50 * 1024 * 1024,
  entries: 10_000,
  expandedBytes: 256 * 1024 * 1024,
  saidCharacters: 20_000_000,
  concurrency: 2,
  timeMs: 20_000,
  heapMegabytes: 512,
  idleMs: 10_000,
}

const open: ReturnType<typeof createOfficeTextEngine>[] = []
function engineWith(limits: Partial<OfficeTextLimits> = {}) {
  const made = createOfficeTextEngine({ ...LIMITS, ...limits }, systemTime())
  open.push(made)
  return made
}
afterEach(async () => {
  await Promise.all(open.splice(0).map(made => made.close()))
})

const ACCESS = { tenant: 'tenant' as never, principal: null }
const live = () => new AbortController().signal
function inputOf(bytes: Uint8Array, parameters = {}, signal = live()): EngineInput {
  return {
    access: ACCESS,
    media: {
      reference: null as never,
      mediaType: WORD,
      bytes: bytes.byteLength,
      async *open() {
        yield bytes.subarray(0, 10)
        yield bytes.subarray(10)
      },
    },
    parameters,
    signal,
  }
}
const inPlace = (bytes: Uint8Array, signal = live()) => ({
  access: ACCESS,
  media: { mediaType: WORD, bytes },
  parameters: {},
  signal,
})

const contract = document(paragraph('付款方式', 'H1') + paragraph('违约金 5%'))
/** So much to read that it takes a while: the time runs out, or somebody stops it, before the end. */
const long = workbook([
  [
    '长',
    sheetXml(Array.from({ length: 60_000 }, (_, row) => [row, `第${String(row)}行`, row * 2])),
  ],
])
const longer = workbook([
  [
    '长',
    sheetXml(Array.from({ length: 60_001 }, (_, row) => [row, `第${String(row)}行`, row * 2])),
  ],
])

describe('the engine office.read-text', () => {
  it('exports the engine, its name, the comparer and the layout', () => {
    expect(Object.keys(rootEntry).sort()).toEqual([
      'OFFICE_TEXT_ENGINE',
      'createOfficeComparer',
      'createOfficeLayout',
      'createOfficeTextEngine',
    ])
  })

  it('declares a sound engine of the three kinds, with macros and without, in process', () => {
    const { declaration } = engineWith().engine
    expect(declarationProblem(declaration)).toBeNull()
    expect(declaration).toMatchObject({ name: 'office.read-text', egress: { kind: 'in-process' } })
    for (const type of [WORD, EXCEL, SLIDES, 'application/vnd.ms-excel.sheet.macroenabled.12'])
      expect(engineAccepts(declaration, type), type).toBe(true)
    expect(engineAccepts(declaration, 'application/vnd.ms-excel')).toBe(false)
  })

  const samples: EngineSample[] = [
    { mediaType: WORD, bytes: contract, parameters: { characters: 100 }, expect: 'converted' },
    {
      mediaType: EXCEL,
      bytes: workbook([['表', sheetXml([['一', 1]])]]),
      parameters: {},
      expect: 'converted',
    },
    {
      mediaType: SLIDES,
      bytes: slides([shape('标题 1', '少等')]),
      parameters: {},
      expect: 'converted',
    },
    { mediaType: WORD, bytes: document(''), parameters: {}, expect: 'inconvertible' },
  ]
  it.each(engineConformanceCases)('passes the conformance case: $name', async item => {
    await item.run(async () => ({ ...engineWith(), samples }))
  })
})

describe('what is told of a file', () => {
  it('to a reader: its lines with their places, the beginning of a long one, and how much more there is', async () => {
    const { engine } = engineWith()
    expect(await engine.convert(inputOf(contract))).toMatchObject({
      kind: 'converted',
      text: expect.stringMatching(
        /^Word document\. .*\n付款方式\theading: 付款方式\n付款方式 › 第 1 段\t违约金 5%$/u,
      ),
    })
    const short = await engine.convert(inputOf(long, { characters: 2_000 }))
    expect(short).toMatchObject({ text: expect.stringContaining('more lines in 长 are not shown') })
    expect(short.kind === 'converted' && short.text.length).toBeLessThan(2_600)
  })

  it('to a search: every line and nothing that is not in the file', async () => {
    const { engine } = engineWith()
    expect(await engine.convertInPlace!(inPlace(contract))).toEqual({
      kind: 'converted',
      text: '付款方式\theading: 付款方式\n付款方式 › 第 1 段\t违约金 5%',
      derived: [],
    })
    const all = await engine.convertInPlace!(inPlace(long))
    expect(all.kind === 'converted' && all.text.split('\n')).toHaveLength(60_001)
  })

  it('that has none: why, each in its own words', async () => {
    const { engine } = engineWith({ expandedBytes: 100_000 })
    const why = async (bytes: Uint8Array) => engine.convert(inputOf(bytes))
    const none = (reason: string) => ({ kind: 'inconvertible', reason })
    expect(await why(document(''))).toEqual(none('no-text'))
    expect(await why(workbook([['表', sheetXml([])]]))).toEqual(none('no-text'))
    expect(await why(slides(['<p:pic/>']))).toEqual(none('no-text'))
    expect(await why(contract.subarray(0, 200))).toEqual(none('damaged'))
    expect(await why(packed('word', { 'word/document.xml': '<w:document>' }))).toEqual(
      none('damaged'),
    )
    expect(await why(long)).toEqual(none('too-large'))
    const locked = new Uint8Array(4096)
    locked.set([0xd0, 0xcf, 0x11, 0xe0])
    locked.set(Buffer.from('EncryptedPackage', 'utf16le'), 2048)
    expect(await why(locked)).toEqual(none('encrypted'))
  })

  it('refuses a length that is none', async () => {
    const { engine } = engineWith()
    await expect(engine.convert(inputOf(contract, { characters: 0 }))).rejects.toThrow('characters')
    await expect(engine.convert(inputOf(contract, { characters: '9' }))).rejects.toThrow()
  })
})

describe('the threads', () => {
  it('leave the event loop free while a long file is read', async () => {
    const { engine } = engineWith()
    let turns = 0
    const ticking = setInterval(() => void (turns += 1), 5)
    await engine.convertInPlace!(inPlace(long))
    clearInterval(ticking)
    expect(turns).toBeGreaterThan(3)
  })

  it('are used again, and end when nothing is read for a while', async () => {
    const { engine, threads } = engineWith({ idleMs: 50 })
    await engine.convert(inputOf(contract))
    await engine.convert(inputOf(contract))
    expect(threads()).toBe(1)
    await Promise.all([engine.convert(inputOf(contract)), engine.convert(inputOf(contract))])
    expect(threads()).toBe(2)
    await expect.poll(threads).toBe(0)
    expect(await engine.convert(inputOf(contract))).toMatchObject({ kind: 'converted' })
  })

  it('end at the time limit and when nobody wants the answer; the next file is read all the same', async () => {
    const late = engineWith({ timeMs: 1 })
    expect(await late.engine.convert(inputOf(long))).toEqual({ kind: 'failed', reason: 'error' })
    await expect.poll(late.threads).toBe(0)
    const { engine, threads } = engineWith()
    const stop = new AbortController()
    const reading = engine.convertInPlace!(inPlace(long, stop.signal))
    setTimeout(() => stop.abort(), 5)
    expect(await reading).toEqual({ kind: 'failed', reason: 'unavailable' })
    await expect.poll(threads).toBe(0)
    expect(await engine.convert(inputOf(contract))).toMatchObject({ kind: 'converted' })
  })

  it('end at the limit of memory, and the file is too large', async () => {
    const { engine, threads } = engineWith({ heapMegabytes: 12 })
    expect(await engine.convertInPlace!(inPlace(long))).toEqual({
      kind: 'inconvertible',
      reason: 'too-large',
    })
    await expect.poll(threads).toBe(0)
  })

  it('leave the next file to another one when one ran out of memory', async () => {
    const { engine } = engineWith({ heapMegabytes: 12 })
    const read = engine.convertInPlace!(inPlace(long))
    expect(await read).toMatchObject({ reason: 'too-large' })
    expect(await engine.convertInPlace!(inPlace(contract))).toMatchObject({ kind: 'converted' })
  })

  it('stay after a file was read in time, and after a rest they were called from', async () => {
    const quick = engineWith({ timeMs: 1_000 })
    await quick.engine.convert(inputOf(contract))
    await new Promise(resolve => setTimeout(resolve, 1_100))
    expect(quick.threads()).toBe(1)
    const { engine, threads } = engineWith({ idleMs: 30 })
    await engine.convert(inputOf(contract))
    expect(await engine.convertInPlace!(inPlace(long))).toMatchObject({ kind: 'converted' })
    expect(threads()).toBe(1)
  })

  it('leave nobody listening behind, however many files one reads', async () => {
    const { engine, threads } = engineWith()
    const { signal } = new AbortController()
    const warned: string[] = []
    const onWarning = ({ name }: Error) => void warned.push(name)
    process.on('warning', onWarning)
    for (let file = 0; file < 12; file += 1) await engine.convertInPlace!(inPlace(contract, signal))
    await new Promise(resolve => setImmediate(resolve))
    process.off('warning', onWarning)
    expect(warned).toEqual([])
    expect(getEventListeners(signal, 'abort')).toEqual([])
    expect(threads()).toBe(1)
  })

  it('end when one breaks: its file has failed, which is not said to be too large', async () => {
    const { engine, threads } = engineWith()
    const broken = engine.convertInPlace!(inPlace(undefined as never))
    expect(await broken).toEqual({ kind: 'failed', reason: 'error' })
    await expect.poll(threads).toBe(0)
    expect(await engine.convert(inputOf(contract))).toMatchObject({ kind: 'converted' })
  })

  it('are waited for by a close, those too that a time limit has just ended', async () => {
    const { engine, threads, close } = engineWith({ timeMs: 1 })
    await engine.convert(inputOf(long))
    await close()
    expect(threads()).toBe(0)
  })

  it('are all gone after a close, and what was asked is answered', async () => {
    const { engine, threads, close } = engineWith()
    const reading = engine.convertInPlace!(inPlace(long))
    await close()
    expect(await reading).toEqual({ kind: 'failed', reason: 'unavailable' })
    expect(threads()).toBe(0)
    expect(await engine.convert(inputOf(contract))).toEqual({
      kind: 'failed',
      reason: 'unavailable',
    })
  })
})

describe('the comparer of office files', () => {
  const input = (base: Uint8Array, now: Uint8Array) => ({
    base,
    now,
    isNew: false,
    meant: ['付款方式 › 第 1 段'],
    at: 0,
  })
  const other = document(paragraph('付款方式', 'H1') + paragraph('违约金 8%'))
  function comparerWith(limits: Partial<OfficeTextLimits> = {}) {
    const made = createOfficeComparer({ ...LIMITS, ...limits }, systemTime())
    open.push(made as never)
    return made
  }

  it('tells what became of a file, one after another in the same thread', async () => {
    const comparer = comparerWith()
    for (const [now, kind] of [
      [other, 'within'],
      [contract, 'same'],
    ] as const)
      expect(await comparer.compare(input(contract, now), live())).toMatchObject({ kind })
    expect(comparer.threads()).toBe(1)
  })

  it('tells that there is too much to hold, and goes on with the next', async () => {
    const comparer = comparerWith({ heapMegabytes: 12 })
    expect(await comparer.compare(input(long, longer), live())).toEqual({
      kind: 'not-compared',
      why: 'too-large',
    })
    expect(await comparer.compare(input(contract, other), live())).toMatchObject({ kind: 'within' })
  })

  it('fails when it takes too long, is stopped or was closed, and keeps no thread', async () => {
    const late = comparerWith({ timeMs: 1 })
    expect(await late.compare(input(long, contract), live())).toBe('failed')
    const comparer = comparerWith()
    const stop = new AbortController()
    const answer = comparer.compare(input(long, long.slice()), stop.signal)
    stop.abort()
    expect(await answer).toBe('failed')
    expect(getEventListeners(stop.signal, 'abort')).toEqual([])
    await comparer.close()
    expect(await comparer.compare(input(contract, other), live())).toBe('failed')
    await expect.poll(() => late.threads() + comparer.threads()).toBe(0)
  })
})
