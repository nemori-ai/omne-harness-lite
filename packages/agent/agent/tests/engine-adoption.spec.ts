import { describe, expect, it } from 'vitest'
import {
  createScriptedMessageHandoff,
  createTestAgentDependencies,
} from '@omne-harness/agent/testing'
import type {
  AgentDefinition,
  Failure,
  LoopData,
  LoopDefinitions,
  LoopFacts,
  LoopJournalOpen,
} from '@omne-harness/agent-contract'
import { graphLoops, straightLoop } from '@omne-harness/agent-contract/testing'
import { fail, succeed } from '@omne-harness/operation-result'
import { createLoopRuntime } from '../src/engine/runtime.ts'
import { OFFICIAL_LOOP } from '../src/official-loop/index.ts'
import { options } from './factory-support.ts'
import {
  acceptedInput,
  access as alice,
  execution,
  failure,
  ok,
  operation,
  type Principal,
} from './journal-support.ts'

// Which loop an opening adopts and whether it fits the definition (Agent SPEC「选与采用」, AG-53): judged before anything opens.
const reports = { stopped() {}, endedFailed() {}, waiting() {} }
const BUSY: Failure = { kind: 'busy' }
const AWAY: Failure = { kind: 'unavailable', owner: 'adoptions', diagnostic: 'the source is away' }
const reads = straightLoop(['take', ['tool', 'read_file', { path: 'README.md' }]], {
  finish: 'read',
})
const broken = { start: 'nowhere', vars: {}, nodes: {} } as unknown as LoopData
const FILES = { capability: { category: 'tool', name: 'read_file' } }
const AGENTS = { capability: { category: 'tool', name: 'Agents' } }
const TOOLS = { capability: { category: 'tool', name: 'Tools' } }
const AGENT_ENDS = ['report', 'failed', 'withdrawn', 'blocked']
const delegating = {
  start: 'ask',
  vars: {},
  nodes: {
    ask: {
      kind: 'agent',
      agent: '"helper"',
      instruction: '"go"',
      exits: Object.fromEntries(AGENT_ENDS.map(end => [end, { to: 'end' }])),
    },
    end: { kind: 'finish', exits: { vetoed: { to: 'end', back: 'budget' } } },
  },
} as unknown as LoopData
const running = {
  start: 'run',
  vars: {},
  nodes: {
    run: {
      kind: 'workflow',
      name: '"triage"',
      input: '"the items"',
      exits: Object.fromEntries(
        ['result', 'failed', 'withdrawn', 'blocked'].map(end => [end, { to: 'end' }]),
      ),
    },
    end: { kind: 'finish', exits: { vetoed: { to: 'end', back: 'budget' } } },
  },
} as unknown as LoopData
const WORKFLOWS = { capability: { category: 'tool', name: 'DynamicWorkflow' } }
const ANY: LoopFacts = {
  found: [],
  definitions: { kind: 'any' },
  modelKinds: { kind: 'any' },
  workflows: { kind: 'any' },
}
const NONE: LoopFacts = {
  found: [],
  definitions: { kind: 'listed', names: [] },
  modelKinds: { kind: 'listed', kinds: [] },
  workflows: { kind: 'listed', names: [] },
}
type Given = Awaited<ReturnType<LoopDefinitions<Principal>['facts']>>
const UNFIT = 'the loop reads does not fit this Agent definition: '
const refusal = (reason: string): Failure => ({ kind: 'invalid', field: 'loop', reason })

type Written = Partial<Pick<AgentDefinition, 'references' | 'defaultLoop' | 'allowedLoops'>>

function adopting(
  written: Written | Failure,
  given: Given = succeed(ANY),
  handed: Readonly<Record<string, LoopData>> = {},
) {
  const assembly = createTestAgentDependencies<Principal>()
  const definition: AgentDefinition = {
    category: 'AgentDefinition',
    name: 'reader',
    type: 'non-master',
    summary: 'Reads a file.',
    references: [],
    attributes: [],
    ...('kind' in written ? {} : written),
  }
  assembly.controls.adoptions.resolve.always(async () =>
    'kind' in written ? fail(written) : succeed({ definition, extensions: [] }),
  )
  const admits = createScriptedMessageHandoff<Principal>().port
  assembly.controls.handoff.prepare.always(input => admits.prepare(input))
  const opened: LoopJournalOpen<Principal>[] = []
  const journal = {
    openLoop: async (request: LoopJournalOpen<Principal>) => {
      opened.push(request)
      return fail(BUSY)
    },
  }
  const held = graphLoops<Principal>(
    { reads, other: reads, broken, delegating, running },
    {},
    handed,
  )
  const facts: unknown[] = []
  const definitions = {
    ...held.definitions,
    facts: async (input: unknown) => {
      facts.push(input)
      return given
    },
  }
  const graphReads: unknown[] = []
  const graphs = {
    read: (input: Parameters<typeof held.graphs.read>[0]) => {
      graphReads.push(input)
      return held.graphs.read(input)
    },
  }
  const loops = { journal, definitions, graphs, runs: {} } as never
  const runtime = ok(createLoopRuntime({ ...assembly.dependencies, loops }, options(), reports))
  const invoke = async (loop: string | Readonly<{ digest: string }> | null) =>
    failure(
      await runtime.invoke({
        ...alice,
        execution: execution('exec-1'),
        operation: operation('invoke-exec-1'),
        initial: [acceptedInput('input-a', 'first')],
        grant: null,
        attendance: 'attended',
        loop,
      }),
    )
  const asked = assembly.controls.adoptions.resolve.calls
  const adopted = () =>
    opened.map(({ adoption }) => ('digest' in adoption ? adoption.digest : adoption.name))
  const pinned = () => opened.map(request => request.adoption)
  return { invoke, asked, adopted, pinned, facts: () => facts, graphReads: () => graphReads }
}

