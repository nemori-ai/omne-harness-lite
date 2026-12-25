import { createServerSide, type ServerSidePorts } from '@omne-harness/plugin-host-local'
import {
  floorKeyOf,
  lacksText,
  type FloorPort,
  type Outcome,
  type Wanted,
} from '@omne-harness/plugin-protocol'
import { describe, expect, it } from 'vitest'

const wanted = (name: string, version = 'v1'): Wanted => ({
  name,
  version,
  members: [],
  needs: [],
  files: [],
})

function world(
  over: Partial<ServerSidePorts> = {},
  risen: Record<string, string[]> = {},
  stopped: Record<string, Record<string, string>> = {},
) {
  const log: string[] = []
  const floor: FloorPort = {
    rise(tenant) {
      log.push(`rise ${tenant}`)
      const reasons = stopped[tenant]
      return {
        want: risen[tenant] ?? [],
        held: tenant in risen,
        ...(reasons !== undefined && { stopped: Object.keys(reasons), reasons }),
      }
    },
    stop: (tenant, key, reason) => void log.push(`stop ${tenant} ${key} ${reason}`),
    want: (tenant, fiber) => void log.push(`want ${tenant} ${fiber}`),
    unwant: (tenant, fiber) => void log.push(`unwant ${tenant} ${fiber}`),
    settle: tenant => void log.push(`settle ${tenant}`),
  }
  const side = createServerSide({
    floor,
    install: async (tenant, { name, version }): Promise<Outcome> => {
      log.push(`install ${tenant} ${name}@${version}`)
      return {
        kind: 'installed',
        remove: () => void log.push(`remove ${tenant} ${name}@${version}`),
      }
    },
    ...over,
  })
  return { side, log }
}

const kinds = (states: ReadonlyMap<string, { kind: string }> | undefined) =>
  states === undefined ? undefined : Object.fromEntries([...states].map(([n, s]) => [n, s.kind]))

