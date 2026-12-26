import { describe, expect, it } from 'vitest'
import {
  GOES_ON_SOURCE,
  originalModelRows,
  requiredWorkEntries,
  residentsNow,
  type HistoryEntry,
  type ResidentTool,
  type WorkSnapshot,
} from '../src/index.ts'
import { adoptionEntries } from '../src/decision-support.ts'
import { decodeEntry, type SessionEntry } from '../src/entries.ts'
import { compactionContextForView, materializeModelView } from '../src/model-view.ts'
import { wasDelivered } from '../src/model-provenance.ts'
import { applyWorkspaceVisit } from '../src/workspace-visit.ts'
import { reminderEntries } from '../src/background-outcome.ts'
import { creation, evidence, ordinaryInput } from '../src/testing.ts'
import { OPERATIONS, type Node } from './changeover-operations.ts'
import { origin } from './changeover-search.ts'
import { REAL, committed, type Session } from './changeover-session.ts'

const EMPTY = { epoch: 'epoch:0', rows: [] } as const

/** The Run that took the words of a person, then these operations. */
function after(...names: string[]): Session {
  let node: Node = origin({ core: REAL })
  for (const name of names) {
    const operation = OPERATIONS.find(item => item.name === name)!
    node = { ...node, session: committed(operation.act(node, name)!) }
  }
  return node.session
}
const opened = ({ rows }: Session): HistoryEntry => rows.find(row => row.kind === 'session.opened')!
const textOf = (row: Readonly<{ message: unknown }> | undefined) => JSON.stringify(row?.message)

describe('the session that follows, as the model has it', () => {
  it('begins with the handoff alone; what goes on is shown when a Run takes it', () => {
    const session = after('handoff', 'completed')
    const view = materializeModelView(EMPTY, session.rows)
    expect(view.epoch).toBe(`epoch:${opened(session).id}`)
    expect(view.rows).toHaveLength(1)
    expect(textOf(view.rows[0])).toContain('baton')
    expect(wasDelivered(view.rows[0]!)).toBe(true)
  })

  it('keeps the view of the session before beside it', () => {
    const session = after('handoff', 'completed')
    const before = materializeModelView(EMPTY, after('handoff').rows)
    const { past } = materializeModelView(EMPTY, session.rows)
    expect(past?.get(before.epoch)).toEqual(before.rows)
  })

  it('is what the originals are rebuilt from: nothing of the session before comes back', () => {
    const { rows } = after('handoff', 'completed')
    const originals = originalModelRows([], rows, new Set())
    expect(originals.map(textOf)).toEqual([expect.stringContaining('baton')])
  })

  it('is covered from its own first entry, and protects no entry of the one before', () => {
    const session = after('handoff', 'completed')
    const { rows } = materializeModelView(EMPTY, session.rows)
    const context = compactionContextForView(session.rows, session.snapshot, rows, null, null)
    expect(context?.origin).toBe(opened(session).id)
    expect(context?.open).toEqual([])
    const stopped = after('stop', 'person', 'start', 'handoff', 'completed')
    expect(
      requiredWorkEntries(stopped.snapshot).every(ref => Number(ref) >= Number(opened(stopped).id)),
    ).toBe(true)
  })
})

describe('what a handoff leaves as it is', () => {
  const THREAD = [
    'permissions',
    'authorizations',
    'creation',
    'changes',
    'contextScopes',
    'executions',
    'initialization',
    'touchedFiles',
  ] as const satisfies readonly (keyof WorkSnapshot)[]

  it.each(['completed', 'failed', 'stop'])('everything of the thread, ended as %s', end => {
    const before = after('call-other', 'handoff').snapshot
    const { snapshot } = after('call-other', 'handoff', end)
    for (const field of THREAD)
      if (field !== 'executions') expect(snapshot[field], field).toEqual(before[field])
    expect(snapshot.executions).toHaveLength(before.executions!.length)
    expect(snapshot.pending).toEqual(expect.arrayContaining([...before.pending]))
    expect(snapshot.session).toBe(before.session)
  })
})