describe('the loop an opening adopts', () => {
  it.each([
    ['the default of the definition, when the opening names none', null, 'reads'],
    ['the loop the opening names, before the default of the definition', 'other', 'other'],
  ])('%s', async (_case, named, adopted) => {
    const opening = adopting({ defaultLoop: 'reads', references: [FILES] })
    expect(await opening.invoke(named)).toEqual(BUSY)
    expect(opening.adopted()).toEqual([adopted])
  })

  it('reads the definition the runtime was made for, as the caller of the opening', async () => {
    const opening = adopting({})
    await opening.invoke(null)
    const { principal, tenant } = alice
    expect(opening.asked).toEqual([{ principal, tenant, adoption: options().binding.definition }])
  })

  it('the official loop, when the opening names none and the definition names no default', async () => {
    const opening = adopting({})
    expect(await opening.invoke(null)).toEqual(BUSY)
    expect(opening.adopted()).toEqual(['default'])
  })
})

describe('a loop that does not fit the definition: it is refused, saying what is missing, and nothing opens', () => {
  it.each([
    [
      'a tool the definition does not reference',
      {},
      'the definition references no tool named read_file',
    ],
    [
      'outside the scope the definition writes: every missing thing is said, the scope first',
      { allowedLoops: ['default'] },
      'the definition does not allow the loop reads; the definition references no tool named read_file',
    ],
  ])('%s', async (_case, written, missing) => {
    const opening = adopting(written)
    expect(await opening.invoke('reads')).toEqual(refusal(UNFIT + missing))
    expect(opening.adopted()).toEqual([])
  })

  it('the default of the definition is judged like a named loop, and the official loop is not adopted instead', async () => {
    const opening = adopting({ defaultLoop: 'reads' })
    expect(await opening.invoke(null)).toMatchObject({ kind: 'invalid', field: 'loop' })
    expect(opening.adopted()).toEqual([])
  })

  it('a tool `Tools` does not find now may be found later: the basis is unavailable, unless something else is missing for good', async () => {
    const opening = adopting({ references: [TOOLS] }, succeed(NONE))
    expect(await opening.invoke('reads')).toEqual({
      kind: 'unavailable',
      owner: 'agent-definition',
      diagnostic: `${UNFIT}the definition references no tool named read_file`,
    })
    const scoped = adopting({ references: [TOOLS], allowedLoops: ['default'] }, succeed(NONE))
    expect(await scoped.invoke('reads')).toMatchObject({ kind: 'invalid', field: 'loop' })
    expect([...opening.adopted(), ...scoped.adopted()]).toEqual([])
  })

  it('an adoption that cannot be read is answered as it is', async () => {
    const opening = adopting(AWAY)
    expect(await opening.invoke('reads')).toEqual(AWAY)
    expect(opening.adopted()).toEqual([])
  })
})

