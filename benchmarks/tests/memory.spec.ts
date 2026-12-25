import { describe, expect, it } from 'vitest'
import { footprintBytes, memoryOf, proportionalBytes, roleOf } from '../src/driver/memory.ts'

const SERVE = '/usr/bin/node /srv/dist/lab/bin.js serve'

describe('the memory of a process', () => {
  it('is what footprint prints, in the unit it prints it in', () => {
    const line = (value: string) =>
      `node [77]: 64-bit    Footprint: ${value} (16384 bytes per page)\n    phys_footprint: ${value}\n    phys_footprint_peak: 9 GB\n`
    expect(footprintBytes(line('110 MB'))).toBe(110 * 1024 ** 2)
    expect(footprintBytes(line('1.5 GB'))).toBe(1.5 * 1024 ** 3)
    expect(footprintBytes(line('980 KB'))).toBe(980 * 1024)
  })

  it('is the proportional share smaps_rollup says, not the resident pages before it', () => {
    expect(proportionalBytes('Rss:   90 kB\nPss:   42 kB\nPss_Anon:   7 kB\n')).toBe(42 * 1024)
  })

  it('is missing, never nothing, where the text does not say it', () => {
    expect(footprintBytes('')).toBeNull()
    expect(footprintBytes('phys_footprint_peak: 9 GB')).toBeNull()
    expect(proportionalBytes('Rss: 90 kB')).toBeNull()
  })
})

describe('the memory of a server', () => {
  it('is told apart by the role each process was started in', () => {
    expect(roleOf(`${SERVE} --distribution /tmp/d.json`)).toBe('daemon')
    expect(roleOf(`${SERVE} --role storage --state-root /tmp`)).toBe('storage')
    expect(roleOf(`${SERVE} --role worker --slot 3`)).toBe('worker')
    expect(roleOf('/bin/sh -c "sleep 1"')).toBe('other')
  })

  it('adds the processes of a role up, and every process into the sum', () => {
    expect(
      memoryOf([
        { command: SERVE, bytes: 1 },
        { command: `${SERVE} --role storage`, bytes: 10 },
        { command: `${SERVE} --role worker --slot 1`, bytes: 100 },
        { command: `${SERVE} --role worker --slot 2`, bytes: 200 },
        { command: 'sleep', bytes: 1000 },
      ]),
    ).toEqual({ daemon: 1, storage: 10, worker: 300, other: 1000, sum: 1311 })
  })

  it('is missing when one process gives no reading, so that a part is never told as the whole', () => {
    expect(
      memoryOf([
        { command: SERVE, bytes: 1 },
        { command: `${SERVE} --role storage`, bytes: null },
      ]),
    ).toBeNull()
    expect(memoryOf([])).toBeNull()
  })
})
