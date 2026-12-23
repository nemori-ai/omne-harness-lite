import { describe, expect, it } from 'vitest'
import { measuredOf } from '../src/suites/idle.ts'

const MIB = 1024 ** 2

describe('the memory an idle server keeps', () => {
  it('is reported by role, right after the work and after the rest, and gates nothing', () => {
    const memory = (daemon: number, storage: number, worker: number) => ({
      daemon: daemon * MIB,
      storage: storage * MIB,
      worker: worker * MIB,
      other: 0,
      sum: (daemon + storage + worker) * MIB,
    })
    const { readings, gates } = measuredOf({
      worked: memory(230, 1150, 800),
      idle: memory(230, 810, 360),
    })
    const named = (name: string) => readings.find(one => one.name === name)?.value
    expect(named('memory of the whole server, idle for 45 s')).toBe(1400)
    expect(named('memory of the storage service, idle for 45 s')).toBe(810)
    expect(named('memory of the workers, right after a round')).toBe(800)
    expect(readings).toHaveLength(10)
    expect(gates).toEqual([])
  })
})
