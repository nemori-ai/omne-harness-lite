import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { standingOf } from '@omne-harness/dynamis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import {
  inputSourceName,
  screenInput,
  type IntakeProcessor,
  type UtteranceResolver,
} from '@omne-harness/session-contract'
import {
  SESSION_BEFORE_INTAKE_POINT,
  SESSION_UTTERANCE_RESOLVER_POINT,
  sessionBeforeIntakeKey,
  sessionBeforeIntakePlugin,
  sessionUtteranceResolverKey,
} from '@omne-harness/session-cordis-contract/cordis'

const T1 = 't1' as never
const T2 = 't2' as never
const scopeOf = (tenant: unknown) => ['tenant', String(tenant)]

const processor = (name: string): IntakeProcessor<unknown> => ({
  name,
  run: async () => ({ kind: 'pass' }),
})
const resolver = (name: string): UtteranceResolver<unknown> => ({
  name,
  resolve: async () => ({ kind: 'unavailable', diagnostic: name }),
})

function contributor(name: string, ...processors: IntakeProcessor<unknown>[]) {
  return {
    name,
    inject: [sessionBeforeIntakeKey],
    apply(ctx: Context) {
      for (const each of processors) ctx.sessionBeforeIntake.register(each)
    },
  }
}

/** What the loader of a tenant's plugin puts: an item in the scope of that tenant. */
function tenantPuts(name: string, point: string, key: string, item: object, tenant: string) {
  return {
    name,
    inject: ['dynamis'],
    apply(ctx: Context) {
      ctx.dynamis.put(by => [
        { point, key, id: '', scope: scopeOf(tenant), rank: 0, digest: `${key}@${by.fiber}`, item },
      ])
    },
  }
}

const names = (root: Context, tenant = T1) =>
  root.sessionBeforeIntake.current(tenant)?.map(each => each.name) ?? null

/** The member to copy of a point, made as the loader makes a code member: its export called once. */
async function copied(root: Context, point: string): Promise<{ key: string; item: object }> {
  const standing = standingOf(root.dynamis.registry(), point, [])
  const example = standing.kind === 'declared' ? (standing.contract.example ?? '') : ''
  const [first = '{}', , ...file] = example.split('\n')
  const member = JSON.parse(first) as { key: string; export: string }
  const code = `data:text/javascript,${encodeURIComponent(file.join('\n'))}`
  const module = (await import(/* @vite-ignore */ code)) as Record<string, (host: object) => object>
  return { key: member.key, item: module[member.export]!({ ports: {} }) }
}

const words = { role: 'user', blocks: [] } as never

async function tree() {
  const root = new Context()
  await root.plugin(DynamisService)
  await root.plugin(sessionBeforeIntakePlugin, { scopeOf })
  return root
}

