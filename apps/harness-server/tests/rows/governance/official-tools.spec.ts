import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import {
  awayTools,
  officialBindOf,
  officialScopeOf,
  standOfficialTool,
} from '../../../src/entry/official-tools.ts'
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
function tree(answers: readonly ('unavailable' | 'loaded')[]) {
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
  it('is of the release while it is put; once its plugin goes it is not, and the host of tools is asked nothing more', async () => {
    const { ctx, seen, plugin } = tree(['loaded'])
    expect(awayTools(ctx)).toContain(NAME)
    const fiber = await ctx.plugin(plugin)
    await until(() => seen.includes('load:loaded'))
    expect(awayTools(ctx)).not.toContain(NAME)
    expect(officialBindOf(ctx, NAME)).toBe(bind)
    // Its binding stands on the scope of the plugin that brings it.
    expect(officialScopeOf(ctx, NAME)?.fiber).toBe(fiber)
    await fiber.dispose()
    expect(awayTools(ctx)).toContain(NAME)
    expect(officialBindOf(ctx, NAME)).toBeUndefined()
    expect(officialScopeOf(ctx, NAME)).toBeUndefined()
    expect(seen).toEqual(['put', 'load:loaded'])
  })

  it('that could not be loaded is loaded again', async () => {
    const { ctx, seen, plugin } = tree(['unavailable', 'loaded'])
    const fiber = await ctx.plugin(plugin)
    await until(() => seen.includes('load:loaded'))
    expect(seen).toEqual(['put', 'load:unavailable', 'load:loaded'])
    await fiber.dispose()
  })

  it('stops trying when its plugin goes', async () => {
    const { ctx, seen, plugin } = tree(['unavailable'])
    const fiber = await ctx.plugin(plugin)
    await until(() => seen.includes('load:unavailable'))
    await fiber.dispose()
    expect(seen).toEqual(['put', 'load:unavailable'])
  })

  it('stands once: another of its name is refused, and the first goes on', async () => {
    const { ctx, plugin } = tree(['loaded'])
    await ctx.plugin(plugin)
    expect(() => standOfficialTool(ctx, NAME, bind)).toThrow(`the tool ${NAME} already stands`)
    expect(officialBindOf(ctx, NAME)).toBe(bind)
  })

  it('is refused when the release was built without it', () => {
    const { ctx } = tree(['loaded'])
    expect(() => ctx.officialTools.bring('Nobody', bind)).toThrow(/built without the tool Nobody/u)
  })
})
