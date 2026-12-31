import type { Context } from '@deepseek-ai/cordis'
import { scopeOfLayer } from '@omne-harness/assets'
import { declare, empty, install, type Contract, type Registry } from '@omne-harness/dynamis'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { describe, expect, it } from 'vitest'
import { pluginEffectPorts, serverPointsOf } from '../../../src/rows/plugin-host/effect-ports.ts'

const contract = (name: string, kind: Contract['item']['kind'], binding: Contract['binding']) =>
  ({
    name,
    tree: 'server',
    arity: 'keyed-one',
    keyFrom: null,
    key: 'a name',
    gives: 'nothing',
    item: { kind, fields: {}, shape: { kind: 'json' } },
    trial: 'Put one, then read the point: it is there.',
    example: `{"point":"${name}","key":"<key>","data":{}}`,
    resolve: 'most-specific',
    binding,
    onError: 'nothing',
    version: 1,
    revision: 1,
    keys: 'private',
    conformance: null,
    summary: `The ${name} point.`,
    title: name,
  }) satisfies Contract

function registryWith(contracts: readonly Contract[]): Registry {
  const made = install(
    empty,
    { fiber: 'test', generation: 1 },
    contracts.map(each => declare(each)),
  )
  if (made.kind !== 'installed') throw new Error(JSON.stringify(made))
  return made.registry
}

describe('the points of the server tree, as a plugin member is checked against them', () => {
  const registry = registryWith([
    contract('skill.skills', 'data', 'run'),
    contract('agent.agents', 'data', 'run'),
    contract('tool.cards', 'data', 'run'),
    contract('loop.steps', 'effect', 'build'),
  ])
  const listing = (creation: 'none' | 'data' | 'directory') => ({
    category: 'c',
    display: { title: 't', summary: 's' },
    creation,
    point: 'p',
  })
  const categories = {
    atPoint: (point: string) =>
      point === 'skill.skills'
        ? listing('directory')
        : point === 'agent.agents'
          ? listing('none')
          : undefined,
  }

  it('the point of a category takes what the category is made from; another takes data or code as declared', () => {
    expect(
      serverPointsOf(registry, categories, 'tenant-1').map(({ rules: _rules, ...rest }) => rest),
    ).toEqual([
      {
        name: 'dynamis.points',
        side: 'server',
        takes: 'data',
        when: 'running',
        title: '拓展点的目录',
        version: expect.stringMatching(/^\d+\.\d+$/u),
      },
      {
        name: 'agent.agents',
        side: 'server',
        takes: 'data',
        when: 'running',
        title: 'agent.agents',
        version: expect.stringMatching(/^\d+\.\d+$/u),
      },
      {
        name: 'loop.steps',
        side: 'server',
        takes: 'code',
        when: 'build',
        title: 'loop.steps',
        version: expect.stringMatching(/^\d+\.\d+$/u),
      },
      {
        name: 'skill.skills',
        side: 'server',
        takes: 'directory',
        when: 'running',
        title: 'skill.skills',
        version: expect.stringMatching(/^\d+\.\d+$/u),
      },
      {
        name: 'tool.cards',
        side: 'server',
        takes: 'data',
        when: 'running',
        title: 'tool.cards',
        version: expect.stringMatching(/^\d+\.\d+$/u),
      },
    ])
  })

  it('a point that takes code tells whether a guest form takes the data of a member too', () => {
    const made = install(empty, { fiber: 'host', generation: 1 }, [
      declare(contract('notes.blocks', 'pure', 'run')),
      declare(contract('notes.cards', 'pure', 'run')),
      declare(contract('plugin.guest-forms', 'pure', 'build')),
      {
        point: 'plugin.guest-forms',
        key: 'notes.blocks',
        id: '',
        scope: [],
        rank: 0,
        digest: 'form',
        item: { form: () => ({}), gives: 'g', example: 'e' },
      },
    ])
    if (made.kind !== 'installed') throw new Error(JSON.stringify(made))
    const told = serverPointsOf(made.registry, undefined, 'tenant-1')
    expect(told.find(point => point.name === 'notes.blocks')).toMatchObject({
      takes: 'code',
      form: true,
    })
    expect(told.find(point => point.name === 'notes.cards')).not.toHaveProperty('form')
  })

  it('a point a plugin of one tenant declared is a point for that tenant alone (C25)', () => {
    const made = install(registry, { fiber: 'plugin:dream@v1', generation: 1 }, [
      declare(contract('dream.sources', 'data', 'run'), ['tenant', 'tenant-1']),
    ])
    if (made.kind !== 'installed') throw new Error(JSON.stringify(made))
    const names = (tenant: string) =>
      serverPointsOf(made.registry, undefined, tenant).map(point => point.name)
    expect(names('tenant-1')).toContain('dream.sources')
    expect(names('tenant-2')).not.toContain('dream.sources')
    expect(names('tenant-2')).toContain('dynamis.points')
  })

  it('gives none when the tree is not there', () => {
    expect(serverPointsOf(undefined, categories, 'tenant-1')).toEqual([])
  })
})

