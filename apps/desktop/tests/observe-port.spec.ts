import { describe, expect, it } from 'vitest'
import { endObservePort, observePort } from '../src/page/surface/observe-port.ts'

type Call = Readonly<{ path: string; method: string; body: string | undefined }>

/** The device behind the port: it numbers the lends it gives and remembers each call. */
function device(answers: Readonly<Record<string, unknown>> = {}) {
  const calls: Call[] = []
  let lent = 0
  const fetcher = async (input: string, init?: RequestInit) => {
    const [path = ''] = input.split('?')
    calls.push({
      path: input,
      method: init?.method ?? 'GET',
      body: init?.body as string | undefined,
    })
    const what = path.slice('/device/observe/'.length)
    const body =
      what in answers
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
})
