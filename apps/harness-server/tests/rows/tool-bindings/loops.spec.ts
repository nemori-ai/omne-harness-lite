import { describe, expect, it } from 'vitest'
import { LIVE_LOOP, OFFICIAL_LOOP } from '@omne-harness/agent'
import {
  definitionLoopStanding,
  type LoopFacts,
  type LoopStanding,
} from '@omne-harness/agent-contract'
import { straightLoop } from '@omne-harness/agent-contract/testing'
import { tenantCodec } from '@omne-harness/legal-identity'
import { deriveSessionOperation, type SessionManagement } from '@omne-harness/session-contract'
import { fakeAccess } from '@omne-harness/workspace/testing'
import { createBoundLoops, type LoopsPorts } from '../../../src/rows/tool-bindings/loops.ts'
import { definition, layersOf, type Fault, type Held } from '../agent-loops/loop-layers.ts'

const ALICE = fakeAccess(1)
const SESSION = 'ses_1'
const ADOPTED = { owner: 'fixture', name: 'coding@1', revision: '1', digest: 'sha256:coding' }
const OPEN = definitionLoopStanding({ references: [] })
const ANY: LoopFacts = {
  definitions: { kind: 'any' },
  modelKinds: { kind: 'any' },
  workflows: { kind: 'any' },
}
const POINT = { name: 'before_tool', side: 'before', shape: { type: 'object' }, allows: ['veto'] }

type Change = Parameters<SessionManagement<unknown>['change']>[0]
type Options = Readonly<{
  held?: readonly Held[]
  fault?: Fault
  noLayers?: boolean
  who?: Awaited<ReturnType<LoopsPorts['session']>>
  work?: Awaited<ReturnType<LoopsPorts['readWork']>>
  noWork?: boolean
  selected?: string | null
  standing?: LoopStanding | null
  given?: LoopFacts | null
  change?: (input: Change) => Promise<unknown>
  noManagement?: boolean
  call?: string
}>

/** The binding of one call of Alice in session ses_1, over loop layers and a session the test holds. */
function harness(options: Options = {}) {
  const changes: Change[] = []
  const reads: unknown[] = []
  const judged: unknown[] = []
  const asked: unknown[] = []
  const selected = options.selected ?? null
  const work = options.work ?? {
    ok: {
      creation: {},
      definition: { name: 'coding', adopted: ADOPTED },
      changes: selected === null ? [] : [{ kind: 'loop', name: selected }],
    },
  }
  const bound = createBoundLoops(
    {
      principal: ALICE.principal,
      tenant: ALICE.tenant,
      call: (options.call ?? 'call_1') as never,
      request: {} as never,
    },
    {
      session: async () =>
        options.who ?? { kind: 'session', principal: ALICE.principal as never, session: SESSION },
      layers: async () =>
        options.noLayers === true ? undefined : layersOf(options.held ?? [], options.fault),
      standing: async asked => {
        judged.push(asked)
        return options.standing === null ? undefined : (options.standing ?? OPEN)
      },
      facts: access => async asks => {
        asked.push({ access, asks })
        return options.given === null ? undefined : (options.given ?? ANY)
      },
      readWork: access => {
        reads.push(access)
        return options.noWork === true ? undefined : Promise.resolve(work as never)
      },
      management: () =>
        options.noManagement === true
          ? undefined
          : {
              change: async input => {
                changes.push(input)
                return (await (options.change ?? (async () => ({ ok: {} })))(input)) as never
              },
            },
    },
  )
  return { bound, changes, reads, judged, asked }
}

const unavailable = (diagnostic: string) => ({ failure: { kind: 'unavailable', diagnostic } })
const UNREADABLE = unavailable('the loop definitions are not readable now')
const NOT_PERMITTED = { failure: { kind: 'not-permitted' } }
const refused = (reason: string) => ({ failure: { kind: 'refused', reason } })

function operationOf(call: string) {
  const tenant = tenantCodec.encode(ALICE.tenant)
  if (!tenant.ok) throw new Error('tenant')
  return deriveSessionOperation({
    kind: 'loop-tool-call',
    tenant: tenant.value,
    session: SESSION as never,
    call,
  })
}

