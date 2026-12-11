import { describe, expect, it } from 'vitest'
import { beatsOf, claiming } from '../../../src/rows/work-unit/beats.ts'

const settle = () => new Promise(done => setTimeout(done, 0))

describe('the beats of the tenant jobs', () => {
  it('run one at a time, and one asked while another runs comes once right after it', async () => {
    let release: () => void = () => {}
    let runs = 0
    const beats = beatsOf(async () => {
      runs += 1
      await new Promise<void>(done => (release = done))
    })
    beats.beat()
    beats.beat()
    beats.beat()
    await settle()
    expect(runs).toBe(1)
    release()
    await settle()
    expect(runs).toBe(2)
    release()
    await settle()
    expect(runs).toBe(2)
  })

  it('go on after a beat that threw', async () => {
    let runs = 0
    const beats = beatsOf(async () => {
      runs += 1
      if (runs === 1) throw new Error('the directory is away')
    })
    beats.beat()
    await settle()
    beats.beat()
    await settle()
    expect(runs).toBe(2)
  })

  it('carry the tenants claimed since the last one, whether or not the directory lists them yet', async () => {
    const carried: (readonly string[])[] = []
    let release: () => void = () => {}
    const beats = beatsOf(async claimed => {
      carried.push(claimed)
      await new Promise<void>(done => (release = done))
    })
    beats.beat('a')
    beats.beat('b')
    beats.beat()
    await settle()
    release()
    await settle()
    release()
    await settle()
    expect(carried).toEqual([['a'], ['b']])
  })
})

describe('a tenant unit this process comes to hold', () => {
  it('brings a beat at once when no job of the tenant runs here yet: holding it is being its writer', async () => {
    const beaten: string[] = []
    const owns = claiming(
      async tenant => tenant !== 'elsewhere',
      tenant => tenant === 'running',
      tenant => beaten.push(`beat ${tenant ?? ''}`),
    )
    expect(await owns('new')).toBe(true)
    expect(beaten).toEqual(['beat new'])
    expect(await owns('running')).toBe(true)
    expect(await owns('elsewhere')).toBe(false)
    expect(beaten).toEqual(['beat new'])
  })

  it('brings that beat once for each time it comes to hold it: a tenant whose jobs do not start waits for the next tick', async () => {
    const beaten: string[] = []
    let mine = true
    const owns = claiming(
      async () => mine,
      () => false,
      tenant => beaten.push(tenant),
    )
    await owns('stuck')
    await owns('stuck')
    await owns('stuck')
    expect(beaten).toEqual(['stuck'])
    mine = false
    expect(await owns('stuck')).toBe(false)
    mine = true
    await owns('stuck')
    expect(beaten).toEqual(['stuck', 'stuck'])
  })
})
