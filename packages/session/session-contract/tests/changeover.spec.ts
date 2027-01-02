import { describe, expect, it } from 'vitest'
import {
  isGoesOnInput,
  inSegment,
  loopSelection,
  originalModelRows,
  requiredWorkEntries,
  type HistoryEntry,
  type ResidentTool,
  type WorkSnapshot,
} from '../src/index.ts'
import { adoptionEntries } from '../src/decision-support.ts'
import { decodeEntry, type SessionEntry } from '../src/entries.ts'
import { compactionContextForView, materializeModelView } from '../src/model-view.ts'
import { wasDelivered } from '../src/model-provenance.ts'
import { applyWorkspaceVisit } from '../src/workspace-visit.ts'
import { beginAdoption, nextSession } from '../src/segment.ts'
import { reminderEntries } from '../src/background-outcome.ts'
import { creation, evidence, ordinaryInput, testingDerivedInputs } from '../src/testing.ts'
import { OPERATIONS, OTHER_LOOP, RUN_LOOP, type Node } from './changeover-operations.ts'
import { origin } from './changeover-search.ts'
import {
  REAL,
  base,
  commit,
  committed,
  observe,
  operationOf,
  type Session,
} from './changeover-session.ts'
import { INTAKE_GUARD_OWNER, admitDerived } from '../src/input-sources.ts'

const EMPTY = { epoch: 'epoch:0', rows: [] } as const

/** The Run that took the words of a person, then these operations. */
const after = (...names: string[]): Session => afterFor(undefined, ...names)
function afterFor(attendance: 'unattended' | undefined, ...names: string[]): Session {
  let node: Node = origin({ core: REAL, ...(attendance === undefined ? {} : { attendance }) })
  for (const name of names) {
    const operation = OPERATIONS.find(item => item.name === name)!
    node = { ...node, session: committed(operation.act(node, name)!) }
  }
  return node.session
}
const opened = ({ rows }: Session): HistoryEntry => rows.find(row => row.kind === 'session.opened')!
const runOf = ({ snapshot }: Session) => {
  if (snapshot.run.kind !== 'active') throw new Error('no Run is going on')
  return snapshot.run.run
}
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
    'heardPlaces',
  ] as const satisfies readonly (keyof WorkSnapshot)[]

  it.each(['completed', 'failed', 'stop'])('everything of the thread, ended as %s', end => {
    const before = after('other-loop', 'handoff').snapshot
    const { snapshot } = after('other-loop', 'handoff', end)
    for (const field of THREAD)
      if (field !== 'executions') expect(snapshot[field], field).toEqual(before[field])
    expect(snapshot.executions).toHaveLength(before.executions!.length)
    expect(snapshot.pending).toEqual(expect.arrayContaining([...before.pending]))
    expect(snapshot.session).toBe(before.session)
  })
})