describe('a graph handed in with the session, adopted by its digest (Agent SPEC「选与采用」)', () => {
  const handed = { 'sha256:reads': reads, 'sha256:broken': broken }

  it('pins it by its digest, held to what it asks for and not to the scope the definition writes', async () => {
    const opening = adopting(
      { allowedLoops: ['default'], references: [FILES] },
      succeed(ANY),
      handed,
    )
    expect(await opening.invoke({ digest: 'sha256:reads' })).toEqual(BUSY)
    expect(opening.pinned()).toEqual([
      { digest: 'sha256:reads', attendance: 'attended', closing: 'custody' },
    ])
    expect(opening.graphReads()).toEqual([
      { ...alice, digest: 'sha256:reads', execution: execution('exec-1') },
    ])
  })

  it('that asks for what the definition does not give is refused as a named loop is', async () => {
    const opening = adopting({}, succeed(ANY), handed)
    expect(await opening.invoke({ digest: 'sha256:reads' })).toEqual(
      refusal(
        'the loop graph sha256:reads does not fit this Agent definition: the definition references no tool named read_file',
      ),
    )
    expect(opening.adopted()).toEqual([])
  })

  it('that does not pass the check is refused before anything opens, saying where', async () => {
    const opening = adopting({}, succeed(ANY), handed)
    expect(await opening.invoke({ digest: 'sha256:broken' })).toMatchObject({
      kind: 'invalid',
      field: 'loop',
      reason: expect.stringContaining('the graph sha256:broken does not pass its check'),
    })
    expect(opening.adopted()).toEqual([])
  })

  it('that cannot be read back is answered as it is, and the official loop is not adopted instead', async () => {
    const opening = adopting({}, succeed(ANY), handed)
    expect(await opening.invoke({ digest: 'sha256:gone' })).toEqual({
      kind: 'unavailable',
      owner: 'testing-loops',
      diagnostic: 'no graph is stored as sha256:gone',
    })
    expect(opening.adopted()).toEqual([])
  })

  it('that extends at a point is refused: nothing is declared beside a graph handed in', async () => {
    const opening = adopting({}, succeed(ANY), {
      'sha256:official': OFFICIAL_LOOP.definition.graph,
    })
    expect(await opening.invoke({ digest: 'sha256:official' })).toMatchObject({
      kind: 'invalid',
      field: 'loop',
      reason: expect.stringMatching(
        /^the graph sha256:official does not pass its check: .*the point "\w+" is not declared \(declared: none\)$/u,
      ),
    })
    expect(opening.adopted()).toEqual([])
  })
})

describe('a graph the check does not pass', () => {
  it('asks for nothing here: it opens, and the decider refuses it', async () => {
    const opening = adopting({})
    expect(await opening.invoke('broken')).toEqual(BUSY)
    expect(opening.adopted()).toEqual(['broken'])
  })

  it('is still held to the scope the definition writes', async () => {
    const opening = adopting({ allowedLoops: ['default'] })
    expect(await opening.invoke('broken')).toEqual(
      refusal(
        'the loop broken does not fit this Agent definition: the definition does not allow the loop broken',
      ),
    )
    expect(opening.adopted()).toEqual([])
  })
})

describe('what only the moment can say: the definitions a loop dispatches to, the workflows it runs (AG-53)', () => {
  const { principal, tenant } = alice

  it('asks the moment, as the caller of the opening, for what the graph names and for nothing else', async () => {
    const opening = adopting({ references: [AGENTS] })
    expect(await opening.invoke('delegating')).toEqual(BUSY)
    expect(opening.facts()).toEqual([
      {
        principal,
        tenant,
        asks: { tools: ['Agents'], definitions: ['helper'], modelKinds: [], workflows: [] },
      },
    ])
    const official = adopting({})
    await official.invoke(null)
    expect(official.facts()).toEqual([
      {
        principal,
        tenant,
        asks: { tools: [], definitions: [], modelKinds: [], workflows: [] },
      },
    ])
    const runs = adopting({ references: [WORKFLOWS] })
    expect(await runs.invoke('running')).toEqual(BUSY)
    expect(runs.facts()).toEqual([
      {
        principal,
        tenant,
        asks: {
          tools: ['DynamicWorkflow'],
          definitions: [],
          modelKinds: [],
          workflows: ['triage'],
        },
      },
    ])
  })

  it.each([
    [
      'a definition it cannot dispatch to now',
      'delegating',
      'no Agent definition named helper can be dispatched to now',
    ],
    [
      'a workflow definition it is not given now',
      'running',
      'no workflow definition named triage is given',
    ],
  ])(
    'a loop that asks for %s does not fit, says so, and nothing opens',
    async (_case, named, missing) => {
      const opening = adopting({ references: [AGENTS, WORKFLOWS] }, succeed(NONE))
      expect(await opening.invoke(named)).toEqual(
        refusal(`the loop ${named} does not fit this Agent definition: ${missing}`),
      )
      expect(opening.adopted()).toEqual([])
    },
  )

  it('a model kind it has no model of now is no lack: the call that needs one is answered, as where one model is off', async () => {
    const opening = adopting({}, succeed(NONE))
    expect(await opening.invoke(null)).toEqual(BUSY)
    expect(opening.adopted()).toEqual(['default'])
  })

  it('fits once the moment gives what it names', async () => {
    const given = {
      found: [],
      definitions: { kind: 'listed', names: ['helper'] },
      modelKinds: { kind: 'listed', kinds: ['llm'] },
      workflows: { kind: 'listed', names: [] },
    } as const
    const opening = adopting({ references: [AGENTS] }, succeed(given))
    expect(await opening.invoke('delegating')).toEqual(BUSY)
    expect(opening.adopted()).toEqual(['delegating'])
  })

  it('cannot be judged while the moment cannot be read: its failure is the answer, nothing opens', async () => {
    const opening = adopting({}, fail(AWAY))
    expect(await opening.invoke(null)).toEqual(AWAY)
    expect(opening.adopted()).toEqual([])
  })
})