describe('the loop definitions the tenant holds', () => {
  it('lists the official loops, then the enabled ones with their summary and version; a disabled one is not offered (C204)', async () => {
    const held = [
      { name: 'careful', version: 'sha256:v2' },
      { name: 'off', disabled: true },
    ]
    expect(await harness({ held }).bound.list()).toEqual({
      ok: [
        {
          name: 'default',
          summary: OFFICIAL_LOOP.definition.summary,
          version: OFFICIAL_LOOP.version,
        },
        { name: 'live', summary: LIVE_LOOP.definition.summary, version: LIVE_LOOP.version },
        { name: 'careful', summary: 'The careful loop.', version: 'sha256:v2' },
      ],
    })
  })

  it('shows an official loop without the layers', async () => {
    expect(await harness({ noLayers: true } as Options).bound.show('live')).toEqual({
      ok: {
        name: 'live',
        summary: LIVE_LOOP.definition.summary,
        version: LIVE_LOOP.version,
        description: LIVE_LOOP.definition.description,
        points: [
          { name: 'before_open', side: 'before', allows: ['rewrite', 'veto'] },
          { name: 'after_hangup', side: 'after', allows: ['inject', 'ask'] },
        ],
      },
    })
  })

  it('shows one with its description and the points it declares, as the model reads them', async () => {
    const body = { ...definition('careful'), description: 'Asks first.', points: [POINT] }
    expect(await harness({ held: [{ name: 'careful', body }] }).bound.show('careful')).toEqual({
      ok: {
        name: 'careful',
        summary: 'The careful loop.',
        version: 'sha256:v1',
        description: 'Asks first.',
        points: [{ name: 'before_tool', side: 'before', allows: ['veto'] }],
      },
    })
  })

  it('refuses to show a name it does not hold, or one turned off', async () => {
    const h = harness({ held: [{ name: 'off', disabled: true }] })
    expect(await h.bound.show('nope')).toEqual(refused('unknown-name'))
    expect(await h.bound.show('off')).toEqual(refused('disabled'))
  })

  // A partial listing does not touch one name, so show still reads it there.
  it.each([
    ['the layers are not there', { noLayers: true }, UNREADABLE],
    ['a layer cannot be read', { held: [{ name: 'careful' }], fault: 'candidates' }, UNREADABLE],
    ['the listing is partial', { held: [{ name: 'careful' }], fault: 'partial' }, undefined],
  ] as const)('is unavailable, not empty, when %s', async (_, options, shown) => {
    const h = harness(options as Options)
    expect(await h.bound.list()).toEqual(UNREADABLE)
    if (shown !== undefined) expect(await h.bound.show('careful')).toEqual(shown)
  })
})

describe('the loop the session runs on', () => {
  it('is the last selection of the session, read for the call’s own login, or null for the built-in loop', async () => {
    const h = harness({ selected: 'careful' })
    expect(await h.bound.current()).toEqual({ ok: 'careful' })
    expect(h.reads).toEqual([
      { principal: ALICE.principal, tenant: ALICE.tenant, session: SESSION },
    ])
    expect(await harness().bound.current()).toEqual({ ok: null })
  })

  it.each([
    ['the call is not session work of this tenant', { who: { kind: 'denied' } }, NOT_PERMITTED],
    [
      'the call cannot be verified now',
      { who: { kind: 'unavailable', diagnostic: 'principal verifier absent' } },
      unavailable('principal verifier absent'),
    ],
    ['the session is not assembled', { noWork: true }, unavailable('the session is not assembled')],
    ['the session denies the read', { work: { failure: { kind: 'denied' } } }, NOT_PERMITTED],
    [
      'the session cannot answer',
      { work: { failure: { kind: 'unavailable' } } },
      unavailable('the session answered unavailable'),
    ],
  ] as const)('answers what kept it from reading when %s', async (_, options, answer) => {
    const h = harness({ held: [{ name: 'careful' }], ...(options as Options) })
    expect(await h.bound.current()).toEqual(answer)
    expect(await h.bound.use('careful')).toEqual(answer)
    expect(h.changes).toEqual([])
  })
})

describe('selecting a loop for the next runs', () => {
  it('sends the selection as the session’s change, under an operation of the call, and says it is selected', async () => {
    const h = harness({ held: [{ name: 'careful' }] })
    expect(await h.bound.use('careful')).toEqual({ ok: 'selected' })
    expect(h.changes).toHaveLength(1)
    const [change] = h.changes
    expect(change).toMatchObject({
      principal: ALICE.principal,
      tenant: ALICE.tenant,
      session: SESSION,
      operation: operationOf('call_1'),
      declaration: {
        kind: 'loop',
        name: 'careful',
        authorization: { owner: 'loops-tool-call', record: 'call_1', revision: '1' },
      },
    })
    // A retried call derives the same operation, so the session takes it once; another call another one.
    await h.bound.use('careful')
    expect(h.changes[1]?.operation).toBe(change?.operation)
    const other = harness({ held: [{ name: 'careful' }], call: 'call_2' })
    await other.bound.use('careful')
    expect(other.changes[0]?.operation).toBe(operationOf('call_2'))
    expect(operationOf('call_2')).not.toBe(operationOf('call_1'))
    expect(other.changes[0]?.declaration).not.toEqual(change?.declaration)
  })

  it('selects the built-in loop by its name without asking the layers (D6)', async () => {
    const h = harness({ selected: 'careful', noLayers: true })
    expect(await h.bound.use('default')).toEqual({ ok: 'selected' })
    expect(h.changes[0]?.declaration).toMatchObject({ kind: 'loop', name: 'default' })
  })

  it('sends nothing when the session already runs on that loop', async () => {
    const h = harness({ selected: 'careful', held: [{ name: 'careful' }] })
    expect(await h.bound.use('careful')).toEqual({ ok: 'unchanged' })
    expect(await harness({ selected: 'default' }).bound.use('default')).toEqual({ ok: 'unchanged' })
    expect(h.changes).toEqual([])
  })

  it.each([
    ['a name the tenant does not hold', { held: [] }, refused('unknown-name')],
    ['a loop turned off', { held: [{ name: 'careful', disabled: true }] }, refused('disabled')],
    ['layers it cannot read', { noLayers: true }, UNREADABLE],
    [
      'the session not assembled for a change',
      { held: [{ name: 'careful' }], noManagement: true },
      unavailable('the session is not assembled'),
    ],
  ] as const)('refuses %s and sends nothing', async (_, options, answer) => {
    const h = harness(options as Options)
    expect(await h.bound.use('careful')).toEqual(answer)
    expect(h.changes).toEqual([])
  })

  it.each([
    ['denies it', async () => ({ failure: { kind: 'denied' } }), NOT_PERMITTED],
    [
      'is busy',
      async () => ({ failure: { kind: 'unavailable' } }),
      unavailable('the session answered unavailable'),
    ],
    [
      'throws: whether it landed is not known',
      async () => {
        throw new Error('lost')
      },
      { failure: { kind: 'unknown' } },
    ],
  ] as const)('answers what the session said when it %s', async (_, change, answer) => {
    const h = harness({ held: [{ name: 'careful' }], change })
    expect(await h.bound.use('careful')).toEqual(answer)
    expect(h.changes).toHaveLength(1)
  })
})

