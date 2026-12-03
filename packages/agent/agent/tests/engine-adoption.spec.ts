import { describe, expect, it } from 'vitest'
import {
  createScriptedMessageHandoff,
  createTestAgentDependencies,
} from '@omne-harness/agent/testing'
import type {
  AgentDefinition,
  Failure,
  LoopData,
  LoopJournalOpen,
} from '@omne-harness/agent-contract'
import { graphLoops, straightLoop } from '@omne-harness/agent-contract/testing'
import { fail, succeed } from '@omne-harness/operation-result'
import { createLoopRuntime } from '../src/engine/runtime.ts'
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
const UNFIT = 'the loop reads does not fit this Agent definition: '

type Written = Partial<Pick<AgentDefinition, 'references' | 'defaultLoop' | 'allowedLoops'>>

function adopting(written: Written | Failure) {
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
  const { definitions } = graphLoops<Principal>({ reads, other: reads, broken })
  const loops = { journal, definitions, runs: {} } as never
  const runtime = ok(createLoopRuntime({ ...assembly.dependencies, loops }, options(), reports))
  const invoke = async (loop: string | null) =>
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
  return { invoke, asked, adopted: () => opened.map(request => request.adoption.name) }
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

describe('a loop that does not fit the definition: the basis is unavailable, it says what is missing, nothing opens', () => {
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
    expect(await opening.invoke('reads')).toEqual({
      kind: 'unavailable',
      owner: 'agent-definition',
      diagnostic: UNFIT + missing,
    })
    expect(opening.adopted()).toEqual([])
  })

  it('the default of the definition is judged like a named loop, and the official loop is not adopted instead', async () => {
    const opening = adopting({ defaultLoop: 'reads' })
    expect(await opening.invoke(null)).toMatchObject({ owner: 'agent-definition' })
    expect(opening.adopted()).toEqual([])
  })

  it('an adoption that cannot be read is answered as it is', async () => {
    const opening = adopting(AWAY)
    expect(await opening.invoke('reads')).toEqual(AWAY)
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
    expect(await opening.invoke('broken')).toEqual({
      kind: 'unavailable',
      owner: 'agent-definition',
      diagnostic:
        'the loop broken does not fit this Agent definition: the definition does not allow the loop broken',
    })
    expect(opening.adopted()).toEqual([])
  })
})
