import { Context, type Fiber, type Plugin } from '@deepseek-ai/cordis'
import { describe, expect, test } from 'vitest'
import type { Entry } from '@omne-harness/dynamis'
import { DynamisService, dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import type { LoadedRow } from '../src/readiness.ts'
import { givenTo, rowOrder, stopOrderOf } from '../src/row-order.ts'
import type { RowAsks, RowId, RowManifest } from '../src/types.ts'

const POINT = 'test.checks'
const checkOf = (key: string): Entry => ({
  point: POINT,
  key,
  id: '',
  scope: [],
  rank: 0,
  digest: key,
  item: {},
})

type Row = Readonly<{ id: string; manifest: RowManifest; definition: Plugin.Object }>

function rowOf(
  id: string,
  {
    provides = [],
    injects = [],
    asks,
  }: Partial<Pick<RowManifest, 'provides' | 'injects'>> & {
    asks?: RowAsks
  },
  apply: (ctx: Context) => void = () => {},
): Row {
  return {
    id,
    manifest: {
      provides,
      injects,
      phase: 'business',
      sameProviderGroup: null,
      ...(asks === undefined ? {} : { asks }),
    },
    definition: {
      name: id,
      inject: [...injects],
      apply(ctx: Context) {
        for (const key of provides) ctx.provide(key, {})
        apply(ctx)
      },
    },
  }
}

/** What the order is told of a tree: nothing here names a row that gives a check. */
async function stopOrder(rows: readonly Row[], warned: string[] = []) {
  const root = new Context()
  await root.plugin(DynamisService)
  const loaded: { id: string; fiber: Fiber }[] = []
  for (const { id, definition } of rows) {
    const fiber = root.plugin(definition)
    await fiber
    loaded.push({ id, fiber })
  }
  const live = { root, loaded: loaded as unknown as readonly LoadedRow[] }
  const declared = rows.map(({ id, manifest }) => ({ row: { id: id as RowId }, manifest }))
  const order = stopOrderOf(rowOrder(declared, live), givenTo(declared, live), line =>
    warned.push(line),
  )
  await root.fiber.dispose()
  return (row: string) => order.get(row as RowId)
}

const SESSION = rowOf('session', { provides: ['session'] })
const HOST = rowOf('host', {
  injects: ['session'],
  asks: { services: ['views'], points: [POINT] },
})
const VIEWS = rowOf('views', { provides: ['views'] })
const giving = (id: string) =>
  rowOf(id, { injects: ['session', dynamisKey] }, ctx => void ctx.dynamis.put([checkOf(id)]))

describe('the order of a stop where a row still asks for something while it stops', () => {
  test('whoever contributes at the point it reads stops after it, also a row added with no list changed', async () => {
    const order = await stopOrder([SESSION, HOST, VIEWS, giving('goal'), giving('added')])
    expect(order('goal')).toEqual(['host'])
    expect(order('added')).toEqual(['host'])
    expect(order('views')).toEqual(['host'])
    expect(order('session')).toEqual(['host', 'goal', 'added'])
    expect(order('host')).toEqual([])
  })

  test('a contribution from a child fiber counts for its row', async () => {
    const nested = rowOf('nested', { injects: [dynamisKey] }, ctx => {
      ctx.plugin({
        name: 'below',
        inject: [dynamisKey],
        apply: (below: Context) => void below.dynamis.put([checkOf('nested')]),
      })
    })
    expect((await stopOrder([SESSION, HOST, nested]))('nested')).toEqual(['host'])
  })

  test('a contributor that needs the row stops before it, as it did, and that is said', async () => {
    const warned: string[] = []
    const needy = rowOf('needy', { injects: ['host', dynamisKey] }, ctx => {
      ctx.dynamis.put([checkOf('needy')])
    })
    const host = rowOf('host', {
      provides: ['host'],
      injects: ['session'],
      asks: { services: [], points: [POINT] },
    })
    const order = await stopOrder([SESSION, host, needy, giving('goal')], warned)
    expect(warned).toEqual([
      'host still asks needy for something while it stops, but needy needs host and stops before it',
    ])
    expect(order('host')).toEqual(['needy'])
    expect(order('needy')).toEqual([])
    expect(order('goal')).toEqual(['host', 'needy'])
  })
})
