import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { list, standingOf } from '@omne-harness/dynamis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import {
  reason,
  typeName,
  type ManagementType,
  type TypeName,
} from '@omne-harness/workspace-contract'
import {
  WORKSPACE_TYPES_POINT,
  workspaceTypesKey,
  workspaceTypesPlugin,
} from '@omne-harness/workspace-cordis-contract/cordis'

const T1 = 't1' as never
const T2 = 't2' as never
const scopeOf = (tenant: unknown) => ['tenant', String(tenant)]

/** A type that recognises nothing: these cases ask only which type is there. `by` tells two of one name apart. */
class Nowhere implements ManagementType {
  readonly name: TypeName
  readonly extends = null
  readonly by: string
  constructor(name: string, by = name) {
    this.name = typeName(name)!
    this.by = by
  }
  async recognise() {
    return { refused: reason('not-mine') }
  }
  admits() {
    return { kind: 'admitted' } as const
  }
  async inspect() {
    return { unavailable: 'nowhere' }
  }
}

function contributing(name: string, type: ManagementType) {
  return {
    name,
    inject: [workspaceTypesKey],
    apply(ctx: Context) {
      ctx.workspaceTypes.contribute(type)
    },
  }
}

/** What the loader of a tenant's plugin puts: a type in the scope of that tenant, under its name unless told. */
function tenantPuts(name: string, type: ManagementType, tenant: string, key: string = type.name) {
  return {
    name,
    inject: ['dynamis'],
    apply(ctx: Context) {
      ctx.dynamis.put(by => [
        {
          point: WORKSPACE_TYPES_POINT,
          key,
          id: '',
          scope: scopeOf(tenant),
          rank: 0,
          digest: `${key}@${by.fiber}`,
          item: type,
        },
      ])
    },
  }
}

async function tree() {
  const root = new Context()
  await root.plugin(DynamisService)
  await root.plugin(workspaceTypesPlugin, { scopeOf })
  return root
}

describe('the point workspace.types', () => {
  it('is declared on the server tree, one type per name, open to every scope', async () => {
    const root = await tree()
    const standing = standingOf(root.dynamis.registry(), WORKSPACE_TYPES_POINT, [])
    expect(standing).toMatchObject({
      kind: 'declared',
      contract: {
        title: '工作区的管理类型',
        tree: 'server',
        arity: 'keyed-one',
        resolve: 'conflict',
        item: { kind: 'effect' },
      },
    })
    expect(standing.kind === 'declared' && standing.contract.scopes).toBeUndefined()
  })

  it('a type is there while its contributor is loaded and gone when it unloads', async () => {
    const root = await tree()
    const directory = new Nowhere('directory')
    expect(root.workspaceTypes.current(T1)).toEqual([])
    const fiber = await root.plugin(contributing('filesystem', directory))
    expect(root.workspaceTypes.current(T1)).toEqual([directory])
    await fiber.dispose()
    expect(root.workspaceTypes.current(T1)).toEqual([])
  })

  it("a tenant's type is that tenant's alone; a type of the deployment is locked against it", async () => {
    const root = await tree()
    const mine = new Nowhere('notes')
    await root.plugin(tenantPuts('plugin notes', mine, 't1'))
    expect(root.workspaceTypes.current(T1)).toEqual([mine])
    expect(root.workspaceTypes.current(T2)).toEqual([])
    const official = new Nowhere('directory', 'official')
    await root.plugin(contributing('filesystem', official))
    await root.plugin(tenantPuts('plugin directory', new Nowhere('directory', 'plugin'), 't1'))
    expect(root.workspaceTypes.current(T1)).toEqual([official, mine])
  })

  it('two types of one name in the deployment are none, whoever came first; withdrawing one, the other stands', async () => {
    const root = await tree()
    const first = await root.plugin(contributing('first', new Nowhere('directory', 'first')))
    const second = new Nowhere('directory', 'second')
    await root.plugin(contributing('second', second))
    const git = new Nowhere('git')
    await root.plugin(contributing('git', git))
    expect(root.workspaceTypes.current(T1)).toEqual([git])
    await first.dispose()
    expect(root.workspaceTypes.current(T1)).toEqual([second, git])
  })

  it('two types of one name in a tenant are none for it and for no one else; withdrawing one, the other stands', async () => {
    const root = await tree()
    const one = await root.plugin(tenantPuts('one', new Nowhere('notes', 'one'), 't1'))
    const two = new Nowhere('notes', 'two')
    await root.plugin(tenantPuts('two', two, 't1'))
    await root.plugin(tenantPuts('elsewhere', new Nowhere('notes', 'elsewhere'), 't2'))
    expect(root.workspaceTypes.current(T1)).toEqual([])
    expect(root.workspaceTypes.current(T2)).toHaveLength(1)
    await one.dispose()
    expect(root.workspaceTypes.current(T1)).toEqual([two])
  })

  it('a type put under a key that is not its name is no type', async () => {
    const root = await tree()
    await root.plugin(tenantPuts('plugin notes', new Nowhere('directory'), 't1', 'notes'))
    expect(root.workspaceTypes.current(T1)).toEqual([])
  })

  it('the service going away takes the point and every type with it', async () => {
    const root = new Context()
    await root.plugin(DynamisService)
    const service = await root.plugin(workspaceTypesPlugin, { scopeOf })
    await root.plugin(contributing('filesystem', new Nowhere('directory')))
    await service.dispose()
    expect(root.get(workspaceTypesKey)).toBeUndefined()
    const registry = root.dynamis.registry()
    expect(registry.placed.filter(entry => entry.key === 'directory')).toEqual([])
    expect(list(registry, WORKSPACE_TYPES_POINT, null, [])).toMatchObject({
      kind: 'unavailable',
      reason: 'undeclared',
    })
  })
})