describe('what each tenant is to load on the server, brought there one tenant at a time', () => {
  it('tells the floor before each load, and that the tenant settled once every load has an outcome', async () => {
    const { side, log } = world()
    side.converge('alice', [wanted('tidy')])
    await side.idle()
    expect(log).toEqual([
      'rise alice',
      `want alice ${floorKeyOf('tidy', 'v1')}`,
      'install alice tidy@v1',
      'settle alice',
    ])
    expect(kinds(side.states('alice'))).toEqual({ tidy: 'loaded' })
    expect(side.states('bob')).toBeUndefined()
  })

  it('keeps the tenants apart: what one is to load changes nothing of another', async () => {
    const { side, log } = world()
    side.converge('alice', [wanted('tidy')])
    side.converge('bob', [wanted('tidy', 'v9')])
    await side.idle()
    side.converge('alice', [])
    await side.idle()
    expect(log).toContain('remove alice tidy@v1')
    expect(log).not.toContain('remove bob tidy@v9')
    expect(log).toContain(`unwant alice ${floorKeyOf('tidy', 'v1')}`)
    expect(kinds(side.states('alice'))).toEqual({})
    expect(kinds(side.states('bob'))).toEqual({ tidy: 'loaded' })
    expect(side.tenants()).toEqual(['alice', 'bob'])
  })

  it('does not load what the floor holds back, in the version it holds; another version is loaded', async () => {
    const { side, log } = world({}, { alice: [floorKeyOf('tidy', 'v1')] })
    side.converge('alice', [wanted('tidy'), wanted('other')])
    await side.idle()
    expect(kinds(side.states('alice'))).toEqual({ tidy: 'held', other: 'loaded' })
    expect(log).not.toContain('install alice tidy@v1')
    side.converge('alice', [wanted('tidy', 'v2'), wanted('other')])
    await side.idle()
    expect(log).toContain('install alice tidy@v2')
    expect(kinds(side.states('alice'))).toEqual({ tidy: 'loaded', other: 'loaded' })
  })

  it('a load that fails is an outcome: the tenant settles, and the reason is kept', async () => {
    const { side, log } = world({
      install: async () => ({ kind: 'failed', reason: 'member 1 (a b): no' }),
    })
    side.converge('alice', [wanted('tidy')])
    await side.idle()
    expect(side.states('alice')?.get('tidy')).toEqual({
      kind: 'failed',
      version: 'v1',
      reason: 'member 1 (a b): no',
    })
    expect(log.at(-1)).toBe('settle alice')
  })

  it('tells who watches which tenant moved', async () => {
    const { side } = world()
    const moved: string[] = []
    const stop = side.watch(tenant => void moved.push(tenant))
    side.converge('alice', [wanted('tidy')])
    await side.idle()
    stop()
    side.converge('alice', [])
    await side.idle()
    expect(new Set(moved)).toEqual(new Set(['alice']))
    expect(moved.length).toBeGreaterThanOrEqual(2)
  })

  it('lists the tenants it took up in order, and a watcher that stopped hears nothing more', async () => {
    const { side } = world()
    const moved: string[] = []
    const stop = side.watch(tenant => void moved.push(tenant))
    side.converge('bob', [wanted('tidy')])
    side.converge('alice', [wanted('tidy')])
    await side.idle()
    expect(side.tenants()).toEqual(['alice', 'bob'])
    stop()
    const heard = moved.length
    side.converge('bob', [])
    await side.idle()
    expect(moved).toHaveLength(heard)
  })

  it('a load the list no longer asks for in that version fails without loading', async () => {
    let release: () => void = () => undefined
    const loads: string[] = []
    const { side } = world({
      install: async (_tenant, { version }) => {
        loads.push(version)
        if (version === 'v1') await new Promise<void>(resolve => (release = resolve))
        return { kind: 'installed', remove: () => undefined }
      },
    })
    side.converge('alice', [wanted('tidy', 'v1')])
    side.converge('alice', [wanted('tidy', 'v2')])
    release()
    await side.idle()
    expect(loads).toEqual(['v1', 'v2'])
    expect(side.states('alice')?.get('tidy')).toMatchObject({ kind: 'loaded', version: 'v2' })
  })

  it('stopping takes back everything loaded and tells the floor each tenant settled: an orderly stop is not going down', async () => {
    const { side, log } = world()
    side.converge('alice', [wanted('tidy')])
    side.converge('bob', [wanted('pill')])
    await side.idle()
    log.length = 0
    await side.stop()
    expect(new Set(log)).toEqual(
      new Set(['remove alice tidy@v1', 'remove bob pill@v1', 'settle alice', 'settle bob']),
    )
    side.converge('alice', [wanted('late')])
    await side.idle()
    expect(log).not.toContain('install alice late@v1')
  })
})

describe('a waiting plugin is loaded again when what it lacks is there', () => {
  it('rechecks only the waiting ones whose lacks are all there, and tells the floor it is not wanted while it waits', async () => {
    const outcomes: Outcome[] = [{ kind: 'waiting', lacks: [{ kind: 'port', name: 'store' }] }]
    let there = false
    const asked: string[] = []
    const { side, log } = world({
      install: async (tenant, { name }): Promise<Outcome> => {
        log.push(`install ${tenant} ${name}`)
        return outcomes.shift() ?? { kind: 'installed', remove: () => undefined }
      },
      present: (tenant, lacks) => (asked.push(`${tenant} ${lacksText(lacks)}`), there),
    })
    side.converge('alice', [wanted('tidy'), wanted('other')])
    await side.idle()
    expect(kinds(side.states('alice'))).toEqual({ tidy: 'waiting', other: 'loaded' })
    expect(log).toContain(`unwant alice ${floorKeyOf('tidy', 'v1')}`)
    expect(log.at(-1)).toBe('settle alice')

    side.recheck()
    await side.idle()
    expect(asked).toEqual(['alice port store'])
    expect(kinds(side.states('alice'))).toEqual({ tidy: 'waiting', other: 'loaded' })

    there = true
    side.recheck()
    await side.idle()
    expect(kinds(side.states('alice'))).toEqual({ tidy: 'loaded', other: 'loaded' })
    expect(log.filter(line => line === 'install alice tidy')).toHaveLength(2)
    // Nothing waits now: a further change of the registry loads nothing again.
    side.recheck()
    await side.idle()
    expect(log.filter(line => line.startsWith('install'))).toHaveLength(3)
  })
})