describe('the registration point session.before-intake (IC-13)', () => {
  it('a processor is there while its plugin is loaded and gone when it unloads', async () => {
    const root = await tree()
    expect(names(root)).toEqual([])
    const fiber = await root.plugin(contributor('media', processor('media.references')))
    expect(names(root)).toEqual(['media.references'])
    await fiber.dispose()
    expect(names(root)).toEqual([])
  })

  it('the processors of every contributor are listed in the order of their names', async () => {
    const root = await tree()
    const first = await root.plugin(contributor('media', processor('media.references')))
    await root.plugin(contributor('audit', processor('audit.words'), processor('audit.b')))
    expect(names(root)).toEqual(['audit.b', 'audit.words', 'media.references'])
    await first.dispose()
    expect(names(root)).toEqual(['audit.b', 'audit.words'])
  })

  it("a tenant's processor runs for that tenant only, in the order of the names; one of the deployment is locked against it", async () => {
    const root = await tree()
    await root.plugin(contributor('media', processor('media.references')))
    const notes = processor('notes.tags')
    await root.plugin(
      tenantPuts('plugin notes', SESSION_BEFORE_INTAKE_POINT, notes.name, notes, 't1'),
    )
    expect(names(root, T1)).toEqual(['media.references', 'notes.tags'])
    expect(names(root, T2)).toEqual(['media.references'])
    const mine = processor('media.references')
    await root.plugin(
      tenantPuts('plugin media', SESSION_BEFORE_INTAKE_POINT, mine.name, mine, 't1'),
    )
    expect(root.sessionBeforeIntake.current(T1)?.[0]).not.toBe(mine)
  })

  it("two processors of one name in a tenant make its list unreadable, and no one else's; withdrawing one, the other runs", async () => {
    const root = await tree()
    const one = processor('notes.tags')
    const first = await root.plugin(
      tenantPuts('one', SESSION_BEFORE_INTAKE_POINT, one.name, one, 't1'),
    )
    const two = processor('notes.tags')
    await root.plugin(tenantPuts('two', SESSION_BEFORE_INTAKE_POINT, two.name, two, 't1'))
    expect(root.sessionBeforeIntake.current(T1)).toBeNull()
    expect(names(root, T2)).toEqual([])
    await first.dispose()
    expect(root.sessionBeforeIntake.current(T1)).toEqual([two])
  })

  it("a tenant's processor that cannot run or is under another key is not run; the others of the tenant are", async () => {
    const root = await tree()
    const put = (key: string, item: object) =>
      root.plugin(tenantPuts(key, SESSION_BEFORE_INTAKE_POINT, key, item, 't1'))
    await put('notes.idle', { name: 'notes.idle', run: 'not a function' })
    await put('notes.posing', processor('notes.other'))
    await put('notes.Bad', processor('notes.Bad'))
    await put('notes.tags', processor('notes.tags'))
    expect(names(root, T1)).toEqual(['notes.tags'])
  })

  it('the member to copy runs for its tenant alone, lets the input pass and changes nothing', async () => {
    const root = await tree()
    const { key, item } = await copied(root, SESSION_BEFORE_INTAKE_POINT)
    await root.plugin(tenantPuts('copy', SESSION_BEFORE_INTAKE_POINT, key, item, 't1'))
    expect(names(root, T1)).toEqual([key])
    expect(names(root, T2)).toEqual([])
    const screened = await screenInput({
      processors: root.sessionBeforeIntake.current(T1) ?? [],
      original: words,
      source: inputSourceName('session.member'),
      request: { input: 'i1', operation: 'o1' } as never,
      access: { principal: null, tenant: T1, session: 's1' } as never,
    })
    expect(screened).toEqual({ kind: 'screened', effective: words })
  })

  it('refuses a processor that is not one: its contributor fails and nothing is put', async () => {
    const root = await tree()
    await expect(root.plugin(contributor('bad', processor('Bad Name')))).rejects.toThrow(
      /is not a processor name/u,
    )
    expect(names(root)).toEqual([])
  })

  it('the service going away takes every processor with it', async () => {
    const root = new Context()
    await root.plugin(DynamisService)
    const service = await root.plugin(sessionBeforeIntakePlugin, { scopeOf })
    await root.plugin(contributor('media', processor('media.references')))
    await service.dispose()
    expect(root.get(sessionBeforeIntakeKey)).toBeUndefined()
  })
})

describe('the registration point session.utterance-resolver', () => {
  const registering = (name: string, given: UtteranceResolver<unknown>) => ({
    name,
    inject: [sessionUtteranceResolverKey],
    apply(ctx: Context) {
      ctx.sessionUtteranceResolver.register(given)
    },
  })

  it("holds the deployment's resolver for every tenant; a tenant's own is locked out", async () => {
    const root = await tree()
    const official = resolver('slash-command')
    await root.plugin(registering('slash-command', official))
    expect(root.sessionUtteranceResolver.current(T1)).toBe(official)
    await root.plugin(
      tenantPuts('plugin', SESSION_UTTERANCE_RESOLVER_POINT, '', resolver('mine'), 't1'),
    )
    expect(root.sessionUtteranceResolver.current(T1)).toBe(official)
  })

  it('the member to copy, without one of the deployment, keeps the words of its tenant alone', async () => {
    const root = await tree()
    const { key, item } = await copied(root, SESSION_UTTERANCE_RESOLVER_POINT)
    await root.plugin(tenantPuts('copy', SESSION_UTTERANCE_RESOLVER_POINT, key, item, 't1'))
    expect(root.sessionUtteranceResolver.current(T2)).toBeNull()
    const resolved = await root.sessionUtteranceResolver.current(T1)?.resolve({
      original: words,
    } as never)
    expect(resolved).toEqual({ kind: 'input', effective: words })
  })

  it("a tenant's resolver that does not resolve is none", async () => {
    const root = await tree()
    await root.plugin(
      tenantPuts('idle', SESSION_UTTERANCE_RESOLVER_POINT, '', { name: 'idle', resolve: 1 }, 't1'),
    )
    expect(root.sessionUtteranceResolver.current(T1)).toBeNull()
  })

  it("without one of the deployment, a tenant's resolver is that tenant's alone; two of them are none", async () => {
    const root = await tree()
    const mine = resolver('mine')
    const first = await root.plugin(
      tenantPuts('one', SESSION_UTTERANCE_RESOLVER_POINT, '', mine, 't1'),
    )
    expect(root.sessionUtteranceResolver.current(T1)).toBe(mine)
    expect(root.sessionUtteranceResolver.current(T2)).toBeNull()
    await root.plugin(
      tenantPuts('two', SESSION_UTTERANCE_RESOLVER_POINT, '', resolver('two'), 't1'),
    )
    expect(root.sessionUtteranceResolver.current(T1)).toBeNull()
    await first.dispose()
    expect(root.sessionUtteranceResolver.current(T1)?.name).toBe('two')
  })
})