describe('a live loop does not dispatch to a live loop by a name it writes (C108, AG-66)', () => {
  const NOWHERE: Failure = { kind: 'invalid', field: 'loop', reason: 'no loop is named nowhere' }
  const calling = (loop: string, live: boolean): LoopData =>
    ({
      start: live ? 'open' : 'ask',
      vars: { chosen: 'talking' },
      nodes: {
        ...(live
          ? {
              open: {
                kind: 'live_open',
                model: '"voice"',
                instructions: '"talk"',
                exits: { opened: { to: 'ask' }, failed: { to: 'end' }, blocked: { to: 'end' } },
              },
            }
          : {}),
        ask: {
          kind: 'agent',
          agent: '"helper"',
          instruction: '"go"',
          loop,
          exits: Object.fromEntries(AGENT_ENDS.map(end => [end, { to: 'end' }])),
        },
        end: { kind: 'finish', exits: { vetoed: { to: 'end', back: 'budget' } } },
      },
    }) as unknown as LoopData
  const talking = calling('"reads"', true)
  const held = graphLoops<Principal>({
    toLive: calling('"live"', true),
    toTalking: calling('"talking"', true),
    toReads: talking,
    toAway: calling('"away"', true),
    toUnknown: calling('"nowhere"', true),
    toData: calling('chosen', true),
    plainToLive: calling('"live"', false),
    plainToTalking: calling('"talking"', false),
    talking,
    reads,
  })
  const resolved: string[] = []

  function opening(name: string) {
    const assembly = createTestAgentDependencies<Principal>()
    const definition: AgentDefinition = {
      category: 'AgentDefinition',
      name: 'caller',
      type: 'non-master',
      summary: 'Talks.',
      references: [AGENTS],
      attributes: [],
    }
    assembly.controls.adoptions.resolve.always(async () => succeed({ definition, extensions: [] }))
    const admits = createScriptedMessageHandoff<Principal>().port
    assembly.controls.handoff.prepare.always(input => admits.prepare(input))
    const opened: string[] = []
    const journal = {
      openLoop: async (request: LoopJournalOpen<Principal>) => {
        opened.push('name' in request.adoption ? request.adoption.name : request.adoption.digest)
        return fail(BUSY)
      },
    }
    const definitions: LoopDefinitions<Principal> = {
      facts: held.definitions.facts,
      resolve: input => {
        resolved.push(input.name)
        if (input.name === 'away') return Promise.resolve(fail(AWAY))
        if (input.name === 'nowhere') return Promise.resolve(fail(NOWHERE))
        return held.definitions.resolve(input)
      },
    }
    const loops = { journal, definitions, graphs: held.graphs, runs: {} } as never
    const runtime = ok(createLoopRuntime({ ...assembly.dependencies, loops }, options(), reports))
    return runtime
      .invoke({
        ...alice,
        execution: execution('exec-1'),
        operation: operation('invoke-exec-1'),
        initial: [acceptedInput('input-a', 'first')],
        grant: null,
        attendance: 'attended',
        loop: name,
      })
      .then(answer => ({ answer: failure(answer), opened }))
  }
  const refused = (loop: string, named: string) => ({
    answer: refusal(
      `the loop ${loop} does not fit this Agent definition: the node ask dispatches to the live loop ${named}, and a session a live loop dispatches cannot run a live loop`,
    ),
    opened: [],
  })

  it('refuses before anything opens a live loop whose agent node writes the official live loop', async () => {
    expect(await opening('toLive')).toEqual(refused('toLive', 'live'))
  })

  it('refuses one whose agent node writes a loop the definitions hold as live, asking them as the caller', async () => {
    resolved.length = 0
    expect(await opening('toTalking')).toEqual(refused('toTalking', 'talking'))
    expect(resolved).toEqual(['toTalking', 'talking'])
  })

  it('answers that the basis is unavailable when the named loop cannot be read, and opens nothing', async () => {
    expect(await opening('toAway')).toEqual({ answer: AWAY, opened: [] })
  })

  it.each([
    ['a loop that is not live', 'toReads'],
    ['a name no loop has: the call answers it by the rules there are', 'toUnknown'],
    ['a name from the data: judged when the call is issued', 'toData'],
    ['a loop that is not live itself, writing the live loop', 'plainToLive'],
    ['a loop that is not live itself, writing a live loop', 'plainToTalking'],
  ])('opens %s', async (_case, name) => {
    expect(await opening(name)).toEqual({ answer: BUSY, opened: [name] })
  })
})