describe('a loaded plugin whose point is gone waits for it', () => {
  it('asks of the points its members stand on; one gone unloads it and it waits, the point back loads the same version', async () => {
    const standing = (name: string): Wanted => ({
      ...wanted(name),
      members: [
        { point: 'skins.sources', key: 'park', data: {} },
        { point: 'skins.sources', key: 'pier', data: {} },
        { point: 'notification.sources', key: `${name}.news`, data: {} },
      ],
    })
    let gone = false
    const asked: string[] = []
    const { side, log } = world({
      gone: (tenant, points) => {
        asked.push(`${tenant} ${lacksText(points)}`)
        return gone ? points.filter(point => point.name === 'skins.sources') : []
      },
      present: () => !gone,
    })
    side.converge('alice', [standing('more'), wanted('bare')])
    await side.idle()
    side.recheck()
    await side.idle()
    expect(asked).toEqual(['alice point skins.sources, point notification.sources', 'alice '])
    expect(kinds(side.states('alice'))).toEqual({ more: 'loaded', bare: 'loaded' })

    gone = true
    side.recheck()
    await side.idle()
    expect(side.states('alice')?.get('more')).toEqual({
      kind: 'waiting',
      version: 'v1',
      lacks: [{ kind: 'point', name: 'skins.sources' }],
    })
    expect(log).toContain('remove alice more@v1')
    expect(log).toContain(`unwant alice ${floorKeyOf('more', 'v1')}`)

    gone = false
    side.recheck()
    await side.idle()
    expect(kinds(side.states('alice'))).toEqual({ more: 'loaded', bare: 'loaded' })
    expect(log.filter(line => line === 'install alice more@v1')).toHaveLength(2)
  })
})

describe('a plugin the floor stops for its calls', () => {
  it('is stopped on the floor with the reason, taken down and held; a new version is loaded', async () => {
    const { side, log } = world()
    side.converge('alice', [wanted('tidy')])
    await side.idle()
    side.halt('alice', 'tidy', 'v1', 'its calls failed 10 times in a row')
    await side.idle()
    expect(log).toContain(
      `stop alice ${floorKeyOf('tidy', 'v1')} its calls failed 10 times in a row`,
    )
    expect(log).toContain('remove alice tidy@v1')
    expect(side.states('alice')?.get('tidy')).toEqual({
      kind: 'held',
      version: 'v1',
      reason: 'its calls failed 10 times in a row',
    })
    side.converge('alice', [wanted('tidy', 'v2')])
    await side.idle()
    expect(log).toContain('install alice tidy@v2')
    expect(log).toContain(`unwant alice ${floorKeyOf('tidy', 'v1')}`)
  })

  it('starts held with the reason the floor kept from the last run', async () => {
    const { side, log } = world(
      {},
      {},
      { alice: { [floorKeyOf('tidy', 'v1')]: 'its calls failed 10 times in a row' } },
    )
    side.converge('alice', [wanted('tidy')])
    await side.idle()
    expect(log).not.toContain('install alice tidy@v1')
    expect(side.states('alice')?.get('tidy')).toEqual({
      kind: 'held',
      version: 'v1',
      reason: 'its calls failed 10 times in a row',
    })
  })
})

