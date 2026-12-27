import { simulatedTime } from '@omne-harness/time-source/simulated'
import type { ContentsAt } from '@omne-harness/workspace-contract'
import { describe, expect, it } from 'vitest'
import {
  readingInTurn,
  type PortContents,
  type ReadingLimits,
} from '../../../src/rows/workspace/reading-turns.ts'

const at = (path: string) => ({ path }) as unknown as ContentsAt
const settled = () => new Promise(resolve => setImmediate(resolve))
const ABSENT = { kind: 'absent' }

function held(limits: Partial<ReadingLimits>) {
  const time = simulatedTime()
  const under: { path: string; end(): void; fail(): void }[] = []
  const most = { all: 0 } as Record<string, number>
  const spelled = ({ path }: ContentsAt) =>
    new Promise<never>((resolve, reject) => {
      const leave = (then: () => void) => () => {
        under.splice(under.indexOf(one), 1)
        then()
      }
      const one = {
        path,
        end: leave(() => resolve(ABSENT as never)),
        fail: leave(() => reject(new Error('it broke'))),
      }
      under.push(one)
      for (const name of ['all', path]) {
        const now = under.filter(each => name === 'all' || each.path === name).length
        most[name] = Math.max(most[name] ?? 0, now)
      }
    })
  const whole = { maxConcurrent: 100, perTenant: 100, perCall: 100, waitMs: 100, ...limits }
  const reading = readingInTurn({ spelled } as unknown as PortContents, whole, time.source)
  /** One call of a tenant: each ask of it reads so many files, which bear the name of the call. */
  const callOf = (tenant: string, name = tenant) => {
    const over = new AbortController()
    const ask = (files = 1) =>
      reading({ tenant, call: over.signal }, contents =>
        Promise.all(
          Array.from({ length: files }, () => contents.spelled(at(name)).catch(() => 'broke')),
        ),
      )
    return { ask, end: () => over.abort() }
  }
  const drained = async () => {
    for (await settled(); under.length > 0; await settled()) under[0]!.end()
  }
  const names = () => under.map(({ path }) => path)
  return { callOf, under, names, time, most, drained }
}

describe('the turns of what is read for plugins', () => {
  it('are so many at once, one goes to the next when one ends however it ends, and are all free again', async () => {
    const { callOf, under, most, drained } = held({ maxConcurrent: 2 })
    const asked = callOf('a').ask(5)
    await settled()
    expect(under).toHaveLength(2)
    under[0]!.fail()
    await settled()
    expect(under).toHaveLength(2)
    await drained()
    expect(await asked).toEqual(['broke', ABSENT, ABSENT, ABSENT, ABSENT])
    expect(most['all']).toBe(2)
    const again = callOf('b').ask(3)
    await settled()
    expect(under).toHaveLength(2)
    await drained()
    await again
  })

  it('are only so many of one tenant and of one call: another tenant gets one at once, however much waits', async () => {
    const { callOf, names, most, drained } = held({ maxConcurrent: 4, perTenant: 3, perCall: 2 })
    const greedy = [callOf('a', 'a1').ask(50), callOf('a', 'a2').ask(50)]
    await settled()
    expect(names()).toEqual(['a1', 'a1', 'a2'])
    const other = callOf('b').ask()
    await settled()
    expect(names()).toContain('b')
    await drained()
    await Promise.all([...greedy, other])
    expect(most).toEqual({ all: 4, a1: 2, a2: 2, b: 1 })
  })

  it('go to the tenants one after the other, and to the calls of one so too', async () => {
    const { callOf, under, names } = held({ maxConcurrent: 1 })
    const all = [
      callOf('a', 'a1').ask(3),
      callOf('a', 'a2').ask(2),
      callOf('b').ask(3),
      callOf('c').ask(1),
    ]
    const came: string[] = []
    for (await settled(); under.length > 0; await settled()) {
      came.push(names()[0]!)
      under[0]!.end()
    }
    await Promise.all(all)
    expect(came).toEqual(['a1', 'a1', 'b', 'c', 'a2', 'b', 'a1', 'b', 'a2'])
  })

  it('of a call that is over are given up at once, and nothing more is read for it', async () => {
    const { callOf, under, names } = held({ maxConcurrent: 2 })
    const greedy = callOf('a')
    const asked = greedy.ask(1_000)
    const other = callOf('b').ask()
    await settled()
    greedy.end()
    const later = greedy.ask(3)
    expect(await later).toEqual(
      Array(3).fill({ kind: 'unavailable', diagnostic: expect.any(String) }),
    )
    under[0]!.end()
    under[0]!.end()
    await settled()
    expect(names()).toEqual(['b'])
    under[0]!.end()
    expect(await other).toEqual([ABSENT])
    const answers = await asked
    expect(answers.filter(each => (each as { kind: string }).kind === 'absent')).toHaveLength(2)
  })

  it('are waited for only so long by one ask, all its files together, and the ones behind it go on', async () => {
    const { callOf, under, time, names } = held({ maxConcurrent: 1 })
    const long = callOf('a').ask(3)
    await settled()
    await time.advance(60)
    under[0]!.end()
    const behind = callOf('b').ask()
    await settled()
    await time.advance(40)
    expect(names()).toEqual(['a'])
    under[0]!.end()
    expect(await long).toEqual([
      ABSENT,
      ABSENT,
      {
        kind: 'unavailable',
        diagnostic: 'too many files are being read for plugins now; ask again',
      },
    ])
    await settled()
    expect(names()).toEqual(['b'])
    under[0]!.end()
    expect(await behind).toEqual([ABSENT])
  })
})