describe('一个租户的 Plugin 声明的点，别的租户看不到', () => {
  const own = contract('notes.board', 'data', 'run')
  const shared = contract('skill.skills', 'data', 'run')

  function registryWithTenantPoint(): Registry {
    const made = install(empty, { fiber: 'plugin:notes', generation: 1 }, [
      declare(shared),
      declare(own, scopeOfLayer('tenant', 'tenant-1')),
    ])
    if (made.kind !== 'installed') throw new Error(JSON.stringify(made))
    return made.registry
  }

  it('持有它的那个租户看得到它，也看得到整个部署的那些', () => {
    const names = serverPointsOf(registryWithTenantPoint(), undefined, 'tenant-1').map(
      point => point.name,
    )
    expect(names).toContain('notes.board')
    expect(names).toContain('skill.skills')
  })

  it('别的租户只看得到整个部署的，那一个点在它眼里不存在', () => {
    const names = serverPointsOf(registryWithTenantPoint(), undefined, 'tenant-2').map(
      point => point.name,
    )
    expect(names).not.toContain('notes.board')
    expect(names).toContain('skill.skills')
  })
})

describe('pluginEffectPorts reads lent ports and served protocols visible to the tenant', () => {
  it('lists keys at plugin.ports and access.protocols when present, and empty when registry or point is absent', () => {
    const emptyPorts = pluginEffectPorts({ get: () => undefined } as unknown as Context)
    expect(emptyPorts.serverPorts?.('tenant-1')).toEqual([])
    expect(emptyPorts.serverProtocols?.('tenant-1')).toEqual([])

    const made = install(empty, { fiber: 'host', generation: 1 }, [
      declare(contract('plugin.ports', 'effect', 'build')),
      declare(contract('access.protocols', 'effect', 'run')),
      {
        point: 'plugin.ports',
        key: 'storage',
        id: '',
        scope: [],
        rank: 0,
        digest: 'p1',
        item: {},
      },
      {
        point: 'access.protocols',
        key: 'notification/v2',
        id: '',
        scope: [],
        rank: 0,
        digest: 'a1',
        item: {},
      },
      {
        point: 'access.protocols',
        key: 'board/v1',
        id: '',
        scope: scopeOfLayer('tenant', 'tenant-1'),
        rank: 0,
        digest: 'a2',
        item: {},
      },
    ])
    if (made.kind !== 'installed') throw new Error(JSON.stringify(made))
    const ports = pluginEffectPorts({
      get: (key: string) => (key === dynamisKey ? { registry: () => made.registry } : undefined),
    } as unknown as Context)
    expect(ports.serverPorts?.('tenant-1')).toEqual(['storage'])
    expect(ports.serverProtocols?.('tenant-1')).toEqual(['board/v1', 'notification/v2'])
    expect(ports.serverProtocols?.('tenant-2')).toEqual(['notification/v2'])
  })
})
