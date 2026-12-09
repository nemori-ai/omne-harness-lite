import { describe, expect, it } from 'vitest'
import { labAssembly, processTree } from '../src/driver/lab.ts'
import { suitesUnder } from '../src/suites.ts'

describe('the assembly a run asks the lab for', () => {
  it('is the one process of the release unless the environment names the daemon', () => {
    expect(labAssembly({})).toBeUndefined()
    expect(labAssembly({ OMNE_LAB_PROFILE: 'single' })).toBeUndefined()
    expect(labAssembly({ OMNE_LAB_PROFILE: 'daemon' })).toEqual({ profile: 'daemon' })
    expect(labAssembly({ OMNE_LAB_PROFILE: 'daemon', OMNE_LAB_WORKERS: '2' })).toEqual({
      profile: 'daemon',
      workers: 2,
    })
    expect(() => labAssembly({ OMNE_LAB_PROFILE: 'daemon', OMNE_LAB_WORKERS: '0' })).toThrow(
      'OMNE_LAB_WORKERS',
    )
  })

  it('states the Worker slots of the machine when the environment gives their total, under the daemon only', () => {
    const daemon = { OMNE_LAB_PROFILE: 'daemon', OMNE_LAB_WORKERS: '2' }
    expect(labAssembly({ ...daemon, OMNE_LAB_WORKER_SLOTS: '12' })).toEqual({
      profile: 'daemon',
      workers: 2,
      workerSlots: { total: 12 },
    })
    expect(labAssembly({ OMNE_LAB_PROFILE: 'daemon', OMNE_LAB_WORKER_SLOTS: '12' })).toEqual({
      profile: 'daemon',
      workerSlots: { total: 12 },
    })
    expect(labAssembly({ OMNE_LAB_WORKER_SLOTS: '12' })).toBeUndefined()
    for (const total of ['0', '1.5', 'many'])
      expect(() => labAssembly({ ...daemon, OMNE_LAB_WORKER_SLOTS: total })).toThrow(
        'OMNE_LAB_WORKER_SLOTS is a count',
      )
  })

  it('refuses a profile it does not know instead of measuring another one', () => {
    expect(() => labAssembly({ OMNE_LAB_PROFILE: 'cluster' })).toThrow(
      'OMNE_LAB_PROFILE is single or daemon',
    )
  })

  it('enters the plan of every suite, so a run under the daemon is never compared as the same assembly', () => {
    for (const suite of suitesUnder(undefined)) {
      const tier = suite.tiers[0] ?? ''
      const plain = suite.plan(tier)
      const daemon = suitesUnder({ profile: 'daemon' })
        .find(other => other.id === suite.id)
        ?.plan(tier)
      expect(plain.assembly).not.toHaveProperty('process')
      expect(daemon?.assembly).toEqual({
        ...(plain.assembly as object),
        process: { profile: 'daemon' },
      })
      expect(daemon?.workload).toEqual(plain.workload)
    }
  })
})

describe('the processes a reading of the server adds up', () => {
  it('are the process and everything under it, each once', () => {
    const children = new Map<number, number[]>([
      [10, [11, 12]],
      [11, [13]],
      [12, []],
      [13, []],
    ])
    expect(processTree(10, pid => children.get(pid) ?? [])).toEqual([10, 11, 13, 12])
    expect(processTree(12, pid => children.get(pid) ?? [])).toEqual([12])
  })

  it('stops at a process it already counted', () => {
    const looped = new Map<number, number[]>([
      [1, [2]],
      [2, [1]],
    ])
    expect(processTree(1, pid => looped.get(pid) ?? [])).toEqual([1, 2])
  })
})
