import { Context, type Plugin } from '@deepseek-ai/cordis'
import { declare, type Contract, type Registry } from '@omne-harness/dynamis'
import { describe, expect, it } from 'vitest'
import {
  DeploymentContributionsService,
  DynamisRefused,
  DynamisService,
  type DeploymentEntry,
} from '../src/cordis.ts'

const point = (name: string, version: number): Contract => ({
  title: name,
  name,
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'k',
  gives: 'nothing',
  item: {
    kind: 'data',
    fields: { label: 'string' },
    shape: { kind: 'object', fields: { label: { shape: { kind: 'text' } } } },
  },
  trial: 'Put one, then read the point: it is there.',
  example: '{"point":"<point>","key":"<key>","data":{"label":"one"}}',
  resolve: 'conflict',
  binding: 'run',
  onError: 'none',
  version,
  revision: 1,
  keys: 'private',
  conformance: null,
  summary: `the point ${name}`,
})

const contribution = (over: Partial<DeploymentEntry> = {}): DeploymentEntry => ({
  point: 'host.one',
  major: 1,
  key: 'k',
  digest: 'host.one/k',
  item: { label: 'k' },
  ...over,
})

async function tree(): Promise<Readonly<{ ctx: Context; dynamis: DynamisService }>> {
  const ctx = new Context()
  await ctx.plugin(DynamisService)
  await ctx.plugin(DeploymentContributionsService)
  return { ctx, dynamis: ctx.get('dynamis') as DynamisService }
}

const external = (name: string, apply: (ctx: Context) => unknown): Plugin.Object => ({
  name,
  inject: ['deploymentContributions'],
  apply,
})

const placed = (registry: Registry) =>
  registry.placed.map(entry => ({
    point: entry.point,
    key: entry.key,
    id: entry.id,
    scope: entry.scope,
    fiber: entry.instance.fiber,
  }))

describe('deployment contributions', () => {
  it('puts what the caller gives at the scope of the whole deployment, as an effect of the caller', async () => {
    const { ctx, dynamis } = await tree()
    await ctx.plugin(
      external('ext', inner => {
        inner.deploymentContributions.put([contribution()])
      }),
    )
    expect(placed(dynamis.registry())).toEqual([
      { point: 'host.one', key: 'k', id: '', scope: [], fiber: 'ext' },
    ])
  })

  it('takes the entries away when the caller leaves', async () => {
    const { ctx, dynamis } = await tree()
    const fork = await ctx.plugin(
      external('ext', inner => {
        inner.deploymentContributions.put([contribution()])
      }),
    )
    expect(placed(dynamis.registry())).toHaveLength(1)
    await fork.dispose()
    expect(placed(dynamis.registry())).toEqual([])
  })

  it('refuses the whole batch when a point is declared at another major; nothing is put and the caller fails', async () => {
    const { ctx, dynamis } = await tree()
    await ctx.plugin({
      name: 'host',
      inject: ['dynamis'],
      apply: inner => void inner.dynamis.put([declare(point('host.one', 2))]),
    })
    const loading = ctx.plugin(
      external('ext', inner => {
        inner.deploymentContributions.put([
          contribution({ point: 'host.two', key: 'free' }),
          contribution(),
        ])
      }),
    )
    await expect(loading).rejects.toBeInstanceOf(DynamisRefused)
    await expect(loading).rejects.toMatchObject({ reason: 'invalid' })
    await expect(loading).rejects.toThrow(/host\.one.*major 1.*major 2/u)
    expect(placed(dynamis.registry()).filter(entry => entry.fiber === 'ext')).toEqual([])
  })

  it('puts entries for a point declared at the same major, and for a point not declared yet', async () => {
    const { ctx, dynamis } = await tree()
    await ctx.plugin({
      name: 'host',
      inject: ['dynamis'],
      apply: inner => void inner.dynamis.put([declare(point('host.one', 1))]),
    })
    await ctx.plugin(
      external('ext', inner => {
        inner.deploymentContributions.put([
          contribution(),
          contribution({ point: 'host.later', key: 'k', digest: 'host.later/k' }),
        ])
      }),
    )
    expect(
      placed(dynamis.registry())
        .filter(entry => entry.fiber === 'ext')
        .map(entry => entry.point)
        .sort(),
    ).toEqual(['host.later', 'host.one'])
  })

  it('drains a batch written to be drained before it is taken', async () => {
    const { ctx, dynamis } = await tree()
    const drained: string[] = []
    const fork = await ctx.plugin(
      external('ext', inner => {
        inner.deploymentContributions.put([contribution()], {
          drain: async instance => void drained.push(instance.fiber),
        })
      }),
    )
    await fork.dispose()
    expect(drained).toEqual(['ext'])
    expect(placed(dynamis.registry())).toEqual([])
  })
})
