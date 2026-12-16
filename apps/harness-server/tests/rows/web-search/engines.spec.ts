import { Context } from '@deepseek-ai/cordis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { scopeOfLayer } from '@omne-harness/assets'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { WebSearchCodec } from '@omne-harness/tool-host-local/web'
const searxngSearchCodec: WebSearchCodec = {
  acceptsConfiguration: () => true,
  encode: () => ({ ok: { method: 'GET', headers: {} } }),
  decode: () => ({ ok: [] }),
}
import { expect, it } from 'vitest'
import { WebSearchEnginesService } from '../../../src/rows/web-search/engines.ts'
it('scopes implementations to tenants and drains the original generation', async () => {
  const tenantText = JSON.stringify({
    organization: 'org_0123456789abcdefghjkmnpqrs',
    account: 'acc_0123456789abcdefghjkmnpqrs',
  })
  const tenant = tenantCodec.parse(tenantText)
  if (!tenant.ok) throw new Error('invalid test tenant')
  const ctx = new Context()
  await ctx.plugin(DynamisService)
  await ctx.plugin(WebSearchEnginesService)
  const engines = ctx.get('webSearchEngines')
  if (engines === undefined) throw new Error('engine service absent')
  const plugin = await ctx.plugin({
    name: 'tenant-search',
    inject: ['webSearchEngines'],
    apply(inner: Context) {
      inner.webSearchEngines.register(
        'private',
        searxngSearchCodec,
        scopeOfLayer('tenant', tenantText),
      )
    },
  })
  const bound = engines.resolve('private', tenant.value)
  expect(bound).toBeDefined()
  if (!bound) throw new Error('not bound')
  expect(await engines.borrow('private', tenant.value, 'not-the-generation')).toBeUndefined()
  const lease = await engines.borrow('private', tenant.value, bound.generation)
  expect(lease).toBeDefined()
  let done = false
  const leaving = plugin.dispose().then(() => {
    done = true
  })
  await new Promise(resolve => setTimeout(resolve, 10))
  expect(engines.resolve('private', tenant.value)).toBeUndefined()
  expect(done).toBe(false)
  lease?.release()
  await leaving
  expect(done).toBe(true)
  await ctx.fiber.dispose()
})

it('does not reuse an engine generation when a process tree is recreated', async () => {
  const parsed = tenantCodec.parse(
    JSON.stringify({
      organization: 'org_0123456789abcdefghjkmnpqrs',
      account: 'acc_0123456789abcdefghjkmnpqrs',
    }),
  )
  if (!parsed.ok) throw new Error('invalid tenant')
  const generation = async () => {
    const ctx = new Context()
    await ctx.plugin(DynamisService)
    await ctx.plugin(WebSearchEnginesService)
    await ctx.plugin({
      name: 'same-engine',
      inject: ['webSearchEngines'],
      apply(inner: Context) {
        inner.webSearchEngines.register('same', searxngSearchCodec)
      },
    })
    const value = ctx.get('webSearchEngines')?.resolve('same', parsed.value)?.generation
    await ctx.fiber.dispose()
    return value
  }
  const before = await generation()
  const after = await generation()
  expect(before).toBeDefined()
  expect(after).toBeDefined()
  expect(after).not.toBe(before)
})
