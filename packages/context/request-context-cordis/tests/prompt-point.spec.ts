import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { standingOf } from '@omne-harness/dynamis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { decodeGroupToken, type ScopeRef } from '@omne-harness/request-context-contract'
import { createAssemblyFixture } from '@omne-harness/request-context-contract/testing'
import {
  RequestContextTrustService,
  requestContextKey,
} from '@omne-harness/request-context-cordis-contract/cordis'
import { createScriptedRequestContextTrust } from '@omne-harness/request-context-cordis-contract/testing'
import { PROMPT_POINT, RequestContextProvider } from '@omne-harness/request-context-cordis/cordis'

const f = createAssemblyFixture()
const trust = createScriptedRequestContextTrust<unknown>({ keys: [], grants: [] })
class ProbeTrust extends RequestContextTrustService<unknown> {
  readonly principalBinding = trust.principalBinding
  readonly registrationAuthority = trust.registrationAuthority
}

const source = { owner: 'test', name: 'prompt', revision: '1', digest: 'd' }
const variable = (name: string, value: string) => ({
  kind: 'variable' as const,
  name,
  value,
  volatility: 'stable' as const,
  source,
})
const scope = f.target.scope
/** The scope of the fixture is in tenant t1; no other scope is in a tenant. */
const tenantOf = (asked: ScopeRef) => (asked.ref === scope.ref ? 't1' : undefined)

async function tree() {
  const ctx = new Context()
  await ctx.plugin(DynamisService)
  await ctx.plugin(ProbeTrust)
  await ctx.plugin(RequestContextProvider, { policies: f.policies, tenantOf })
  return ctx
}

const values = (ctx: Context, asked: ScopeRef | null) => {
  const read = ctx.requestContext.contributions(asked)
  if (read.kind !== 'current') throw new Error('closed')
  return Object.fromEntries(
    read.set.contributions.map(each => [each.name, each.kind === 'variable' ? each.value : null]),
  )
}

/** What the loader of a tenant's plugin puts: a variable in the scope of that tenant. */
function tenantPuts(name: string, item: object, tenant: string, digest?: string) {
  return {
    name,
    inject: ['dynamis'],
    apply(ctx: Context) {
      const { name: key } = item as { name: string }
      ctx.dynamis.put(by => [
        {
          point: PROMPT_POINT,
          key,
          id: '',
          scope: ['tenant', tenant],
          rank: 0,
          digest: digest ?? `${key}@${by.fiber}`,
          item,
        },
      ])
    },
  }
}

const contributing = (
  name: string,
  asked: ScopeRef | null,
  ...items: ReturnType<typeof variable>[]
) => ({
  name,
  inject: { [requestContextKey]: { scope: asked } },
  apply(c: Context) {
    for (const item of items) c.requestContext.contributeVariable(item)
  },
})