describe('what goes on with the work', () => {
  it('waits by itself after a handoff that ran to its end', () => {
    const { goingOn, pending, awaitingPerson } = after('handoff', 'completed').snapshot
    expect(pending).toContain(goingOn?.input)
    expect(awaitingPerson).toBeUndefined()
  })

  it('is nothing where the Run was stopped: the session follows all the same', () => {
    const { goingOn, segment } = after('handoff', 'stop').snapshot
    expect(segment?.ordinal).toBe(2)
    expect(goingOn).toBeUndefined()
  })

  it('waits for the person where the unit was paused, and is nothing where nobody is there', () => {
    const attended = after('handoff', 'paused').snapshot
    expect(attended.goingOn).toBeDefined()
    expect(attended.awaitingPerson).toBe(true)
    const alone = afterFor('unattended', 'handoff', 'paused').snapshot
    expect(alone.segment?.ordinal).toBe(2)
    expect(alone.goingOn).toBeUndefined()
    expect(alone.awaitingPerson).toBeUndefined()
  })

  it('is the same input again while no Run took it, and a new one after that', () => {
    const first = after('handoff', 'completed').snapshot
    const again = after('handoff', 'completed', 'start', 'handoff', 'completed').snapshot
    expect(again.segment?.ordinal).toBe(3)
    expect(again.goingOn?.input).toBe(first.goingOn!.input)
    expect(again.pending).toEqual(first.pending)
    const took = ['handoff', 'completed', 'start', 'hand', 'take', 'handoff', 'completed']
    const next = after(...took).snapshot.goingOn!
    expect(next.input).not.toBe(first.goingOn!.input)
    expect(next.runs).toHaveLength(2)
  })

  it('goes on in the loop of the Run that handed off, not in one that was chosen meanwhile', () => {
    const { snapshot } = after('other-loop', 'handoff', 'completed')
    expect(loopSelection(snapshot)).toMatchObject({ name: OTHER_LOOP })
    expect(snapshot.goingOn?.loop).toMatchObject({ name: RUN_LOOP })
  })

  it('has a source like every other input: without one the Run does not end, and a stop does', () => {
    const closing = after('handoff')
    const ends = {
      kind: 'ended',
      outcome: 'completed',
      cause: null,
      disposition: evidence('completed'),
      end: null,
    } as const
    expect(observe(closing, () => ends, { derived: null })).toMatchObject({
      kind: 'refused',
      failure: { kind: 'unavailable', owner: INTAKE_GUARD_OWNER },
    })
    expect(observe(closing, () => ends).kind).toBe('committed')
    const stopped = commit(closing, {
      kind: 'cancelRun',
      input: { ...base, operation: operationOf('stop'), run: runOf(closing), urgency: 'graceful' },
    })
    expect(stopped.kind).toBe('committed')
  })

  it('names every Run it went on with, however many handed off', () => {
    const more = Array.from({ length: 11 }, () => ['start', 'handoff', 'completed']).flat()
    const session = after('handoff', 'completed', ...more)
    expect(session.snapshot.goingOn?.runs).toHaveLength(12)
    expect(session.snapshot.segment?.ordinal).toBe(13)
  })

  it('takes no place that an input of somebody could take', () => {
    const decoded = decodeEntry(after('handoff', 'completed').rows.at(-1)!)
    expect('ok' in decoded && decoded.ok).toMatchObject({
      kind: 'intake.routed',
      input: expect.toSatisfy(isGoesOnInput),
      destination: 'next-run',
      run: null,
      source: { entry: 'trusted', countsTowardCapacity: false },
    })
  })

  it('is for the model alone, where the baton is for the person as well', () => {
    const { rows } = after('handoff', 'completed')
    const said = rows.slice(rows.findIndex(row => row.kind === 'session.opened') + 1, -1)
    const toHuman = said.map(row => {
      const decoded = decodeEntry(row)
      if (!('ok' in decoded) || decoded.ok.kind !== 'message.system_reminder') return null
      return decoded.ok.message.blocks.map(block => block.visibility.toHuman)
    })
    expect(toHuman).toEqual([[true], [false]])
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

describe('the session half as the next session begins with it', () => {
  it('holds nothing the Run before it was given, and owns the entries from its first one on', () => {
    const session = after('person', 'hand', 'handoff', 'completed')
    const { handed, taken, waiting, callWaits, residents, residentKeys } = session.snapshot
    expect([handed, taken, waiting, callWaits, residents, residentKeys]).toEqual(
      Array.from({ length: 6 }, () => []),
    )
    const from = opened(session).id
    expect(inSegment(session.snapshot, from)).toBe(true)
    expect(inSegment(session.snapshot, String(BigInt(from) - 1n))).toBe(false)
  })
})

describe('a reminder of the system while a session closes', () => {
  const source = admitDerived(testingDerivedInputs().admission('others-changed')!, {})!
  const routed = ({ snapshot }: Session) => {
    const value = ordinaryInput('told')
    const input = { ...value, message: { ...value.message, role: 'system_reminder' } } as never
    const origin = { owner: 'session', via: 'direct', source: evidence('told') } as const
    const decoded = decodeEntry(reminderEntries(snapshot, input, source, origin)[1]!)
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
  const opening = (): WorkSnapshot => ({ ...after('handoff', 'completed').snapshot, ...held })
  const kinds = (given: Parameters<typeof adoptionEntries>[1]): readonly SessionEntry['kind'][] => {
    const following = opening()
    const { adopted } = following.definition
    const decided = adoptionEntries(following, given, candidate, adopted, evidence('start'))
    if (decided.kind !== 'entries') throw new Error(JSON.stringify(decided))
    return decided.entries.map(entry => {
      const decoded = decodeEntry(entry)
      if (!('ok' in decoded)) throw new Error('not readable')
      return decoded.ok.kind
    })
  }

  it('are those of the session before until it adopts its own, which replaces them whole', () => {
    const closing = { ...after('handoff').snapshot, ...held }
    const segment = { ordinal: 2, from: '9' as HistoryEntry['id'] }
    const draft = { ...closing, ...nextSession(closing, segment) } as WorkSnapshot
    expect(draft).toMatchObject({ ...held, adoptsAnew: true })
    beginAdoption(draft)
    expect(draft).toMatchObject({ residents: [] })
    expect([draft.residentKeys, draft.segments, draft.adoptsAnew]).toEqual([
      undefined,
      undefined,
      undefined,
    ])
    const adopted = { ...draft, residents: held.residents }
    beginAdoption(adopted)
    expect(adopted.residents).toEqual(held.residents)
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
