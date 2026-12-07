import { describe, expect, it } from 'vitest'
import {
  LOOP_DEFINITION_CATALOG,
  loopGraphData,
  parseLoopGraph,
  unattendedLoopGraph,
  type Failure,
  type LoopData,
  type LoopRecordEntry,
} from '@omne-harness/agent-contract'
import { straightLoop } from '@omne-harness/agent-contract/testing'
import { fail, succeed } from '@omne-harness/operation-result'
import { nextLoop, pinnedLoop } from '../src/engine/loop-shown.ts'
import { OFFICIAL_GRAPH } from '../src/official-loop/graph.ts'
import { OFFICIAL_LOOP } from '../src/official-loop/index.ts'
import { access, execution, instance, type Principal } from './journal-support.ts'

const loose = (value: unknown) => value as never
const DIGEST = `sha256:${'d'.repeat(64)}`
const GONE: Failure = { kind: 'unavailable', owner: 'loop-journal', diagnostic: 'away' }

function parsed(raw: LoopData) {
  const read = parseLoopGraph(raw, LOOP_DEFINITION_CATALOG)
  if (!('ok' in read)) throw new Error('the graph does not pass its check')
  return read.ok
}
const WRITTEN = loopGraphData(parsed(OFFICIAL_GRAPH))
const UNATTENDED = loopGraphData(unattendedLoopGraph(parsed(OFFICIAL_GRAPH)))
const HANDED = straightLoop([])
const HANDED_SHOWN = loopGraphData(parsed(HANDED))

const adopted = (pin: object, attendance = 'attended'): LoopRecordEntry[] =>
  loose([{ kind: 'adopted', adoption: { ...pin, attendance, closing: 'custody' } }])
const OFFICIAL_PIN = { name: OFFICIAL_LOOP.name, version: OFFICIAL_LOOP.version }

// The ports a shown loop is read through, with what each answers and what each was asked.
function ports(entries: readonly LoopRecordEntry[] | Failure = adopted(OFFICIAL_PIN)) {
  const asked: unknown[] = []
  const held = { ...OFFICIAL_LOOP, name: 'mine', version: '7' }
  const state = {
    graph: succeed(HANDED) as ReturnType<typeof succeed<LoopData>> | { failure: Failure },
    definition: { references: [] } as Record<string, unknown> | Failure,
  }
  const loops = loose({
    journal: {
      loadLoop: async (input: { execution: string }) => {
        asked.push({ loadLoop: input.execution })
        const lastAttachment = { instance: instance() }
        return 'kind' in entries
          ? fail(entries)
          : succeed({ entries, revision: '4', lastAttachment })
      },
    },
    graphs: {
      read: async ({ digest }: { digest: string }) => {
        asked.push({ graph: digest })
        return state.graph
      },
    },
    definitions: {
      resolve: async ({ name, version }: { name: string; version?: string }) => {
        asked.push({ resolve: name, version })
        return succeed({ ...held, definition: { ...held.definition, name } })
      },
    },
  })
  const adoptions = loose({
    resolve: async ({ adoption }: { adoption: unknown }) => {
      asked.push({ adoption })
      const { definition } = state
      return 'kind' in definition ? fail(definition as Failure) : succeed({ definition })
    },
  })
  return { asked, state, loops, adoptions }
}
const at = access as { principal: Principal; tenant: never }

describe('the loop an execution pinned, as the graph it runs (C401)', () => {
  it('reads the pin, who attends and the instance last attached off the head of the record, and gives the graph of that version as data', async () => {
    const p = ports()
    expect(await pinnedLoop(p.loops, at, execution())).toEqual({
      ok: { pin: OFFICIAL_PIN, attendance: 'attended', graph: WRITTEN, instance: instance() },
    })
    expect(p.asked).toEqual([{ loadLoop: execution() }])
  })

  it('gives the graph derived for nobody attending where nobody attends: the one the standing names nodes of', async () => {
    const p = ports(adopted(OFFICIAL_PIN, 'unattended'))
    const pinned = await pinnedLoop(p.loops, at, execution())
    expect(pinned).toMatchObject({ ok: { attendance: 'unattended', graph: UNATTENDED } })
    expect(UNATTENDED).not.toEqual(WRITTEN)
  })

  it('reads a graph handed in by its digest, and a named loop at the version pinned', async () => {
    const handed = ports(adopted({ digest: DIGEST }))
    expect(await pinnedLoop(handed.loops, at, execution())).toEqual({
      ok: {
        pin: { digest: DIGEST },
        attendance: 'attended',
        graph: HANDED_SHOWN,
        instance: instance(),
      },
    })
    expect(handed.asked).toEqual([{ loadLoop: execution() }, { graph: DIGEST }])
    const named = ports(adopted({ name: 'mine', version: '7' }))
    expect(await pinnedLoop(named.loops, at, execution())).toMatchObject({
      ok: { pin: { name: 'mine', version: '7' } },
    })
    expect(named.asked).toEqual([{ loadLoop: execution() }, { resolve: 'mine', version: '7' }])
  })

  it('passes on that the record or the graph cannot be read, and says a record that adopts nothing is invalid', async () => {
    expect(await pinnedLoop(ports(GONE).loops, at, execution())).toEqual({ failure: GONE })
    const unread = ports(adopted({ digest: DIGEST }))
    unread.state.graph = fail(GONE)
    expect(await pinnedLoop(unread.loops, at, execution())).toEqual({ failure: GONE })
    expect(await pinnedLoop(ports([]).loops, at, execution())).toMatchObject({
      failure: { kind: 'invalid', field: 'execution' },
    })
  })
})

describe('the loop the next execution would adopt, worked out now (C401, C409)', () => {
  const definition = loose({ owner: 'o', name: 'coding', revision: '1', digest: 'd' })

  it('is the loop the session chose by name, at the version held now', async () => {
    const p = ports()
    expect(await nextLoop(p, at, { definition, loop: 'mine' })).toEqual({
      ok: { pin: { name: 'mine', version: '7' }, graph: WRITTEN },
    })
    expect(p.asked).toEqual([{ adoption: definition }, { resolve: 'mine', version: undefined }])
  })

  it('is the graph the session was handed, by its digest', async () => {
    const p = ports()
    expect(await nextLoop(p, at, { definition, loop: { digest: DIGEST } })).toEqual({
      ok: { pin: { digest: DIGEST }, graph: HANDED_SHOWN },
    })
  })

  it('is the default of the Agent definition when the session chose none, and the official loop when that names none', async () => {
    const p = ports()
    p.state.definition = { references: [], defaultLoop: 'mine' }
    expect(await nextLoop(p, at, { definition, loop: null })).toMatchObject({
      ok: { pin: { name: 'mine', version: '7' } },
    })
    p.state.definition = { references: [] }
    expect(await nextLoop(p, at, { definition, loop: null })).toEqual({
      ok: { pin: OFFICIAL_PIN, graph: WRITTEN },
    })
  })

  it('passes on that the Agent definition cannot be resolved now', async () => {
    const p = ports()
    p.state.definition = GONE
    expect(await nextLoop(p, at, { definition, loop: null })).toEqual({ failure: GONE })
  })
})
