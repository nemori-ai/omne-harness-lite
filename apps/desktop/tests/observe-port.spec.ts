import { shapeProblem } from '@omne-harness/shape'
import { describe, expect, it } from 'vitest'
import { endObservePort, OBSERVE_METHODS, observePort } from '../src/page/surface/observe-port.ts'

type Call = Readonly<{ path: string; method: string; body: string | undefined }>

/** The device behind the port: it numbers the lends it gives and remembers each call. */
function device(answers: Readonly<Record<string, unknown>> = {}) {
  const calls: Call[] = []
  let lent = 0
  const fetcher = async (input: string, init?: RequestInit) => {
    const [path = ''] = input.split('?')
    const what = path.slice('/device/observe/'.length)
    // The token this port was given is not one of the calls a test is about: it is asked for once, before the
    // first of them, and every call after carries it.
    if (what !== 'token')
      calls.push({
        path: input.replace(/[?&]as=[^&]*/u, ''),
        method: init?.method ?? 'GET',
        body: init?.body as string | undefined,
      })
    const body =
      what === 'token'
        ? { token: 'token-1' }
        : what in answers
          ? answers[what]
          : what === 'watch'
            ? { lend: `lend-${String((lent += 1))}` }
            : { kind: 'ended', why: 'page-let-go' }
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
  }
  return { calls, fetcher, released: () => calls.filter(each => each.path.includes('/release?')) }
}

describe('the observation port in the page', () => {
  it('settled asks the device once the lend is known and answers what it said', async () => {
    const said = { kind: 'watching', app: 'Editor', title: 'notes.txt', more: true }
    const t = device({ settled: said })
    const port = observePort(t.fetcher)
    expect(await port.settled('lend 1')).toEqual(said)
    expect(t.calls).toEqual([
      { path: '/device/observe/settled?lend=lend%201', method: 'GET', body: undefined },
    ])
  })

  it('ended, it lets go of every lend it still holds, and of none it already let go', async () => {
    const t = device()
    const port = observePort(t.fetcher)
    await port.watch('a')
    await port.watch('b')
    await port.watch('c')
    await port.release('lend-2')
    expect(t.released()).toHaveLength(1)
    endObservePort(port)
    expect(t.released().map(each => each.path)).toEqual([
      '/device/observe/release?lend=lend-2',
      '/device/observe/release?lend=lend-1',
      '/device/observe/release?lend=lend-3',
    ])
    endObservePort(port)
    expect(t.released()).toHaveLength(3)
  })

  it('a watch the device refused holds nothing', async () => {
    const t = device({ watch: { kind: 'cannot', why: 'no-permission' } })
    const port = observePort(t.fetcher)
    expect(await port.watch('a')).toEqual({ kind: 'cannot', why: 'no-permission' })
    endObservePort(port)
    expect(t.released()).toEqual([])
  })

  it('two ports each end only their own lends; what is not a port ends nothing', async () => {
    const t = device()
    const one = observePort(t.fetcher)
    const other = observePort(t.fetcher)
    await one.watch('a')
    await other.watch('b')
    endObservePort(other)
    endObservePort({})
    endObservePort(undefined)
    expect(t.released().map(each => each.path)).toEqual(['/device/observe/release?lend=lend-2'])
  })

  it('a frame comes back as the picture and what its headers say of it', async () => {
    const pointer = [
      { at: 41, x: 3, y: 4 },
      { at: 42, outside: true },
    ]
    const covering = [{ x: 1, y: 2, width: 3, height: 4 }]
    const fetcher = async () =>
      new Response(new Uint8Array([137, 80, 78, 71]), {
        headers: {
          'content-type': 'image/png',
          'x-omne-pixels': '1680,1050',
          'x-omne-scale': '2',
          'x-omne-bounds': '10,20,840,525',
          'x-omne-taken-at': '4242.5',
          'x-omne-covering': JSON.stringify(covering),
          'x-omne-pointer': JSON.stringify(pointer),
        },
      })
    const frame = await observePort(fetcher).frame('lend-1')
    const { picture, ...rest } = frame as Extract<typeof frame, { kind: 'frame' }>
    expect(rest).toEqual({
      kind: 'frame',
      pixels: { width: 1680, height: 1050 },
      scale: 2,
      bounds: { x: 10, y: 20, width: 840, height: 525 },
      takenAt: 4242.5,
      covering,
      pointer,
    })
    expect([...new Uint8Array(await picture.arrayBuffer())]).toEqual([137, 80, 78, 71])
  })

  it('a frame whose headers are missing or unreadable says so in plain values, not by throwing', async () => {
    const fetcher = async () =>
      new Response(new Uint8Array([1]), {
        headers: { 'content-type': 'image/png', 'x-omne-pointer': '{not json' },
      })
    const { picture: _, ...rest } = (await observePort(fetcher).frame('lend-1')) as {
      picture: Blob
    }
    expect(rest).toEqual({
      kind: 'frame',
      pixels: { width: 0, height: 0 },
      scale: 1,
      bounds: { x: 0, y: 0, width: 0, height: 0 },
      takenAt: 0,
      covering: [],
      pointer: [],
    })
  })

  it('frame reads; pause, resume and release post; now reads the clock', async () => {
    const t = device({ frame: { kind: 'paused' }, pause: { kind: 'paused' }, now: { now: 77 } })
    const port = observePort(t.fetcher)
    expect(await port.frame('a b')).toEqual({ kind: 'paused' })
    expect(await port.pause('a b')).toEqual({ kind: 'paused' })
    expect(await port.resume('a b')).toEqual({ kind: 'ended', why: 'page-let-go' })
    expect(await port.now()).toBe(77)
    expect(t.calls).toEqual([
      { path: '/device/observe/frame?lend=a%20b', method: 'GET', body: undefined },
      { path: '/device/observe/pause?lend=a%20b', method: 'POST', body: undefined },
      { path: '/device/observe/resume?lend=a%20b', method: 'POST', body: undefined },
      { path: '/device/observe/now', method: 'GET', body: undefined },
    ])
  })
})

describe('pointing at a place in the watched window', () => {
  it('posts the place as fractions of the window, with the words, and answers what the device said', async () => {
    const t = device({ point: { kind: 'pointed' } })
    const port = observePort(t.fetcher)
    expect(await port.point('a b', { x: 0.62, y: 0.41 }, '这个')).toEqual({ kind: 'pointed' })
    expect(t.calls).toEqual([
      {
        path: '/device/observe/point?lend=a%20b',
        method: 'POST',
        body: JSON.stringify({ x: 0.62, y: 0.41, words: '这个' }),
      },
    ])
  })

  it('every way the port lends says what it takes and what it answers, this one too', () => {
    const port = observePort(() => Promise.reject(new Error('not called')))
    for (const name of Object.keys(port)) {
      const method = OBSERVE_METHODS[name]
      expect(method, name).toBeDefined()
      expect(shapeProblem(method?.takes), name).toBeNull()
      expect(method?.answers, name).toBeTypeOf('string')
    }
  })
})
