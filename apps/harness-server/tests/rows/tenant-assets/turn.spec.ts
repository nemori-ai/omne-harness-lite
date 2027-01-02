import { describe, expect, it } from 'vitest'
import { madeFrom, turnKeyOf, turnScopeOf } from '../../../src/rows/tenant-assets/turn.ts'

type Snapshot = Parameters<typeof turnKeyOf>[0]
type Relation = Parameters<typeof madeFrom>[0]

const at = (workspace: string | null, run: object, changes: object[] = []): Snapshot =>
  ({ creation: { workspace }, changes, run }) as unknown as Snapshot
const active = { kind: 'active', run: 'run_now' }
const ended = { kind: 'terminal', terminal: { run: 'run_last' } }

describe('the key of the turn a session reads its workspace by', () => {
  it('is the run it is in, once it has stood at a workspace', () => {
    expect(turnKeyOf(at('wsp_a', active))).toBe('run_now')
    expect(turnKeyOf(at(null, active, [{ kind: 'workspace', value: 'wsp_a' }]))).toBe('run_now')
  })

  it('is none for a session that never stood at a workspace, or that runs nothing', () => {
    expect(turnKeyOf(at(null, active))).toBeNull()
    expect(turnKeyOf(at(null, active, [{ kind: 'workspace', value: null }]))).toBeNull()
    expect(turnKeyOf(at('wsp_a', { kind: 'none' }))).toBeNull()
    expect(turnKeyOf(at('wsp_a', ended))).toBeNull()
  })

  it('is the run it is in, once it has selected a DRB', () => {
    const drb = { drb: 'drb_0123456789', basis: 'b' }
    const created = { creation: { workspace: null, drb }, changes: [], run: active }
    expect(turnKeyOf(created as unknown as Snapshot)).toBe('run_now')
    const changed = [{ kind: 'workspace', value: null, drb }]
    expect(turnKeyOf(at(null, active, changed))).toBe('run_now')
    expect(turnKeyOf(at(null, ended, changed), true)).toBe('run_last')
  })

  it('is the last run it had when what is asked is done on behalf of that turn', () => {
    expect(turnKeyOf(at('wsp_a', ended), true)).toBe('run_last')
    expect(turnKeyOf(at('wsp_a', active), true)).toBe('run_now')
    expect(turnKeyOf(at('wsp_a', { kind: 'none' }), true)).toBeNull()
    expect(turnKeyOf(at(null, ended), true)).toBeNull()
  })
})

describe('what the calls of a session read its layer by', () => {
  const alone = { kind: 'workspace', value: 'wsp_b', workspaceAttachment: { instance: 'wsi_b' } }
  const drb = { kind: 'workspace', value: null, drb: { drb: 'drb_0123456789', basis: 'b' } }
  const away = { kind: 'workspace', value: null }
  const scopeAt = (changes: object[], run: object = active) => {
    const snapshot = { ...at(null, run, changes), revisions: { workspace: String(changes.length) } }
    return turnScopeOf(snapshot as unknown as Parameters<typeof turnScopeOf>[0], true)
  }

  it('is the run, and what is selected in it now, whatever was when it began', () => {
    const one = { kind: 'workspace', workspace: 'wsp_b', instance: 'wsi_b' }
    expect(scopeAt([alone])).toEqual({ key: 'run_now', selected: one })
    expect(scopeAt([drb, alone])).toEqual({ key: 'run_now', selected: one })
    expect(scopeAt([alone, away])).toEqual({ key: 'run_now', selected: { kind: 'none' } })
    expect(scopeAt([alone], ended)).toEqual({ key: 'run_last', selected: one })
    expect(scopeAt([])).toBeNull()
  })

  it('tells one state of the same DRB from the next by how often the selection changed', () => {
    const selected = { kind: 'drb', drb: 'drb_0123456789' }
    expect(scopeAt([drb])?.selected).toEqual({ ...selected, revision: '1' })
    expect(scopeAt([drb, drb])?.selected).toEqual({ ...selected, revision: '2' })
  })
})

describe('the session a session was made from', () => {
  it('is its parent or the one that handed over to it; a session a person made has none', () => {
    expect(madeFrom({ kind: 'child', parent: 'ses_p' } as unknown as Relation)).toBe('ses_p')
    expect(madeFrom({ kind: 'handoff', origin: 'ses_o' } as unknown as Relation)).toBe('ses_o')
    expect(madeFrom({ kind: 'main' } as unknown as Relation)).toBeNull()
    expect(madeFrom(undefined)).toBeNull()
  })
})
