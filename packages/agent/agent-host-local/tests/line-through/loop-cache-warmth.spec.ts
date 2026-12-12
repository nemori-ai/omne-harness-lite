// @module-tag slow
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { straightLoop } from '@omne-harness/agent-contract/testing'
import { CacheWarmthService } from '@omne-harness/agent-cordis-contract/cordis'
import { succeed } from '@omne-harness/operation-result'
import { openW2World, replyText, type W2World } from './w2-world.ts'
import { listen } from './loop-world.ts'
import { loopsOf } from './test-loops.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const HOUR = 60 * 60 * 1000

function warmthPlugin(wish: Readonly<{ runningMs: number; idleMs: number }>) {
  class Wished extends CacheWarmthService<unknown> {
    readonly wish: CacheWarmthService<unknown>['wish'] = async () => succeed(wish)
    constructor(ctx: Context) {
      super(ctx)
    }
  }
  return [[{ name: 'test-cache-warmth', apply: (ctx: Context) => void new Wished(ctx) }]] as const
}

type Asked = readonly [kind: 'admit' | 'keep' | 'release', until: string | null]

async function opened(
  wish: Readonly<{ runningMs: number; idleMs: number }>,
  steps: readonly string[] = ['take', 'model'],
) {
  const loops = loopsOf({ tested: straightLoop(steps as never, { finish: 'done' }) })
  const asked: Asked[] = []
  const w = await openW2World({
    loops,
    model: () => ({ parts: [replyText('r', 'said')], reason: 'stop' }),
    tool: () => ({ content: [] }),
    plugins: warmthPlugin(wish),
    // The Model of this world is the scripted one, which keeps no chain warm: its port is doubled here, and what the
    // Agent asked of it is noted. That a kept chain is read in an assembled system is the offline cache suite's to show.
    wrapModels: models => ({
      ...models,
      calls: {
        ...models.calls,
        admit: input => {
          asked.push(['admit', input.warmth?.until ?? null])
          return models.calls.admit(input)
        },
      },
      warmth: {
        keep: async input => {
          asked.push(['keep', input.until])
          return succeed(undefined)
        },
        release: async () => {
          asked.push(['release', null])
          return succeed(undefined)
        },
      },
    }),
  })
  worlds.push(w)
  listen(w)
  loops.choose('tested')
  return { w, asked }
}

async function ran(
  wish: Readonly<{ runningMs: number; idleMs: number }>,
  name: string,
  expected: number,
  steps?: readonly string[],
) {
  const { w, asked } = await opened(wish, steps)
  await w.createSession(name)
  await w.accept('in-1', 'say something')
  await w.until(() => w.endedRuns().length === 1, 15_000)
  await w.until(() => asked.length >= expected, 5_000).catch(() => undefined)
  return asked
}

const kinds = (asked: readonly Asked[]) => asked.map(([kind, until]) => [kind, until !== null])

describe('the warmth a run asks of the chain it makes', () => {
  it('gives the wish with the admission, and lets the chain go when the run ends', async () => {
    const asked = await ran({ runningMs: 2 * HOUR, idleMs: 0 }, 'warm-run', 2)
    expect(kinds(asked)).toEqual([
      ['admit', true],
      ['release', false],
    ])
  })

  it('aims the chain at the idle span the tenant asked for instead of letting it go', async () => {
    const asked = await ran({ runningMs: 2 * HOUR, idleMs: HOUR }, 'warm-idle', 2)
    expect(kinds(asked)).toEqual([
      ['admit', true],
      ['keep', true],
    ])
    const [running, idle] = asked
    expect(Date.parse(running?.[1] ?? '') > Date.parse(idle?.[1] ?? '')).toBe(true)
  })

  it('moves the warmth to the call it asked last: the one before it is let go', async () => {
    const asked = await ran({ runningMs: 2 * HOUR, idleMs: 0 }, 'warm-two', 4, [
      'take',
      'model',
      'model',
    ])
    expect(kinds(asked)).toEqual([
      ['admit', true],
      ['admit', true],
      ['release', false],
      ['release', false],
    ])
  })

  it('admits with no wish and asks nothing more where the tenant turned the warmth of a running run off', async () => {
    expect(kinds(await ran({ runningMs: 0, idleMs: 0 }, 'warm-off', 2))).toEqual([['admit', false]])
  })
})
