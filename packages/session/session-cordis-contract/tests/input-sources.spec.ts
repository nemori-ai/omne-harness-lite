import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { inputSourceName, type InputSourceDeclaration } from '@omne-harness/session-contract'
import {
  SESSION_INPUT_SOURCES_POINT,
  sessionInputSourcesKey,
  sessionInputSourcesPlugin,
} from '@omne-harness/session-cordis-contract/cordis'

const NAME = inputSourceName('probe.task')
const T1 = 't1' as never
const T2 = 't2' as never
const scopeOf = (tenant: unknown) => ['tenant', String(tenant)]
const declaration: InputSourceDeclaration = {
  name: NAME,
  label: 'Probe task',
  accepts: { subject: 'system', component: 'probe', screened: false },
  wake: 'always',
}

function contributor(name: string, declared = declaration) {
  return {
    name,
    inject: [sessionInputSourcesKey],
    apply(ctx: Context) {
      ctx.sessionInputSources.register(declared)
    },
  }
}

/** What the loader of a tenant's plugin puts: a declaration in the scope of that tenant. */
function tenantPuts(name: string, declared: InputSourceDeclaration, tenant: string) {
  return {
    name,
    inject: ['dynamis'],
    apply(ctx: Context) {
      ctx.dynamis.put(by => [
        {
          point: SESSION_INPUT_SOURCES_POINT,
          key: declared.name,
          id: '',
          scope: scopeOf(tenant),
          rank: 0,
          digest: `${declared.name}@${by.fiber}`,
          item: declared,
        },
      ])
    },
  }
}

async function tree() {
  const root = new Context()
  await root.plugin(DynamisService)
  await root.plugin(sessionInputSourcesPlugin, { scopeOf })
  return root
}

describe('the registration point session.input-sources (IC-13)', () => {
  it('a contribution is there while its plugin is loaded and gone when it unloads', async () => {
    const root = await tree()
    expect(root.sessionInputSources.lookup(NAME, T1)).toEqual({ kind: 'absent' })
    const fiber = await root.plugin(contributor('probe'))
    expect(root.sessionInputSources.lookup(NAME, T1)).toEqual({ kind: 'registered', declaration })
    expect(root.sessionInputSources.official(NAME)).toEqual({ kind: 'registered', declaration })
    await fiber.dispose()
    expect(root.sessionInputSources.lookup(NAME, T1)).toEqual({ kind: 'absent' })
  })

  it('the withdrawal of one contributor leaves the declaration of another', async () => {
    const root = await tree()
    const other = { ...declaration, name: inputSourceName('probe.other') }
    const first = await root.plugin(contributor('first'))
    await root.plugin(contributor('second', other))
    await first.dispose()
    expect(root.sessionInputSources.lookup(NAME, T1)).toEqual({ kind: 'absent' })
    expect(root.sessionInputSources.lookup(other.name, T1)).toMatchObject({ kind: 'registered' })
  })

  it('refuses a declaration that is not one: its contributor fails and nothing is put', async () => {
    const root = await tree()
    const bad = { ...declaration, label: ' ' }
    await expect(root.plugin(contributor('bad', bad))).rejects.toThrow(/has no label/u)
    expect(root.sessionInputSources.lookup(NAME, T1)).toEqual({ kind: 'absent' })
  })

  it("a tenant's source is there for that tenant only, not as the deployment's; one of the deployment is locked against it", async () => {
    const root = await tree()
    const other = { ...declaration, name: inputSourceName('notes.saved') }
    await root.plugin(tenantPuts('plugin notes', other, 't1'))
    expect(root.sessionInputSources.lookup(other.name, T1)).toMatchObject({ kind: 'registered' })
    expect(root.sessionInputSources.lookup(other.name, T2)).toEqual({ kind: 'absent' })
    expect(root.sessionInputSources.official(other.name)).toEqual({ kind: 'absent' })
    await root.plugin(contributor('probe'))
    await root.plugin(tenantPuts('plugin probe', { ...declaration, wake: 'never' }, 't1'))
    expect(root.sessionInputSources.lookup(NAME, T1)).toEqual({ kind: 'registered', declaration })
  })

  it('two declarations of one name in a tenant are absent to it and to no one else; withdrawing one, the other stands', async () => {
    const root = await tree()
    const first = await root.plugin(tenantPuts('one', declaration, 't1'))
    const quiet = { ...declaration, wake: 'never' } as const
    await root.plugin(tenantPuts('two', quiet, 't1'))
    expect(root.sessionInputSources.lookup(NAME, T1)).toEqual({ kind: 'absent' })
    await first.dispose()
    expect(root.sessionInputSources.lookup(NAME, T1)).toEqual({
      kind: 'registered',
      declaration: quiet,
    })
  })

  it('the service going away takes every declaration with it', async () => {
    const root = new Context()
    await root.plugin(DynamisService)
    const service = await root.plugin(sessionInputSourcesPlugin, { scopeOf })
    await root.plugin(contributor('probe'))
    await service.dispose()
    expect(root.get(sessionInputSourcesKey)).toBeUndefined()
  })
})
