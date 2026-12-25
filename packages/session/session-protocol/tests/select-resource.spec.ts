import { describe, expect, it } from 'vitest'
import { sessionProtocol } from '@omne-harness/session-protocol'
import { expectRoundTrip, readSample, session, tenant } from './fixtures/samples.ts'

const select = sessionProtocol.operations['select-resource']
const always = ['succeeded', 'protocol-rejected', 'basis-unavailable', 'denied', 'unknown']
const workspace = {
  kind: 'workspace',
  workspace: 'wsp_00000000000000000000000001',
  instance: 'wsi_00000000000000000000000001',
}
const drb = { kind: 'drb', drb: 'drb_00000000000000000000000001' }

describe('select-resource', () => {
  it('is a login commit of the small limit that counts as access', () => {
    expect({
      identity: select.identity,
      effect: select.effect,
      limit: select.limit,
      counts: select.countsAsAccess,
    }).toEqual({ identity: 'login', effect: 'commit', limit: 'small', counts: true })
    expect(
      Object.keys(select.outcomes)
        .filter(name => !always.includes(name))
        .sort(),
    ).toEqual(['archived', 'conflict', 'frozen', 'invalid', 'not-found'])
  })

  it('names an instance of a workspace, a DRB, or none, under a control identity', () => {
    const base = { tenant, session, controlId: 'control' }
    for (const resource of [workspace, drb, null])
      expectRoundTrip(select.body, { ...base, resource })
  })

  it('may say what was selected when the change was asked for', () => {
    const base = { tenant, session, controlId: 'control', resource: workspace }
    for (const seen of [
      { resource: drb, emptied: false },
      { resource: null, emptied: true },
    ])
      expectRoundTrip(select.body, { ...base, seen })
    for (const seen of [null, { resource: drb }, { emptied: true }])
      expect(readSample(select.body, { ...base, seen }).ok, JSON.stringify(seen)).toBe(false)
  })

  it('may let go of marks where nothing is attached, and keep it so', () => {
    const base = { tenant, session, controlId: 'control', resource: null }
    expectRoundTrip(select.body, { ...base, emptied: true, frees: ['drb_a/m1#1'] })
  })

  it('refuses a resource that is both, half of one, or more than one', () => {
    const base = { tenant, session, controlId: 'control' }
    for (const sample of [
      base,
      { ...base, controlId: '', resource: workspace },
      { ...base, resource: { ...workspace, drb: drb.drb } },
      { ...base, resource: { ...drb, workspace: workspace.workspace } },
      { ...base, resource: { ...workspace, kind: 'drb' } },
      { ...base, resource: { kind: 'workspace', workspace: workspace.workspace } },
      { ...base, resource: { kind: 'drb' } },
      { ...base, resource: { drb: drb.drb } },
      { ...base, resource: { workspace: workspace.workspace, instance: workspace.instance } },
      { ...base, resource: { ...drb, drb: '' } },
      { ...base, resource: { ...workspace, instance: '' } },
      { ...base, resource: { ...workspace, directory: '/a' } },
      { ...base, resource: workspace, workspace },
    ])
      expect(readSample(select.body, sample).ok, JSON.stringify(sample)).toBe(false)
  })

  it('answers the directory the session works in from its next step, or none', () => {
    expectRoundTrip(select.outcomes.succeeded, { controlId: 'control', directory: '/srv/blog' })
    expectRoundTrip(select.outcomes.succeeded, { controlId: 'control', directory: null })
    expect(readSample(select.outcomes.succeeded, { controlId: 'control' }).ok).toBe(false)
    expect(readSample(select.outcomes.succeeded, { controlId: 'control', directory: '' }).ok).toBe(
      false,
    )
  })

  it('refuses a resource its owner did not verify with one of the three reasons', () => {
    for (const reason of ['not-permitted', 'instance-unavailable', 'not-in-use'])
      expectRoundTrip(select.outcomes.invalid, { reason })
    expect(readSample(select.outcomes.invalid, { reason: 'other' }).ok).toBe(false)
  })
})

describe('create-session with a resource', () => {
  const create = sessionProtocol.operations['create-session']
  const base = { createCallId: 'create', purpose: '' }

  it('takes the instance or the DRB the session starts in, or none', () => {
    expectRoundTrip(create.body, base)
    expectRoundTrip(create.body, { ...base, resource: workspace })
    expectRoundTrip(create.body, { ...base, definition: 'coding', resource: drb })
    for (const sample of [
      { ...base, resource: null },
      { ...base, resource: { ...workspace, drb: drb.drb } },
      { ...base, resource: { kind: 'workspace', workspace: workspace.workspace } },
      { ...base, resource: { ...drb, drb: '' } },
      { ...base, resource: 'drb_00000000000000000000000001' },
      { ...base, workspace },
    ])
      expect(readSample(create.body, sample).ok, JSON.stringify(sample)).toBe(false)
  })

  it('says why a session cannot start in the resource named', () => {
    expectRoundTrip(create.outcomes.invalid, { resource: { reason: 'instance-unavailable' } })
    expect(readSample(create.outcomes.invalid, { resource: { reason: 'other' } }).ok).toBe(false)
  })
})
