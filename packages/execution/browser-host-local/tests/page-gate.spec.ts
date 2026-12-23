import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { Stopped, type PageNews } from '@omne-harness/browser'
import type { HostAsk } from '../src/driver.ts'
import type { HostCommand } from '../src/host-protocol.ts'
import { FileRoom } from '../src/file-room.ts'
import { HostPage } from '../src/page.ts'

const tick = () => new Promise(resolve => setImmediate(resolve))

const VALUES: Readonly<Record<string, unknown>> = {
  take: true,
  viewport: { y: 0, width: 100, height: 100, clientHeight: 100, totalHeight: 100 },
  calm: { blank: false, loading: false, busy: false, quietMs: 10_000 },
  says: false,
  frames: [],
  scroll: true,
}

/** A page whose host answers one ask at a time, when it is let. */
function world(kind = 'editable') {
  const state = { open: true }
  const sent: HostCommand[] = []
  const waiting: (() => void)[] = []
  const ask = ((command: HostCommand) => {
    sent.push(command)
    const { promise, resolve } = Promise.withResolvers<unknown>()
    waiting.push(() => {
      if (command.do === 'ask')
        resolve({
          to: 'ask',
          value:
            command.method === 'probe' ? { kind, x: 5, y: 5 } : (VALUES[command.method] ?? null),
        })
      else if (command.do === 'input') resolve({ to: 'input', known: true })
      else if (command.do === 'load') resolve({ to: 'load', outcome: 'arrived' })
      else if (command.do === 'leaving') resolve({ to: 'leaving', leaving: false })
      else resolve({ to: command.do })
    })
    return promise
  }) as HostAsk
  const page = new HostPage(
    't',
    ask,
    new FileRoom('/nowhere', '/nowhere'),
    () => state.open,
    () => undefined,
  )
  const answerAll = async () => {
    for (let turn = 0; turn < 40; turn += 1) {
      for (const answer of waiting.splice(0)) answer()
      await tick()
    }
  }
  return { state, sent, waiting, page, answerAll }
}
const FILL = { do: 'fill', node: 1, text: 'secret', secret: true } as const
const methods = (sent: readonly HostCommand[]) =>
  sent.map(each => (each.do === 'ask' ? each.method : each.do))

describe('the gate of a page', () => {
  it('lets no command of the agent out once it is shut, wherever a step was, but the mark over a secret', async () => {
    await fc.assert(
      fc.asyncProperty(fc.nat(8), async before => {
        const { state, sent, waiting, page, answerAll } = world()
        const acting = page.perform(FILL)
        for (let each = 0; each < before; each += 1) {
          waiting.shift()?.()
          await tick()
        }
        state.open = false
        const at = sent.length
        const typed = methods(sent).includes('input')
        const marked = methods(sent).includes('typed')
        await answerAll()
        await page.still()
        expect(methods(sent.slice(at))).toEqual(typed && !marked ? ['typed'] : [])
        expect((await acting).kind).toBe(typed ? 'done' : 'stopped')
      }),
    )
  })

  it('does not know how a step went that sent its input and could not go on', async () => {
    const { state, waiting, page, answerAll } = world('combobox')
    const acting = page.perform({ do: 'select', node: 1, option: 'Pro' })
    waiting.shift()?.()
    await tick()
    state.open = false
    await answerAll()
    expect((await acting).kind).toBe('unknown')
  })

  it('is still only when all it sent is answered, a page being loaded aside', async () => {
    const { page, waiting, answerAll } = world()
    void page.go({ url: 'http://s/' })
    await page.still()
    const reading = page.document()
    let still = false
    const waited = page.still().then(() => (still = true))
    await tick()
    expect(still).toBe(false)
    waiting.at(-1)?.()
    await reading
    await waited
    expect(still).toBe(true)
    await answerAll()
  })

  it('refuses what reads, waits no longer for a text, and answers what is no command of the agent', async () => {
    const { state, sent, page } = world()
    state.open = false
    await expect(page.tree()).rejects.toBeInstanceOf(Stopped)
    await expect(page.go({ go: 'back' })).rejects.toBeInstanceOf(Stopped)
    await expect(page.appears('x', 60_000)).rejects.toBeInstanceOf(Stopped)
    expect(sent).toEqual([])
    void page.facts()
    void page.halt()
    void page.watch(800)
    void page.use([{ act: 'key', key: 'a' }])
    page.seen(3)
    expect(sent.map(each => each.do)).toEqual(['facts', 'halt', 'watch', 'use', 'seen'])
  })

  it('tells where the agent put its pointer, once the size of the page is known', async () => {
    const { page, answerAll } = world()
    const news: PageNews[] = []
    page.onNews(each => news.push(each))
    void page.perform({ do: 'point', fx: 0.5, fy: 0.25 })
    await answerAll()
    expect(news).toEqual([])
    const face = { url: '', title: '', loading: false, back: false, forward: false }
    page.told({ kind: 'face', face: { ...face, width: 200, height: 100 } })
    void page.perform({ do: 'point', fx: 0.5, fy: 0.25 })
    await answerAll()
    expect(news[1]).toEqual({ kind: 'agent', pressed: true, fx: 0.25, fy: 0.25 })
  })
})
