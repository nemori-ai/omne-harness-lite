import { describe, expect, it } from 'vitest'
import { NO_TRAIL, before, stepTrail, type AssetRef, type Trail } from '../src/model/trail.ts'

const agent: AssetRef = { category: 'AgentDefinition', name: 'coding' }
const shell: AssetRef = { category: 'tool', name: 'Shell' }
const skill: AssetRef = { category: 'skill', name: 'review' }
const endpoint: AssetRef = { category: 'mcp', name: 'docs' }

const run = (state: Trail, ...events: Parameters<typeof stepTrail>[1][]) =>
  events.reduce(stepTrail, state)
const opened = run(NO_TRAIL, { kind: 'point', to: agent })
const followed = run(opened, { kind: 'follow', from: agent, to: shell })
const twice = run(followed, { kind: 'follow', from: shell, to: skill })

describe('the trail (T1)', () => {
  it('opening one from outside starts with no trail and points at it', () => {
    expect(opened).toMatchObject({ trail: [], at: agent, point: { ...agent, returning: false } })
  })

  it('following a reference to the open one changes nothing', () => {
    expect(stepTrail(opened, { kind: 'follow', from: agent, to: agent })).toBe(opened)
  })

  it('following from a page with no trail starts one with that page', () => {
    expect(followed).toMatchObject({
      trail: [agent],
      at: shell,
      point: { ...shell, returning: false },
    })
  })

  it('following on pushes the page it leaves', () => {
    expect(twice).toMatchObject({ trail: [agent, shell], at: skill })
  })

  it('following to one on the trail cuts the trail before it, so it never repeats or loops', () => {
    expect(run(twice, { kind: 'follow', from: skill, to: agent })).toMatchObject({
      trail: [],
      at: agent,
    })
    expect(run(twice, { kind: 'follow', from: skill, to: shell })).toMatchObject({
      trail: [agent],
      at: shell,
    })
  })

  it('following from a page that is not the end of the trail starts a new one', () => {
    expect(run(twice, { kind: 'follow', from: endpoint, to: agent })).toMatchObject({
      trail: [endpoint],
      at: agent,
    })
  })

  it('back from the end of a trail returns to the one before, pointed anew', () => {
    const back = run(twice, { kind: 'back', from: skill })
    expect(back).toMatchObject({ trail: [agent], at: shell, point: { ...shell, returning: true } })
    expect(back.point!.seq).toBeGreaterThan(twice.point!.seq)
  })

  it('back with no trail, or from another page, clears it: the page goes back to its list', () => {
    expect(run(opened, { kind: 'back', from: agent })).toMatchObject({
      trail: [],
      at: null,
      point: null,
    })
    expect(run(twice, { kind: 'back', from: endpoint })).toMatchObject({ trail: [], at: null })
  })

  it('returning to one that is gone goes on back, and to the list when the trail runs out', () => {
    const back = run(twice, { kind: 'back', from: skill })
    expect(run(back, { kind: 'missing', ref: shell })).toMatchObject({
      trail: [],
      at: agent,
      point: { ...agent, returning: true },
    })
    expect(
      run(back, { kind: 'missing', ref: shell }, { kind: 'missing', ref: agent }),
    ).toMatchObject({ trail: [], at: null, point: null })
  })

  it('following to one the tenant does not have clears the trail; the list says it is not there', () => {
    expect(run(followed, { kind: 'missing', ref: shell })).toMatchObject({ trail: [], at: null })
  })

  it('a missing report for another one than pointed at changes nothing', () => {
    expect(stepTrail(followed, { kind: 'missing', ref: skill })).toBe(followed)
  })

  it('a category chosen, the shell pointing elsewhere, or the tenant changing clears the trail', () => {
    expect(run(twice, { kind: 'point', to: null })).toMatchObject({
      trail: [],
      at: null,
      point: null,
    })
    expect(run(twice, { kind: 'point', to: endpoint })).toMatchObject({ trail: [], at: endpoint })
  })

  it('names the one before only for the page the trail ends at', () => {
    expect(before(twice, skill)).toEqual(shell)
    expect(before(twice, shell)).toBeUndefined()
    expect(before(opened, agent)).toBeUndefined()
  })
})
