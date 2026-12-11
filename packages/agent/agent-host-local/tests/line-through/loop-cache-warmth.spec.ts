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

type Asked = readonly [kind: 'keep' | 'release', until: string | null]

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
    wrapModels: models => ({
      ...models,
      warmth: {
        keep: async input => {
          asked.push(['keep', input.until])
          return models.warmth?.keep(input) ?? succeed(undefined)
        },
        release: async input => {
          asked.push(['release', null])
          return models.warmth?.release(input) ?? succeed(undefined)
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
  expected = 2,
  steps?: readonly string[],
) {
  const { w, asked } = await opened(wish, steps)
  await w.createSession(name)
  await w.accept('in-1', 'say something')
  await w.until(() => w.endedRuns().length === 1, 15_000)
  await w.until(() => asked.length >= expected, 5_000).catch(() => undefined)
  return asked
}

describe('the warmth a run asks of the chain it makes', () => {
  it('keeps the chain while the run goes on, and lets it go when the run ends', async () => {
    const asked = await ran({ runningMs: 2 * HOUR, idleMs: 0 }, 'warm-run')
    expect(asked.map(([kind]) => kind)).toEqual(['keep', 'release'])
  })

  it('aims the chain at the idle span the tenant asked for instead of letting it go', async () => {
    const asked = await ran({ runningMs: 2 * HOUR, idleMs: HOUR }, 'warm-idle')
    expect(asked.map(([kind]) => kind)).toEqual(['keep', 'keep'])
    const [running, idle] = asked
    expect(Date.parse(running?.[1] ?? '') > Date.parse(idle?.[1] ?? '')).toBe(true)
  })

  it('moves the warmth to the call it asked last: the one before it is let go', async () => {
    const asked = await ran({ runningMs: 2 * HOUR, idleMs: 0 }, 'warm-two', 4, [
      'take',
      'model',
      'model',
    ])
    expect(asked.map(([kind]) => kind)).toEqual(['keep', 'release', 'keep', 'release'])
  })

  it('asks for none where the tenant turned the warmth of a running run off', async () => {
    expect(await ran({ runningMs: 0, idleMs: 0 }, 'warm-off', 1)).toEqual([])
  })
})
