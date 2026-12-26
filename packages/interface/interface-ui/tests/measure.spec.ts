// @vitest-environment happy-dom
import type { InspectionNow, SeenResult } from '@omne-harness/interface-protocol'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { answerNow, type Picture } from '../src/answer.ts'
import { measure, waitFor } from '../src/measure.ts'

const page = `
  <main data-omne-part="weather.page">
    <h1 data-omne-part="weather.title">天气</h1>
    <input aria-label="城市" value="上海" />
    <section data-omne-part="weather.card"><p>晴，  二十度</p></section>
  </main>
  <div role="dialog" aria-label="禁用"><p>禁用整份？</p><button>禁用整份</button></div>
  <div role="status"></div>
  <section hidden><div role="status">这段时间没有数据</div></section>
`

afterEach(() => {
  document.body.innerHTML = ''
})

describe('what is drawn now, read without changing anything', () => {
  it('lists each part with its text and its parent, and each dialog open on top; an empty or hidden one is not', () => {
    document.body.innerHTML = page
    const read = measure(document, { page: 'weather' })
    expect(read.page).toBe('weather')
    expect(read.parts.map(({ part, text, within }) => [part, text, within])).toEqual([
      ['weather.page', '天气 晴， 二十度', null],
      ['weather.title', '天气', 0],
      ['weather.card', '晴， 二十度', 0],
    ])
    expect(read.layers).toEqual([{ role: 'dialog', label: '禁用', text: '禁用整份？禁用整份' }])
    expect(read.more).toBe(0)
  })

  it('reads only the named part and what is in it; a part not drawn gives none', () => {
    document.body.innerHTML = page
    expect(measure(document, { part: 'weather.card' }).parts.map(each => each.part)).toEqual([
      'weather.card',
    ])
    expect(measure(document, { part: 'weather.map' }).parts).toEqual([])
  })

  it('a part put away is one line, without what is in it; named itself, it lists what is in it', () => {
    document.body.innerHTML = `
      <main data-omne-part="app">
        <section hidden data-omne-part="app.page"><i data-omne-part="weather.card">晴</i></section>
        <section data-omne-part="app.page"><i data-omne-part="chat.said">你好</i></section>
      </main>`
    const names = (part?: string) =>
      measure(document, part === undefined ? {} : { part }).parts.map(each => each.part)
    expect(names()).toEqual(['app', 'app.page', 'app.page', 'chat.said'])
    expect(names('app.page')).toEqual(['app.page', 'weather.card'])
    expect(names('weather.card')).toEqual(['weather.card'])
  })

  it('says nothing of what is for the person alone, nor of what it is called', () => {
    document.body.innerHTML = `
      <main data-omne-part="app">Tabs
        <div data-omne-part="browser.question" data-omne-for-person="" role="alertdialog" aria-label="Pay 40?">
          <p data-omne-part="browser.said">Pay 40?</p>
        </div>
      </main>`
    const { parts, layers } = measure(document)
    expect(parts.map(({ part, text }) => [part, text])).toEqual([
      ['app', 'Tabs'],
      ['browser.question', ''],
      ['browser.said', ''],
    ])
    expect(layers).toEqual([])
  })

  it('lists at most 300 parts and counts the rest', () => {
    document.body.innerHTML = Array.from(
      { length: 310 },
      (_, at) => `<i data-omne-part="p.${at}"></i>`,
    ).join('')
    const read = measure(document)
    expect(read.parts).toHaveLength(300)
    expect(read.more).toBe(10)
  })

  it('leaves the page, the focus and the field as they were (I-9)', () => {
    document.body.innerHTML = page
    const field = document.querySelector('input')!
    field.focus()
    field.value = '上海浦东'
    const before = document.body.innerHTML
    measure(document)
    measure(document, { part: 'weather.card' })
    expect(document.body.innerHTML).toBe(before)
    expect(document.activeElement).toBe(field)
    expect(field.value).toBe('上海浦东')
  })
})

