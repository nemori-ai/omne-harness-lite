import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  createSessionInstance,
  defaultSchedulingPolicy,
  type SchedulingPolicy,
  type SessionDependencies,
} from '../src/index.ts'

function countedDependencies(): { dependencies: SessionDependencies<string>; calls: () => number } {
  let calls = 0
  const port = new Proxy(
    {},
    {
      get: () => () => {
        calls += 1
        return Promise.resolve({ failure: { kind: 'unavailable', owner: 't', diagnostic: 't' } })
      },
    },
  )
  const current = { current: () => null }
  const dependencies = {
    accessCheck: port,
    transactions: port,
    workPrincipals: port,
    directory: current,
    identity: port,
    evidence: port,
    clock: port,
    idle: port,
    context: port,
    agentDrive: current,
    scopeRelease: current,
    callControl: current,
    principals: { coordinator: 'system:coordinator', maintainer: 'system:maintainer' },
    admission: { current: () => [] },
  } as unknown as SessionDependencies<string>
  return { dependencies, calls: () => calls }
}

const configuration = { policy: defaultSchedulingPolicy }

describe('start conditions', () => {
  for (const missing of ['accessCheck', 'transactions', 'workPrincipals', 'principals'] as const)
    it(`without ${missing} no instance is constructed and no dependency is called`, () => {
      const { dependencies, calls } = countedDependencies()
      const without = {
        ...dependencies,
        [missing]: undefined,
      } as unknown as SessionDependencies<string>
      expect(() => createSessionInstance(without, configuration)).toThrow(missing)
      expect(calls()).toBe(0)
    })

  it('the ports resolved per call may be absent at construction', () => {
    const { dependencies, calls } = countedDependencies()
    const instance = createSessionInstance(dependencies, configuration)
    expect(typeof instance.facesFor).toBe('function')
    expect(calls()).toBe(0)
  })
})

describe('configuration', () => {
  it('the defaults are the SPEC SchedulingPolicy seeds', () => {
    expect(defaultSchedulingPolicy).toEqual({
      command: { retriesOnChanged: 3 },
      advance: { retryDelaysMs: [1000, 5000, 30000] },
      recoveryScan: {
        periodMs: 30000,
        pageSize: 100,
        startupRetryDelaysMs: [1000, 5000, 30000],
        unansweredChecks: 10,
      },
      pendingResolution: { retryIntervalMs: 5000, maxAttempts: 60 },
      controlReplay: {
        intervalMs: 10000,
        steadyRepeats: 6,
        multiplier: 2,
        maxIntervalMs: 300000,
      },
      cascade: { intervalMs: 10000, steadyRepeats: 6, multiplier: 2, maxIntervalMs: 300000 },
    })
  })

  it('every value of the policy is read by something that runs on it', () => {
    const src = join(import.meta.dirname, '../src')
    const code = readdirSync(src)
      .filter(file => file !== 'policy.ts')
      .map(file => readFileSync(join(src, file), 'utf8'))
      .join('\n')
    const named = (name: string) => new RegExp(`\\b${name}\\b`, 'u').test(code)
    const unread = Object.entries(defaultSchedulingPolicy).flatMap(([group, values]) =>
      Object.keys(values)
        .filter(name => !code.includes(`policy.${group}`) || !named(name))
        .map(name => `${group}.${name}`),
    )
    expect(unread).toEqual([])
  })

  function withField(path: string, value: unknown): SchedulingPolicy {
    const policy = structuredClone(defaultSchedulingPolicy) as Record<string, unknown>
    const keys = path.split('.')
    let node = policy
    for (const key of keys.slice(0, -1)) node = node[key] as Record<string, unknown>
    node[keys.at(-1) as string] = value
    return policy as SchedulingPolicy
  }

  const numeric = [
    'command.retriesOnChanged',
    'recoveryScan.periodMs',
    'recoveryScan.pageSize',
    'recoveryScan.unansweredChecks',
    'pendingResolution.retryIntervalMs',
    'pendingResolution.maxAttempts',
    'controlReplay.intervalMs',
    'controlReplay.steadyRepeats',
    'controlReplay.multiplier',
    'controlReplay.maxIntervalMs',
    'cascade.intervalMs',
    'cascade.steadyRepeats',
    'cascade.multiplier',
    'cascade.maxIntervalMs',
  ]
  for (const path of numeric)
    it(`${path}: a negative or non-finite value is refused with the field path`, () => {
      const { dependencies, calls } = countedDependencies()
      for (const value of [-1, Number.NaN, Number.POSITIVE_INFINITY, '5'])
        expect(() =>
          createSessionInstance(dependencies, { policy: withField(path, value) }),
        ).toThrow(`policy.${path}`)
      expect(calls()).toBe(0)
    })

  for (const path of numeric)
    it(`${path}: zero is refused`, () => {
      const { dependencies } = countedDependencies()
      expect(() => createSessionInstance(dependencies, { policy: withField(path, 0) })).toThrow(
        `policy.${path}`,
      )
    })

  for (const path of ['advance.retryDelaysMs', 'recoveryScan.startupRetryDelaysMs'])
    it(`${path}: an empty or negative backoff sequence is refused`, () => {
      const { dependencies } = countedDependencies()
      expect(() => createSessionInstance(dependencies, { policy: withField(path, []) })).toThrow(
        `policy.${path}`,
      )
      expect(() =>
        createSessionInstance(dependencies, { policy: withField(path, [10, -1]) }),
      ).toThrow(`policy.${path}.1`)
    })

  // A retry that follows its failure at once is no backoff: every wait of a sequence has a floor.
  for (const path of ['advance.retryDelaysMs', 'recoveryScan.startupRetryDelaysMs'])
    it(`${path}: a wait of zero is refused, wherever it stands in the sequence`, () => {
      const { dependencies } = countedDependencies()
      for (const [delays, at] of [
        [[0], 0],
        [[10, 0, 30], 1],
      ] as const)
        expect(() =>
          createSessionInstance(dependencies, { policy: withField(path, delays) }),
        ).toThrow(`policy.${path}.${String(at)}: zero`)
    })

  it('a non-integer count is refused', () => {
    const { dependencies } = countedDependencies()
    expect(() =>
      createSessionInstance(dependencies, { policy: withField('recoveryScan.pageSize', 1.5) }),
    ).toThrow('policy.recoveryScan.pageSize')
  })
})
