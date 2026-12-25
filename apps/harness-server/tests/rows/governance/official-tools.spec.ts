import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { awayTools, officialBindOf } from '../../../src/entry/official-tools.ts'
import {
  loadProductionRelease,
  TOOL_RELEASE_REGISTRANT_KEY,
} from '../../../src/entry/tool-release.ts'
import { ReleaseOfficialTools } from '../../../src/rows/governance/official-tools.ts'

const release = await loadProductionRelease()
if (release.kind !== 'trusted') throw new Error(release.diagnostic)
const trusted = release
const NAME = 'Goal'
const bind = (_ctx: unknown, _call: unknown, scope: unknown) => scope as never

/** A tree with a host of tools that answers each load as `answers` says, the last one from then on. */
function tree(answers: readonly ('draining' | 'loaded')[]) {
  const ctx = new Context()
  const seen: string[] = []
  ctx.provide('assetCategories', { bring: () => seen.push('put') } as never)
  ctx.provide(TOOL_RELEASE_REGISTRANT_KEY, { principal: {}, tenant: {} } as never)
  ctx.provide('toolGenerations', {
    ensureLoaded: async () => {
      const answer = answers[seen.filter(each => each.startsWith('load')).length] ?? answers.at(-1)
      seen.push(`load:${String(answer)}`)
      return answer === 'loaded' ? { ok: { state: 'loaded' } } : { failure: { kind: answer } }
    },
    unload: async () => {
      seen.push('unload')
      return { ok: { state: 'released' } }
    },
  } as never)
  new ReleaseOfficialTools(ctx, trusted)
  const plugin = {
    name: 'x',
    inject: ['officialTools'],
    apply: (own: Context) => own.officialTools.bring(NAME, bind),
  }
  return { ctx, seen, plugin }
}
const until = async (ready: () => boolean) => {
  for (let turn = 0; turn < 400 && !ready(); turn += 1)
    await new Promise(done => setTimeout(done, 10))
}

describe('a tool an official Plugin puts', () => {
  it('is of the release and loaded while it is put, and neither once its plugin goes', async () => {
    const { ctx, seen, plugin } = tree(['loaded'])
    expect(awayTools(ctx)).toEqual([NAME])
    const fiber = await ctx.plugin(plugin)
    await until(() => seen.includes('load:loaded'))
    expect([awayTools(ctx), officialBindOf(ctx, NAME)]).toEqual([[], bind])
    await fiber.dispose()
    expect([awayTools(ctx), officialBindOf(ctx, NAME)]).toEqual([[NAME], undefined])
    expect(seen).toEqual(['put', 'load:loaded', 'unload'])
  })

  it('put back while a call of the one before still goes, is loaded once that one is let go of', async () => {
    const { ctx, seen, plugin } = tree(['draining', 'loaded'])
    const fiber = await ctx.plugin(plugin)
    await until(() => seen.includes('load:loaded'))
    expect(seen).toEqual(['put', 'load:draining', 'unload', 'load:loaded'])
    await fiber.dispose()
  })

  it('stops trying when its plugin goes', async () => {
    const { ctx, seen, plugin } = tree(['draining'])
    const fiber = await ctx.plugin(plugin)
    await until(() => seen.includes('unload'))
    await fiber.dispose()
    expect(seen).toEqual(['put', 'load:draining', 'unload', 'unload'])
  })

  it('is refused when the release was built without it', () => {
    const { ctx } = tree(['loaded'])
    expect(() => ctx.officialTools.bring('Nobody', bind)).toThrow(/built without the tool Nobody/u)
  })
})
