import { describe, expect, it } from 'vitest'
import { labAssembly, labDistribution, processTree, processorTimeMs } from '../src/driver/lab.ts'
import { suitesUnder } from '../src/suites.ts'

describe('the assembly a run asks the lab for', () => {
  it('is the release as it ships unless the environment names a count of workers', () => {
    expect(labAssembly({})).toEqual({})
    expect(labAssembly({ OMNE_LAB_WORKERS: '2' })).toEqual({ workers: 2 })
    expect(() => labAssembly({ OMNE_LAB_WORKERS: '0' })).toThrow('OMNE_LAB_WORKERS')
  })

  it('states the Worker slots of the machine when the environment gives their total', () => {
    expect(labAssembly({ OMNE_LAB_WORKERS: '2', OMNE_LAB_WORKER_SLOTS: '12' })).toEqual({
      workers: 2,
      workerSlots: { total: 12 },
    })
    expect(labAssembly({ OMNE_LAB_WORKER_SLOTS: '12' })).toEqual({ workerSlots: { total: 12 } })
    for (const total of ['0', '1.5', 'many'])
      expect(() => labAssembly({ OMNE_LAB_WORKER_SLOTS: total })).toThrow(
        'OMNE_LAB_WORKER_SLOTS is a count',
      )
  })

  it('reads no profile: the variable that named one is not looked at', () => {
    expect(labAssembly({ OMNE_LAB_PROFILE: 'single' })).toEqual({})
  })

  it('lays the count over the release in the distribution the lab is given', () => {
    const release = { rows: [{ id: 'storage' }] }
    expect(labDistribution(release, {})).toEqual({ rows: [{ id: 'storage' }] })
    expect(labDistribution(release, { workers: 2 })).toEqual({
      workers: 2,
      rows: [{ id: 'storage' }],
    })
  })

  it('asks nobody for leave whatever the release starts a session in, and keeps the rest of the row', () => {
    const modes = { permission: 'auto_permission', collaboration: 'co-work' }
    const release = {
      rows: [{ id: 'agent-adoptions', config: { a: 1, runtime: { b: 2, modes } } }],
    }
    expect(labDistribution(release, {})['rows']).toEqual([
      {
        id: 'agent-adoptions',
        config: { a: 1, runtime: { b: 2, modes: { ...modes, permission: 'bypass-permissions' } } },
      },
    ])
  })

  it('enters the plan of every suite, so runs under different worker counts are never compared as the same assembly', () => {
    for (const suite of suitesUnder({})) {
      const tier = suite.tiers[0] ?? ''
      const plain = suite.plan(tier)
      const two = suitesUnder({ workers: 2 })
        .find(other => other.id === suite.id)
        ?.plan(tier)
      expect(plain.assembly).toHaveProperty('process', {})
      expect(two?.assembly).toEqual({ ...(plain.assembly as object), process: { workers: 2 } })
      expect(two?.workload).toEqual(plain.workload)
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

describe('the processor time a process used, as `ps` prints it', () => {
  it('reads minutes, seconds and hundredths, with hours and days when they are there', () => {
    expect([
      processorTimeMs('  0:00.00\n'),
      processorTimeMs('16:51.52'),
      processorTimeMs('75:03.10'),
      processorTimeMs('1:02:03.45'),
      processorTimeMs('2-01:00:00.00'),
    ]).toEqual([0, 1_011_520, 4_503_100, 3_723_450, 176_400_000])
  })

  it('reads nothing from what is no time: a process that is gone prints nothing', () => {
    expect([processorTimeMs(''), processorTimeMs('TIME'), processorTimeMs('1:xx.00')]).toEqual([
      null,
      null,
      null,
    ])
  })
})

describe('the lines of the lab the driver keeps', () => {
  it('are what the lab says of itself, and none of the telemetry the server prints on the same stream', async () => {
    const { answers } = await import('../src/driver/lab.ts')
    expect(answers({ accepting: true, port: 1 })).toBe(true)
    for (const kind of [
      'lab-step',
      'lab-storage',
      'lab-time',
      'lab-entry-kinds',
      'lab-cache-reasons',
    ])
      expect([kind, answers({ kind })]).toEqual([kind, true])
    expect(answers({ kind: 'telemetry', signal: 'log', fields: { text: 'x'.repeat(1000) } })).toBe(
      false,
    )
    expect(answers({ kind: 'shutdown-result' })).toBe(false)
    expect(answers({ accepting: false })).toBe(false)
    expect(answers({ kind: 7 })).toBe(false)
  })
})

describe('what a workspace holds once it is laid out', () => {
  it('is the note every lab has and the first part of each name the lab was asked for, each once', async () => {
    const { laidOutNames } = await import('../src/driver/lab.ts')
    expect(laidOutNames({})).toEqual(['notes.md'])
    expect(laidOutNames({ 'big-01.txt': 10, 'held/one.md': 2, 'held/two.md': 2 })).toEqual([
      'notes.md',
      'big-01.txt',
      'held',
    ])
  })
})

describe('taking a workspace back to what it was laid out with', () => {
  it('leaves those names and takes away everything else, directories and all', async () => {
    const { WORKSPACE_FILES } = await import('../src/suites/cache.ts')
    const { mkdtempSync, mkdirSync, writeFileSync, readdirSync } = await import('node:fs')
    const { join } = await import('node:path')
    const { tmpdir } = await import('node:os')
    const directory = mkdtempSync(join(tmpdir(), 'omne-workspace-'))
    writeFileSync(join(directory, 'notes.md'), 'kept')
    writeFileSync(join(directory, 'made.txt'), 'left by a scenario before')
    mkdirSync(join(directory, 'held'))
    writeFileSync(join(directory, 'held', 'AGENTS.md'), 'left as well')
    WORKSPACE_FILES.reset(directory, ['notes.md'])
    expect(readdirSync(directory)).toEqual(['notes.md'])
  })
})