describe('the point request-context.prompt', () => {
  it("a tenant's variable is read for a scope in that tenant, and for no other", async () => {
    const ctx = await tree()
    await ctx.plugin(tenantPuts('plugin notes', variable('notes', 'n'), 't1'))
    expect(values(ctx, scope)).toEqual({ notes: 'n' })
    expect(values(ctx, null)).toEqual({})
  })

  it("a tenant's item that is no section or variable under its own name, or a section without its variables, is not used; the member to copy is", async () => {
    const ctx = await tree()
    const section = (name: string, template: string, uses: string[]) => ({
      kind: 'section',
      name,
      order: '1',
      template,
      uses,
      source,
    })
    await ctx.plugin(tenantPuts('no value', { ...variable('bare', 'b'), value: 3 }, 't1'))
    await ctx.plugin(tenantPuts('no source', { ...variable('lost', 'l'), source: 'me' }, 't1'))
    await ctx.plugin(tenantPuts('scoped', { ...variable('far', 'f'), scope: { ref: 'x' } }, 't1'))
    await ctx.plugin(tenantPuts('notes', variable('notes', 'n'), 't1'))
    await ctx.plugin(tenantPuts('uses', section('uses', '{{notes}}', ['notes']), 't1'))
    await ctx.plugin(tenantPuts('missing', section('missing', '{{gone}}', ['gone']), 't1'))
    await ctx.plugin(tenantPuts('unnamed', section('unnamed', '{{notes}}', []), 't1'))
    expect(values(ctx, scope)).toEqual({ notes: 'n', uses: null })
    const standing = standingOf(ctx.dynamis.registry(), PROMPT_POINT, [])
    const example = standing.kind === 'declared' ? (standing.contract.example ?? '') : ''
    const copy = JSON.parse(example) as { key: string; data: { name: string; value: string } }
    await ctx.plugin(tenantPuts('copy', copy.data, 't1'))
    expect(values(ctx, scope)[copy.key]).toBe(copy.data.value)
    expect(values(ctx, null)).toEqual({})
  })

  it('a section that names no variable may leave out uses: it counts with none, and one with uses that are not a list of names does not', async () => {
    const ctx = await tree()
    const bare = { kind: 'section', name: 'rule', order: '1', template: 'Keep it short.', source }
    await ctx.plugin(tenantPuts('rule', bare, 't1'))
    await ctx.plugin(tenantPuts('odd', { ...bare, name: 'odd', uses: 'notes' }, 't1'))
    expect(values(ctx, scope)).toEqual({ rule: null })
  })

  it("a tenant's items with the long digests of plugin members still give a group token a request can carry", async () => {
    const ctx = await tree()
    const long = (name: string) =>
      JSON.stringify([{ point: PROMPT_POINT, key: name, data: 'x'.repeat(300) }, []])
    await ctx.plugin(tenantPuts('notes', variable('notes', 'n'), 't1', long('notes')))
    await ctx.plugin(tenantPuts('tone', variable('tone', 't'), 't1', long('tone')))
    const read = ctx.requestContext.contributions(scope)
    if (read.kind !== 'current') throw new Error('closed')
    expect(read.set.contributions.map(each => each.revision.length <= 64)).toEqual([true, true])
    expect(decodeGroupToken(`12_${read.set.generation}_${read.set.digest}`)).toHaveProperty('ok')
  })

  it("a variable of the deployment is locked against a tenant's of the same name", async () => {
    const ctx = await tree()
    await ctx.plugin(contributing('global', null, variable('name', 'global')))
    await ctx.plugin(tenantPuts('plugin name', variable('name', 'mine'), 't1'))
    expect(values(ctx, scope)).toEqual({ name: 'global' })
  })

  it('two contributors of one name in one place: neither is used; withdrawing one, the other is', async () => {
    const ctx = await tree()
    const first = await ctx.plugin(contributing('first', null, variable('name', 'one')))
    await ctx.plugin(contributing('second', null, variable('name', 'two')))
    expect(values(ctx, null)).toEqual({})
    await first.dispose()
    expect(values(ctx, null)).toEqual({ name: 'two' })
  })

  it("one contributor's second variable of a name in one place is refused, and the first stays", async () => {
    const ctx = await tree()
    let second: unknown
    await ctx.plugin({
      name: 'twice',
      inject: { [requestContextKey]: { scope: null } },
      apply(c: Context) {
        c.requestContext.contributeVariable(variable('name', 'one'))
        second = c.requestContext.contributeVariable(variable('name', 'two'))
      },
    })
    expect(second).toMatchObject({ kind: 'rejected', reason: 'duplicate-name' })
    expect(values(ctx, null)).toEqual({ name: 'one' })
  })

  it("a scope's own variable goes over the deployment's", async () => {
    const ctx = await tree()
    await ctx.plugin(contributing('global', null, variable('name', 'global')))
    const local = await ctx.plugin(contributing('local', scope, variable('name', 'local')))
    expect(values(ctx, scope)).toEqual({ name: 'local' })
    await local.dispose()
    expect(values(ctx, scope)).toEqual({ name: 'global' })
  })
})
