import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { standingOf } from '@omne-harness/dynamis'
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
/** A tenant's source is for members: a plugin has no system subject. */
const member: InputSourceDeclaration = { ...declaration, accepts: { subject: 'member' } }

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

const entryAt = (key: string, fiber: string) => ({
  point: SESSION_INPUT_SOURCES_POINT,
  key,
  id: '',
  scope: scopeOf('t1'),
  rank: 0,
  digest: `${key}@${fiber}`,
})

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
    const other = { ...member, name: inputSourceName('notes.saved') }
    await root.plugin(tenantPuts('plugin notes', other, 't1'))
    expect(root.sessionInputSources.lookup(other.name, T1)).toMatchObject({ kind: 'registered' })
    expect(root.sessionInputSources.lookup(other.name, T2)).toEqual({ kind: 'absent' })
    expect(root.sessionInputSources.official(other.name)).toEqual({ kind: 'absent' })
    await root.plugin(contributor('probe'))
    await root.plugin(tenantPuts('plugin probe', { ...member, wake: 'never' }, 't1'))
    expect(root.sessionInputSources.lookup(NAME, T1)).toEqual({ kind: 'registered', declaration })
  })

  it("a tenant's item that is no declaration, is under another name or names a system subject is absent to it; the member to copy counts", async () => {
    const root = await tree()
    const put = (name: string, item: object, key = NAME) =>
      root.plugin(tenantPuts(name, { ...member, ...item, name: key } as never, 't1'))
    await put('no label', { label: ' ' })
    await put('system', { accepts: declaration.accepts }, inputSourceName('notes.system'))
    const posing = await root.plugin({
      name: 'posing',
      inject: ['dynamis'],
      apply(ctx: Context) {
        const item = { ...member, name: 'notes.other' }
        ctx.dynamis.put(by => [{ ...entryAt('notes.posing', by.fiber), item }])
      },
    })
    expect(root.sessionInputSources.lookup(NAME, T1)).toEqual({ kind: 'absent' })
    expect(root.sessionInputSources.lookup(inputSourceName('notes.system'), T1)).toEqual({
      kind: 'absent',
    })
    expect(root.sessionInputSources.lookup(inputSourceName('notes.posing'), T1)).toEqual({
      kind: 'absent',
    })
    await posing.dispose()
    const standing = standingOf(root.dynamis.registry(), SESSION_INPUT_SOURCES_POINT, [])
    const example = standing.kind === 'declared' ? standing.contract.example : undefined
    const copy = JSON.parse(example?.split('\n')[0] ?? '{}') as { key: string; data: object }
    await root.plugin({
      name: 'copy',
      inject: ['dynamis'],
      apply(ctx: Context) {
        ctx.dynamis.put(by => [{ ...entryAt(copy.key, by.fiber), item: copy.data }])
      },
    })
    const copied = root.sessionInputSources.lookup(inputSourceName(copy.key), T1)
    expect(copied).toEqual({ kind: 'registered', declaration: copy.data })
    expect(root.sessionInputSources.lookup(inputSourceName(copy.key), T2)).toEqual({
      kind: 'absent',
    })
  })

  it('two declarations of one name in a tenant are absent to it and to no one else; withdrawing one, the other stands', async () => {
    const root = await tree()
    const first = await root.plugin(tenantPuts('one', member, 't1'))
    const quiet = { ...member, wake: 'never' } as const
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
