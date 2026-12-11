import { describe, expect, it } from 'vitest'
import { labAssembly, labDistribution, processTree, processorTimeMs } from '../src/driver/lab.ts'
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

  it('names the profile in the distribution the lab is given, so a run of one process stays one whatever the release says', () => {
    const release = { profile: 'daemon', rows: [{ id: 'storage' }] }
    expect(labDistribution(release, undefined)).toEqual({
      profile: 'single',
      rows: [{ id: 'storage' }],
    })
    expect(labDistribution(release, { profile: 'daemon', workers: 2 })).toEqual({
      profile: 'daemon',
      workers: 2,
      rows: [{ id: 'storage' }],
    })
    expect(labDistribution({ rows: [] }, { profile: 'daemon' })).toEqual({
      profile: 'daemon',
      rows: [],
    })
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
