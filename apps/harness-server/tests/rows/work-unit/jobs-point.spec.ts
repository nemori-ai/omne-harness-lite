// The extension point `work-unit.tenant-jobs`: what counts as a job, and which jobs every process sees.
import { Context } from '@deepseek-ai/cordis'
import { deployment, type Entry } from '@omne-harness/dynamis'
import { DynamisService, dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { describe, expect, it } from 'vitest'
import {
  TENANT_JOBS_POINT,
  TenantJobsService,
  tenantJobsContract,
  tenantJobsKey,
  tenantJobsOf,
  type TenantJob,
} from '../../../src/rows/work-unit/tenant-jobs.ts'

const job = (key: string): TenantJob => ({ key, start: () => () => undefined })

async function point() {
  const root = new Context()
  await root.plugin(DynamisService)
  const tree = root.get(dynamisKey) as DynamisService
  const jobs = new TenantJobsService(root)
  return { root, tree, jobs }
}

/** Puts what is under the point as it is, the way a row that goes around `contribute` would. */
const put = (tree: DynamisService, key: string, item: unknown, digest = key): (() => void) =>
  tree.put(() => [
    { point: TENANT_JOBS_POINT, key, id: '', scope: deployment, rank: 0, digest, item } as Entry,
  ])

/** Another row of the tree: what it puts is its own, and leaves when it does. */
async function row(root: Context, apply: (ctx: Context) => void) {
  return root.plugin({ name: 'a-row', inject: [dynamisKey, tenantJobsKey], apply })
}
const keysOf = (tree: DynamisService): string[] =>
  tenantJobsOf(tree)
    .map(each => each.key)
    .sort()

describe('the jobs every process sees', () => {
  it('are the jobs contributed, each until the one who contributed it takes it back', async () => {
    const { tree, jobs } = await point()
    expect(tenantJobsOf(tree)).toEqual([])
    const sweep = job('media-sweep')
    const withdraw = jobs.contribute(sweep)
    expect(tenantJobsOf(tree)).toEqual([sweep])
    withdraw()
    expect(tenantJobsOf(tree)).toEqual([])
  })

  it('are those of every row, and a row that leaves takes its own with it', async () => {
    const { root, tree } = await point()
    await row(root, ctx => void (ctx.get(tenantJobsKey) as TenantJobsService).contribute(job('a')))
    const second = await row(
      root,
      ctx => void (ctx.get(tenantJobsKey) as TenantJobsService).contribute(job('b')),
    )
    expect(keysOf(tree)).toEqual(['a', 'b'])
    await second.dispose()
    expect(keysOf(tree)).toEqual(['a'])
  })

  it('hold no job under a key two rows contributed, and still hold the other keys', async () => {
    const { root, tree, jobs } = await point()
    jobs.contribute(job('kept'))
    await row(
      root,
      ctx => void put(ctx.get(dynamisKey) as DynamisService, 'twice', job('twice'), 'one'),
    )
    expect(keysOf(tree)).toEqual(['kept', 'twice'])
    const other = await row(
      root,
      ctx => void put(ctx.get(dynamisKey) as DynamisService, 'twice', job('twice'), 'another'),
    )
    expect(keysOf(tree)).toEqual(['kept'])
    await other.dispose()
    expect(keysOf(tree)).toEqual(['kept', 'twice'])
  })

  it('hold no job under a key two rows contributed through the point, whatever the jobs are', async () => {
    const { root, tree } = await point()
    const contribute = (ctx: Context, key: string): void =>
      void (ctx.get(tenantJobsKey) as TenantJobsService).contribute(job(key))
    await row(root, ctx => contribute(ctx, 'twice'))
    await row(root, ctx => contribute(ctx, 'twice'))
    expect(keysOf(tree)).toEqual([])
  })

  it('count one job two rows both contributed as one declaration, not as a conflict', async () => {
    const { root, tree } = await point()
    const shared = job('shared')
    const contribute = (ctx: Context): void =>
      void (ctx.get(tenantJobsKey) as TenantJobsService).contribute(shared)
    await row(root, contribute)
    await row(root, contribute)
    expect(tenantJobsOf(tree)).toEqual([shared])
  })

  it('leave out what is no job: not an object, no key, no start, or a key that is not the one it is under', async () => {
    const { tree, jobs } = await point()
    const real = job('real')
    jobs.contribute(real)
    put(tree, 'a-word', 'not a job')
    put(tree, 'nothing', null)
    put(tree, 'no-start', { key: 'no-start' })
    put(tree, 'no-key', { start: () => () => undefined })
    put(tree, 'key-not-text', { key: 7, start: () => () => undefined })
    put(tree, 'start-not-a-function', { key: 'start-not-a-function', start: 'now' })
    put(tree, 'under-another-key', job('its-own-key'))
    expect(tenantJobsOf(tree)).toEqual([real])
  })
})

describe('the point itself', () => {
  it('is provided under its own name and declared once, as a keyed point of the server that conflicts on two', async () => {
    const { root } = await point()
    expect(tenantJobsKey).toBe('tenantJobs')
    expect(root.get(tenantJobsKey)).toBeInstanceOf(TenantJobsService)
    expect(tenantJobsContract).toMatchObject({
      name: 'work-unit.tenant-jobs',
      tree: 'server',
      arity: 'keyed-one',
      keyFrom: null,
      resolve: 'conflict',
      binding: 'run',
      item: { kind: 'effect', fields: { key: 'string', start: 'function' } },
      version: 1,
      revision: 1,
      keys: 'private',
      conformance: null,
    })
  })

  it('says what it gives, what happens on an error, and shows a declaration that names the point', () => {
    for (const field of ['title', 'key', 'gives', 'onError', 'summary'] as const)
      expect(tenantJobsContract[field].length, field).toBeGreaterThan(3)
    expect(tenantJobsContract.onError).toContain('a key with two declarations is no job anywhere')
    const [declaration, ...module] = (tenantJobsContract.example ?? '').split('\n')
    expect(JSON.parse(declaration ?? '')).toEqual({
      point: 'work-unit.tenant-jobs',
      key: 'media-sweep',
      module: 'job.js',
      export: 'job',
    })
    expect(module).toEqual([
      'job.js:',
      'export function job() {',
      '  return {',
      '    key: "media-sweep",',
      '    start: tenant => {',
      '      const timer = setInterval(() => void sweepMediaOf(tenant), 60000)',
      '      return () => clearInterval(timer)',
      '    },',
      '  }',
      '}',
    ])
  })
})