describe('a stop that names the Run that handed off', () => {
  it('drops what goes on with the work while no Run has begun it', () => {
    const { goingOn, pending } = after('handoff', 'completed').snapshot
    const stopped = after('handoff', 'completed', 'stop-first')
    expect(stopped.rows.at(-1)?.kind).toBe('intake.dropped')
    expect(stopped.snapshot.goingOn).toBeUndefined()
    expect(stopped.snapshot.pending).toEqual(pending.filter(input => input !== goingOn!.input))
  })

  it('reaches the Run that goes on with its work', () => {
    const begun = after('handoff', 'completed', 'start').snapshot.run
    const { run } = after('handoff', 'completed', 'start', 'stop-first').snapshot
    expect(begun.kind).toBe('active')
    expect(run).toMatchObject({
      kind: 'terminal',
      terminal: { run: begun.kind === 'active' && begun.run, outcome: 'cancelled' },
    })
  })
})

describe('a reminder of the system while a session closes', () => {
  const routed = ({ snapshot }: Session) => {
    const value = ordinaryInput('told')
    const input = { ...value, message: { ...value.message, role: 'system_reminder' } } as never
    const origin = { owner: 'session', via: 'direct', source: evidence('told') } as const
    const decoded = decodeEntry(reminderEntries(snapshot, input, GOES_ON_SOURCE, origin)[1]!)
    return 'ok' in decoded ? decoded.ok : null
  }

  it('waits for the next Run; while a Run takes inputs it is of that one', () => {
    expect(routed(after('handoff'))).toMatchObject({ destination: 'next-run', run: null })
    expect(routed(after())).toMatchObject({ destination: 'current-run' })
  })
})

describe('the residents of the session that follows', () => {
  const resident = (capability: string): ResidentTool => ({
    capability,
    version: '1',
    shape: { kind: 'string', value: capability } as never,
    admitted: evidence(capability),
  })
  const key = (capability: string) => ({ capability, key: `key-${capability}` as never })
  const held = {
    residents: [resident('Shell')],
    residentKeys: [key('Shell')],
    segments: [{ key: 'skills', text: 'one', sources: [] }],
  }
  const { candidate } = creation().definition
  const { snapshot } = after('handoff', 'completed')
  const following: WorkSnapshot = { ...snapshot, inherited: held }
  const kinds = (given: Parameters<typeof adoptionEntries>[1]): readonly SessionEntry['kind'][] => {
    const { adopted } = snapshot.definition
    const decided = adoptionEntries(following, given, candidate, adopted, evidence('start'))
    if (decided.kind !== 'entries') throw new Error(JSON.stringify(decided))
    return decided.entries.map(entry => {
      const decoded = decodeEntry(entry)
      if (!('ok' in decoded)) throw new Error('not readable')
      return decoded.ok.kind
    })
  }

  it('are those of the session before until it adopts its own', () => {
    expect(residentsNow(following)).toEqual(held)
    expect(following.residents).toEqual([])
    const { inherited: _gone, ...own } = following
    expect(residentsNow({ ...own, residents: [resident('Read')] })).toMatchObject({
      residents: [resident('Read')],
      residentKeys: [],
      segments: [],
    })
  })

  it('are written whole when nothing newer is given, and when a changed one is', () => {
    const whole = [
      'session.tool-resident-admitted',
      'session.prompt-segment-admitted',
      'session.adoption',
    ]
    expect(kinds(undefined)).toEqual(whole)
    const changed = { ...resident('Shell'), shape: { kind: 'string', value: 'other' } as never }
    const segments = [{ key: 'skills', text: 'not a longer one', sources: [] }]
    expect(kinds({ keys: [key('Shell')], residents: [changed], segments })).toEqual(whole)
  })

  it('come with no notice that they are new: the request declares them from the start', () => {
    const notice = { id: 'msg_n', role: 'system_reminder', blocks: [] } as never
    const { residents, residentKeys: keys } = held
    expect(kinds({ keys, residents, notice })).not.toContain('message.system_reminder')
  })
})

describe('a call of an earlier session that reports late', () => {
  const at = { generation: '0', workspace: 'w', instance: 'i', directories: ['src'], batch: 'b' }
  const visits = (registered: string) => {
    const { snapshot } = after('handoff', 'completed')
    const state = {
      ...snapshot,
      creation: { ...snapshot.creation, drb: { drb: 'd', basis: 'b' } },
      workEntryIndex: {
        calls: [{ consumption: 'c', registered, association: null, waits: [] }],
        controls: [],
      },
    }
    applyWorkspaceVisit(state as never, 'c' as never, at)
    return (state as unknown as WorkSnapshot).workspaceVisits
  }

  it('does not make its directory one the current session worked in', () => {
    expect(visits('1')).toBeUndefined()
    expect(visits('999')).toHaveLength(1)
  })
})
