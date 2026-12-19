import { spawnSync } from 'node:child_process'
import { mkdtempSync, existsSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  fallFileOf,
  keepFall,
  keptFall,
  PROCESS_FALL_FILE,
  takeLastFall,
  tracedFallOf,
} from '../src/process-fall.ts'
import { onUnit } from '../src/unit-context.ts'

const fresh = () => realpathSync(mkdtempSync(join(tmpdir(), 'omne-process-fall-')))

describe('what a process that went down left for the next one', () => {
  it('is read once: the next run does not count the same fall again', () => {
    const root = fresh()
    writeFileSync(
      join(root, PROCESS_FALL_FILE),
      JSON.stringify({ who: 'plugin:a', error: 'broke' }),
    )
    expect(takeLastFall(root)).toEqual({ who: 'plugin:a', error: 'broke' })
    expect(existsSync(join(root, PROCESS_FALL_FILE))).toBe(false)
    expect(takeLastFall(root)).toBeNull()
  })

  it('each role and slot reads only the fall of the process that ran in its place', () => {
    const root = fresh()
    const fall = { who: 'plugin:a', error: 'broke' }
    expect(fallFileOf({ role: 'worker', slot: 1 })).toBe('process-fall-worker-2.json')
    expect(fallFileOf({ role: 'storage' })).toBe('process-fall-storage.json')
    writeFileSync(join(root, fallFileOf({ role: 'worker', slot: 1 })), JSON.stringify(fall))
    expect(takeLastFall(root)).toBeNull()
    expect(takeLastFall(root, { role: 'storage' })).toBeNull()
    expect(takeLastFall(root, { role: 'worker', slot: 0 })).toBeNull()
    expect(takeLastFall(root, { role: 'worker', slot: 1 })).toEqual(fall)
    expect(takeLastFall(root, { role: 'worker', slot: 1 })).toBeNull()
  })

  it('is kept with the unit the process was at work on where it fell, and with which process it was', () => {
    const fall = { who: 'plugin:a', error: 'broke' }
    expect(keptFall(fall)).toEqual({ ...fall, unit: null, pid: process.pid })
    expect(onUnit('t/ses_1', () => keptFall(fall))).toEqual({
      ...fall,
      unit: 't/ses_1',
      pid: process.pid,
    })
  })

  it('is written for its owner alone to read, and the daemon reads back the unit the process was at work on', () => {
    const root = fresh()
    const owner = { role: 'worker', slot: 0 }
    onUnit('t/ses_1', () => keepFall(root, owner, { who: null, error: 'broke' }))
    expect(statSync(join(root, fallFileOf(owner))).mode & 0o777).toBe(0o600)
    expect(tracedFallOf(root, owner, process.pid)).toEqual({ unit: 't/ses_1', error: 'broke' })
    expect(takeLastFall(root, owner)).toEqual({ who: null, error: 'broke' })
  })

  it('tells the daemon the unit and the error only of the process that just ended, and stays for the next run to read', () => {
    const root = fresh()
    const owner = { role: 'worker', slot: 1 }
    const file = join(root, fallFileOf(owner))
    expect(tracedFallOf(root, owner, 41)).toBeUndefined()
    writeFileSync(file, JSON.stringify({ who: null, error: 'broke', unit: 't/ses_1', pid: 41 }))
    expect(tracedFallOf(root, owner, 42)).toBeUndefined()
    expect(tracedFallOf(root, { role: 'worker', slot: 0 }, 41)).toBeUndefined()
    expect(tracedFallOf(root, owner, 41)).toEqual({ unit: 't/ses_1', error: 'broke' })
    expect(takeLastFall(root, owner)).toEqual({ who: null, error: 'broke' })
    for (const kept of [
      '{',
      'null',
      '{"error":"broke","unit":null,"pid":41}',
      '{"unit":7,"pid":41}',
      '41',
    ]) {
      writeFileSync(file, kept)
      expect(tracedFallOf(root, owner, 41)).toBeUndefined()
    }
  })

  it('a fall traced to nobody keeps its reason and names nobody', () => {
    const root = fresh()
    writeFileSync(join(root, PROCESS_FALL_FILE), JSON.stringify({ who: null, error: 'broke' }))
    expect(takeLastFall(root)).toEqual({ who: null, error: 'broke' })
  })

  it.each([
    ['not JSON', '{'],
    ['not a fall', '{"who":"plugin:a"}'],
    ['null', 'null'],
  ])('%s: nothing is read, and nobody is blamed', (_, text) => {
    const root = fresh()
    writeFileSync(join(root, PROCESS_FALL_FILE), text)
    expect(takeLastFall(root)).toBeNull()
  })
})

describe('a process that falls on the work of a unit', () => {
  const source = new URL('../src/', import.meta.url).href
  const owner = { role: 'worker', slot: 0 }
  const fallen = (work: string) => {
    const root = fresh()
    const script = [
      `import { watchProcessFalls } from '${source}process-fall.ts'`,
      `import { onUnit } from '${source}unit-context.ts'`,
      `watchProcessFalls(${JSON.stringify(root)}, ${JSON.stringify(owner)})`,
      `onUnit('t/ses_1', () => { ${work} })`,
      'setTimeout(() => {}, 5000)',
    ].join('\n')
    const ran = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8',
      timeout: 20_000,
    })
    return { root, ran }
  }

  it.each([
    [
      'an exception nobody caught, in a timer the work started',
      "setTimeout(() => { throw new Error('boom') }, 1)",
    ],
    ['a rejection nobody took', "void Promise.resolve().then(() => { throw new Error('boom') })"],
  ])('%s: it leaves with 1, and its last words name the unit and the process', (_, work) => {
    const { root, ran } = fallen(work)
    expect([ran.status, ran.stderr.split('\n')[0]]).toEqual([
      1,
      'serve: uncaught: boom; traced to nobody',
    ])
    expect(tracedFallOf(root, owner, ran.pid)?.unit).toBe('t/ses_1')
    expect(tracedFallOf(root, owner, ran.pid)?.error).toContain('boom')
    expect(tracedFallOf(root, owner, ran.pid + 1)).toBeUndefined()
  })
})
