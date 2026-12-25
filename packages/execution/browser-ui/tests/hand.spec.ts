import type { BrowserInput } from '@omne-harness/browser-protocol'
import { describe, expect, it } from 'vitest'
import { Hand, type Used } from '../src/model/hand.ts'

const at = (x: number) => ({ at: { x, y: 0 } })
const move = (x: number): BrowserInput => ({ act: 'move', ...at(x) })
const wheel = (down: number, right = 0): BrowserInput => ({
  act: 'wheel',
  ...at(1),
  ...(down < 0 ? { up: -down } : { down }),
  ...(right < 0 ? { left: -right } : { right }),
})
const key = (name: string): BrowserInput => ({ act: 'key', key: name })

/** Numbers that look random and are the same at every run. */
function dice(seed: number) {
  let state = seed
  return (sides: number) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fff_ffff
    return (state >> 8) % sides
  }
}
const turn = () => new Promise<void>(resolve => setTimeout(resolve, 0))

/** What the page ends up with: how far it was turned between two presses, and where the pointer was at each. */
function told(inputs: readonly BrowserInput[]) {
  const heard: string[] = []
  let [down, right, x] = [0, 0, -1]
  const say = (what: string) => {
    heard.push(`${what} at ${x} turned ${down},${right}`)
    down = 0
    right = 0
  }
  for (const input of inputs) {
    if ('at' in input) ({ x } = input.at)
    if (input.act === 'wheel') {
      down += (input.down ?? 0) - (input.up ?? 0)
      right += (input.right ?? 0) - (input.left ?? 0)
    } else if (input.act === 'key') say(input.key)
  }
  say('end')
  return heard
}

/** A page that takes each number once, slow by `roll`, whose answer is lost up to twice in a row. */
function page(roll: (sides: number) => number) {
  const took: BrowserInput[] = []
  const numbers = new Set<number>()
  const seen = { under: 0, most: 0, losses: 0 }
  const use = async (number: number, inputs: readonly BrowserInput[]): Promise<Used> => {
    seen.under += 1
    seen.most = Math.max(seen.most, seen.under)
    for (let left = roll(3); left > 0; left -= 1) await turn()
    seen.under -= 1
    const lost = seen.losses < 2 && roll(3) === 0
    seen.losses = lost ? seen.losses + 1 : 0
    const arrived = !lost || roll(2) === 0
    if (arrived && !numbers.has(number)) {
      took.push(...inputs)
      numbers.add(number)
    }
    return lost ? 'unknown' : 'done'
  }
  return { took, seen, use }
}

describe('the hand of the person', () => {
  it('brings everything they did to the page once and in order, whatever goes together and whichever answer is lost', async () => {
    for (let seed = 1; seed <= 150; seed += 1) {
      const roll = dice(seed)
      const { took, seen, use } = page(roll)
      const hand = new Hand(use, () => expect.unreachable(`seed ${String(seed)} lost a batch`))
      const did: BrowserInput[] = []
      for (let step = 0; step < 40; step += 1) {
        const kind = roll(5)
        const input =
          kind < 2
            ? move(roll(100))
            : kind < 4
              ? wheel(roll(9) - 4, roll(9) - 4)
              : key(`k${String(step)}`)
        did.push(input)
        hand.do(input)
        if (roll(4) === 0) await turn()
      }
      for (let quiet = 0; quiet < 12; quiet = seen.under > 0 ? 0 : quiet + 1) await turn()
      expect(seen.most).toBe(1)
      expect([seed, told(took)]).toEqual([seed, told(did)])
    }
  })

  it('puts together what came while a batch was on its way, and sends at most sixty-four at once', async () => {
    const sent: (readonly BrowserInput[])[] = []
    let answer: (used: Used) => void = () => undefined
    const hand = new Hand(
      (_number, inputs) => (sent.push(inputs), new Promise(resolve => (answer = resolve))),
      () => undefined,
    )
    hand.do(move(1))
    for (const input of [move(2), move(3), wheel(5), wheel(-8, 1)]) hand.do(input)
    for (let more = 0; more < 70; more += 1) hand.do(key('a'))
    answer('done')
    await turn()
    expect(sent[0]).toEqual([move(1)])
    expect(sent[1]?.slice(0, 3)).toEqual([
      move(3),
      { act: 'wheel', at: { x: 1, y: 0 }, up: 3, right: 1 },
      key('a'),
    ])
    expect(sent[1]).toHaveLength(64)
    answer('done')
    await turn()
    expect(sent[2]).toHaveLength(8)
  })

  it('says so once it cannot tell whether a batch arrived, asks three times, and drops what waited behind it', async () => {
    const asked: number[] = []
    let lost = 0
    const hand = new Hand(
      async number => (asked.push(number), 'unknown'),
      () => (lost += 1),
    )
    hand.do(key('a'))
    hand.do(key('b'))
    for (let quiet = 0; quiet < 6; quiet += 1) await turn()
    expect([asked, lost]).toEqual([[1, 1, 1], 1])
  })

  it('drops what waits when the page is not theirs any more, and says nothing of it', async () => {
    const sent: number[] = []
    const hand = new Hand(
      async number => (sent.push(number), 'refused'),
      () => expect.unreachable('a refusal is known'),
    )
    hand.do(key('a'))
    hand.do(key('b'))
    for (let quiet = 0; quiet < 6; quiet += 1) await turn()
    expect(sent).toEqual([1])
  })
})