describe('a plugin with an optional member on a point another plugin declares', () => {
  const P = 'drawing.pieces'
  const Q = 'drawing.more'
  const R = 'tool.sources'
  const life: Wanted = {
    name: 'life',
    version: 'v1',
    members: [
      { point: R, key: 'life', data: {} },
      { point: P, key: 'weather', data: {}, optional: true },
      { point: Q, key: 'map', data: {}, optional: true },
    ],
    needs: [],
    files: [],
  }

  function registry(...there: string[]) {
    const declared = new Set([R, ...there])
    const rules = new Map<string, string>()
    const log: string[] = []
    const live = new Set<string>()
    const tagOf = (version: string, present: readonly string[] | undefined) =>
      `${version}[${(present ?? []).join(',')}]`
    const { side } = world({
      install: async (_tenant, { version }, present) => {
        const tag = tagOf(version, present)
        log.push(`install ${tag}`)
        live.add(tag)
        return {
          kind: 'installed',
          remove: () => {
            log.push(`remove ${tag}`)
            live.delete(tag)
            if (live.size === 0) log.push('nothing live')
          },
        }
      },
      present: (_tenant, lacks) => lacks.every(({ name }) => declared.has(name)),
      gone: (_tenant, points) => points.filter(({ name }) => !declared.has(name)),
      rulesOf: (_tenant, point) => rules.get(point),
    })
    const change = (point: string, there: boolean) => {
      if (there) declared.add(point)
      else declared.delete(point)
      side.recheck()
    }
    return { side, log, live, change, declared, rules }
  }

  it('its point appears: the same version is loaded again with it, and the old generation goes once the new one is up', async () => {
    const r = registry()
    r.side.converge('alice', [life])
    await r.side.idle()
    expect(r.log).toEqual(['install v1[]'])
    r.change(P, true)
    await r.side.idle()
    expect(r.log).toEqual(['install v1[]', 'install v1[drawing.pieces]', 'remove v1[]'])
    expect(r.side.states('alice')?.get('life')).toEqual({
      kind: 'loaded',
      version: 'v1',
      present: [P],
    })
  })

  it('its point leaves: a new generation without it, never waiting', async () => {
    const r = registry(P)
    r.side.converge('alice', [life])
    await r.side.idle()
    const kinds: string[] = []
    r.side.watch(() => kinds.push(r.side.states('alice')?.get('life')?.kind ?? 'none'))
    r.change(P, false)
    await r.side.idle()
    expect(r.log).toEqual([
      'install v1[drawing.pieces]',
      'install v1[]',
      'remove v1[drawing.pieces]',
    ])
    expect(kinds).not.toContain('waiting')
    expect(r.side.states('alice')?.get('life')?.kind).toBe('loaded')
  })

  it('its point is there with other rules: the member is judged again by them, once, and what is required never leaves', async () => {
    const r = registry(P)
    r.rules.set(P, 'lax')
    r.side.converge('alice', [life])
    await r.side.idle()
    r.rules.set(P, 'strict')
    r.rules.set(R, 'other rules of a point that is not optional')
    r.side.recheck()
    await r.side.idle()
    r.side.recheck()
    await r.side.idle()
    expect(r.log).toEqual([
      'install v1[drawing.pieces@lax]',
      'install v1[drawing.pieces@strict]',
      'remove v1[drawing.pieces@lax]',
    ])
  })

  it('a required point leaves: the plugin waits as before', async () => {
    const r = registry(P)
    r.side.converge('alice', [life])
    await r.side.idle()
    r.change(R, false)
    await r.side.idle()
    expect(r.side.states('alice')?.get('life')).toMatchObject({
      kind: 'waiting',
      lacks: [{ kind: 'point', name: R }],
    })
  })

  it('a change of the registry that changes no optional point loads nothing again', async () => {
    const r = registry(P)
    r.side.converge('alice', [life])
    await r.side.idle()
    r.change('elsewhere.points', true)
    r.side.recheck()
    await r.side.idle()
    expect(r.log).toEqual(['install v1[drawing.pieces]'])
  })

  it('over every way its optional points come and go, what is required stays loaded at every step', async () => {
    type Move = readonly [string, boolean]
    const MOVES: readonly Move[] = [
      [P, true],
      [P, false],
      [Q, true],
      [Q, false],
    ]
    const runs = (length: number): (readonly Move[])[] =>
      length === 0 ? [[]] : runs(length - 1).flatMap(run => MOVES.map(move => [...run, move]))
    for (const length of [1, 2, 3, 4])
      for (const run of runs(length)) {
        const r = registry()
        r.side.converge('alice', [life])
        await r.side.idle()
        for (const [point, there] of run) {
          r.change(point, there)
          await r.side.idle()
          const state = r.side.states('alice')?.get('life')
          const expected = [P, Q].filter(each => r.declared.has(each)).sort()
          expect(state).toEqual({ kind: 'loaded', version: 'v1', present: expected })
          expect([...r.live]).toEqual([`v1[${expected.join(',')}]`])
        }
        expect(r.log).not.toContain('nothing live')
      }
  })
})