describe('clearing the selection (C107)', () => {
  it('sends a change that selects no loop, under an operation of the call, and says it is cleared', async () => {
    const h = harness({ selected: 'careful', noLayers: true })
    expect(await h.bound.clear()).toEqual({ ok: 'cleared' })
    expect(h.changes).toEqual([
      {
        principal: ALICE.principal,
        tenant: ALICE.tenant,
        session: SESSION,
        operation: operationOf('call_1'),
        declaration: {
          kind: 'loop',
          name: null,
          authorization: expect.objectContaining({ owner: 'loops-tool-call', record: 'call_1' }),
        },
      },
    ])
  })

  it('sends nothing when the session has no selection', async () => {
    const h = harness()
    expect(await h.bound.clear()).toEqual({ ok: 'unchanged' })
    expect(h.changes).toEqual([])
  })

  it.each([
    ['denies it', async () => ({ failure: { kind: 'denied' } }), NOT_PERMITTED],
    [
      'throws: whether it landed is not known',
      async () => {
        throw new Error('lost')
      },
      { failure: { kind: 'unknown' } },
    ],
  ] as const)('answers what the session said when it %s', async (_, change, answer) => {
    const h = harness({ selected: 'careful', change })
    expect(await h.bound.clear()).toEqual(answer)
    expect(h.changes).toHaveLength(1)
  })
})

describe('a loop the Agent definition of the session cannot run (SE-45, the agent’s own entry)', () => {
  const reads = {
    ...definition('reads'),
    graph: straightLoop(['take', ['tool', 'read_file', { path: 'README.md' }]], { finish: 'read' }),
  }
  const held = [{ name: 'reads', body: reads }]

  it('is not selected: the reply says what the definition lacks, and nothing is committed', async () => {
    const h = harness({ held })
    expect(await h.bound.use('reads')).toEqual({
      failure: { kind: 'unfit', missing: 'the definition references no tool named read_file' },
    })
    expect(h.changes).toEqual([])
    expect(h.judged).toEqual([
      { principal: ALICE.principal, tenant: ALICE.tenant, adoption: ADOPTED },
    ])
  })

  it('is selected once the definition references what it uses', async () => {
    const standing = definitionLoopStanding({
      references: [{ capability: { category: 'tool', name: 'read_file' } }],
    })
    const h = harness({ held, standing })
    expect(await h.bound.use('reads')).toEqual({ ok: 'selected' })
    expect(h.changes).toHaveLength(1)
  })

  it('is not selected when the moment does not give what it names, asked for the call’s own login', async () => {
    const none: LoopFacts = {
      definitions: { kind: 'listed', names: [] },
      modelKinds: { kind: 'listed', kinds: [] },
      workflows: { kind: 'listed', names: [] },
    }
    const h = harness({ held: [{ name: 'careful' }], given: none })
    expect(await h.bound.use('careful')).toEqual({
      failure: { kind: 'unfit', missing: 'no llm model can be chosen now' },
    })
    expect(h.asked).toMatchObject([
      {
        access: { principal: ALICE.principal, tenant: ALICE.tenant },
        asks: { modelKinds: ['llm'] },
      },
    ])
    expect(h.changes).toEqual([])
    expect(
      await harness({ held: [{ name: 'careful' }], given: null }).bound.use('careful'),
    ).toEqual(UNREADABLE)
  })

  it('cannot be judged while the definition is not readable: unavailable, nothing is committed', async () => {
    const h = harness({ held, standing: null })
    expect(await h.bound.use('reads')).toEqual(UNREADABLE)
    expect(h.changes).toEqual([])
  })
})