describe('waiting for a part before answering', () => {
  it('answers at once when it is there, when it comes with its text, and false when its time runs out', async () => {
    document.body.innerHTML = page
    const stop = new AbortController()
    expect(await waitFor(document, { part: 'weather.card', seconds: 1 }, stop.signal)).toBe(true)
    const later = waitFor(
      document,
      { part: 'weather.alert', text: '大风', seconds: 2 },
      stop.signal,
    )
    const alert = document.createElement('div')
    alert.setAttribute('data-omne-part', 'weather.alert')
    document.body.append(alert)
    await new Promise(resolve => setTimeout(resolve, 20))
    alert.textContent = '大风预警'
    expect(await later).toBe(true)
    expect(await waitFor(document, { part: 'weather.map', seconds: 1 }, stop.signal)).toBe(false)
  })
})

describe('a question of now, answered with what the person sees', () => {
  const ask = async (frame: InspectionNow, capture?: () => Promise<Picture | undefined>) => {
    const delivered: [string, SeenResult, boolean][] = []
    const frames = [frame]
    await answerNow(
      {
        next: async () =>
          frames.length === 0
            ? { done: true, value: undefined }
            : { done: false, value: frames.shift()! },
      },
      { root: () => document, page: () => 'weather', ...(capture !== undefined && { capture }) },
      async (request, result, met) => void delivered.push([request, result, met]),
      new AbortController().signal,
    )
    return delivered
  }

  it('delivers the structure, and that what was waited for did not come', async () => {
    document.body.innerHTML = page
    const [told] = await ask({
      request: 'n-1',
      want: 'structure',
      until: { part: 'weather.map', seconds: 1 },
    })
    expect(told?.[0]).toBe('n-1')
    expect(told?.[1]).toMatchObject({ kind: 'structure', structure: { page: 'weather' } })
    expect(told?.[2]).toBe(false)
  })

  it('leaves nothing of what is for the person alone, where it was and where it is after, and gives no picture where it cannot', async () => {
    document.body.innerHTML = '<p>Bill</p><canvas data-omne-for-person=""></canvas>'
    const live = document.querySelector('canvas')!
    const at = (x: number) => (live.getBoundingClientRect = () => new DOMRect(x, 10, 100, 50))
    const [emptied, bytes] = [[] as number[][], new Uint8Array([7])]
    const picture = { bytes: new Uint8Array([1]), width: 800, height: 400 }
    const shot = (request: string) => {
      at(20)
      return ask({ request, want: 'image' }, async () => (at(200), picture))
    }
    const { innerWidth, innerHeight } = window
    const size = { width: innerWidth * 2, height: innerHeight * 2 }
    vi.stubGlobal('createImageBitmap', async () => size)
    expect((await shot('n-4'))[0]?.[1]).toEqual({ kind: 'cannot', reason: 'not-settled' })
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        getContext = () => ({ drawImage() {}, clearRect: (...box: number[]) => emptied.push(box) })
        convertToBlob = async () => new Blob([bytes])
      },
    )
    expect((await shot('n-5'))[0]?.[1]).toMatchObject({ kind: 'image', bytes, width: 800 })
    expect(emptied).toEqual([
      [39, 19, 202, 102],
      [399, 19, 202, 102],
    ])
    live.remove()
    expect((await shot('n-6'))[0]?.[1]).toMatchObject({ kind: 'image', bytes: picture.bytes })
    vi.unstubAllGlobals()
  })

  it('a picture without a way to take one is unsupported; one the host could not take is not settled', async () => {
    document.body.innerHTML = page
    expect((await ask({ request: 'n-2', want: 'image' }))[0]?.[1]).toEqual({
      kind: 'cannot',
      reason: 'unsupported',
    })
    expect((await ask({ request: 'n-3', want: 'image' }, async () => undefined))[0]?.[1]).toEqual({
      kind: 'cannot',
      reason: 'not-settled',
    })
  })
})
