import { expect, it } from 'vitest'
import { Places } from '../src/places.ts'
import { WaitingQueue, type Fit, type Flow } from '../src/waiting.ts'

const ONE: Flow = { domain: 'a', share: 'b\u0000c' }
const OTHER: Flow = { domain: 'a\u0000b', share: 'c' }

it('counts two shares apart whose domain and share spell the same text when joined', () => {
  const places = new Places({ perShare: 1, perDomain: 4, global: 8 })
  places.take(ONE)
  expect(places.fit(ONE)).toBe('share')
  expect(places.fit(OTHER)).toBe('fits')
})

it('gives two such flows a turn each: the second waiter of one does not pass the first of the other', async () => {
  let held = 0
  const queue = new WaitingQueue<Flow>(
    {
      fit: (): Fit => (held < 1 ? 'fits' : 'global'),
      take: () => {
        held += 1
        return () => void (held -= 1)
      },
    },
    { perDomain: 4, global: 8 },
  )
  const order: string[] = []
  const arrive = async (name: string, flow: Flow): Promise<void> => {
    const acquired = await queue.acquire(flow, 10_000)
    if (acquired.kind !== 'granted') throw new Error(`${name} was ${acquired.kind}`)
    order.push(name)
    await Promise.resolve()
    acquired.release()
  }
  await Promise.all([
    arrive('holder', { domain: 'z', share: '' }),
    arrive('one-1', ONE),
    arrive('one-2', ONE),
    arrive('other-1', OTHER),
  ])
  expect(order).toEqual(['holder', 'one-1', 'other-1', 'one-2'])
})
