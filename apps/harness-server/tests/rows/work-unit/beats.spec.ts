import { describe, expect, it } from 'vitest'
import { beatsOf, claiming, standClaiming } from '../../../src/rows/work-unit/beats.ts'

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
  it('is told and brings a beat at once when no job of the tenant runs here yet: holding it is being its writer', () => {
    const told: string[] = []
    const claims = claiming(
      tenant => tenant === 'running',
      tenant => void told.push(`came ${tenant}`),
      tenant => void told.push(`beat ${tenant}`),
    )
    expect(claims('new', true)).toBe(true)
    expect(told).toEqual(['came new', 'beat new'])
    expect(claims('running', true)).toBe(true)
    expect(claims('elsewhere', false)).toBe(false)
    expect(told).toEqual(['came new', 'beat new'])
  })

  it('brings that beat once for each time it comes to hold it: a tenant whose jobs do not start waits for the next tick', () => {
    const beaten: string[] = []
    const claims = claiming(
      () => false,
      () => undefined,
      tenant => void beaten.push(tenant),
    )
    claims('stuck', true)
    claims('stuck', true)
    claims('stuck', true)
    expect(beaten).toEqual(['stuck'])
    expect(claims('stuck', false)).toBe(false)
    claims('stuck', true)
    expect(beaten).toEqual(['stuck', 'stuck'])
  })

  it('is noted from what the ledger says of where the unit stands; what the ledger cannot say notes nothing', async () => {
    const noted: unknown[] = []
    const answers = [{ kind: 'opened' }, { kind: 'held' }, { kind: 'unavailable' }] as const
    const asked: unknown[] = []
    let at = 0
    const stand = standClaiming(
      async (tenant: string, ownerGone: boolean) => {
        asked.push([tenant, ownerGone])
        return answers[at] ?? answers[0]
      },
      (tenant, mine) => {
        noted.push([tenant, mine])
        return mine
      },
    )
    for (at = 0; at < 3; at += 1) expect(await stand('t', at === 1)).toBe(answers[at])
    expect(noted).toEqual([
      ['t', true],
      ['t', false],
    ])
    expect(asked).toEqual([
      ['t', false],
      ['t', true],
      ['t', false],
    ])
  })
})
