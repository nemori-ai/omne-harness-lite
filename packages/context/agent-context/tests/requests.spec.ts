import { judgeMessage } from '@omne-harness/message'
import { writeFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import {
  compactionGeneration,
  decodeCompactionTaskId,
  decodeConsumptionId,
  decodeActionId,
  type Preparation,
} from '@omne-harness/agent-contract'
import {
  decodeCandidateRef,
  decodeEpochId,
  decodeFixedRequestRecord,
  decodePositionRef,
  type AssemblyCall,
} from '@omne-harness/request-context-contract'
import { fixtureBudget } from '@omne-harness/request-context-contract/testing'
import type { TenantId } from '@omne-harness/legal-identity'
import { decodeInputBatchId } from '@omne-harness/agent-contract'
import { digest, tenantText } from '../src/records.ts'
import { createStaging, type StagedGroups } from '../src/staging.ts'
import {
  authority,
  createWorld,
  evidence,
  historyRow,
  meterBy,
  owner,
  position,
  tenantOf,
  userMessage,
  HEAD,
  type World,
  type WorldOptions,
} from './fixtures/context-world.ts'

async function prepared(w: World, overrides: Parameters<World['prepareInput']>[0] = {}) {
  return w.requests.prepare(w.prepareInput(overrides))
}
function okOf<T>(result: { ok: T } | { failure: unknown }): T {
  if (!('ok' in result)) throw new Error(`expected a success, got ${JSON.stringify(result)}`)
  return result.ok
}
function kindOf(result: { ok: Preparation } | { failure: unknown }) {
  return 'ok' in result ? result.ok.kind : result
}

function gated(): Readonly<{
  wrap: NonNullable<WorldOptions['operations']>
  held: readonly AssemblyCall<string>[]
  open(): void
}> {
  const gate = Promise.withResolvers<void>()
  const held: AssemblyCall<string>[] = []
  return {
    wrap: real => ({
      ...real,
      assemble: async call => {
        held.push(call)
        await gate.promise
        return real.assemble(call)
      },
    }),
    held,
    open: () => gate.resolve(),
  }
}

describe('prepare', () => {
  it('gives an assembled preparation before the position before the model call', async () => {
    const w = await createWorld()
    const result = okOf(await prepared(w))
    if (result.kind !== 'assembled') throw new Error(`expected assembled, got ${result.kind}`)
    expect(result.input).toEqual(w.candidates.at(-1)?.assembled)
    expect(result.recipient).toEqual(w.selection.recipient)
    expect(result.schema).toEqual(owner)
    expect(w.counts.model).toBe(0)
  })

  it('fixes the default assembly through the Model request preparation once the position passed', async () => {
    const w = await createWorld()
    const result = okOf(await prepared(w, { beforeModelCall: w.passed }))
    if (result.kind !== 'ready') throw new Error(`expected ready, got ${result.kind}`)
    expect(result.request.messages).toEqual(w.candidates.at(-1)?.assembled.messages)
    expect(w.counts.model).toBe(1)
  })

  describe('the fixed request record in the state of a ready preparation', () => {
    const twoChecks: NonNullable<WorldOptions['meter']> = () => {
      const [only] = fixtureBudget().checks
      if (only === undefined) throw new Error('fixture check')
      const at = (amount: string) => ({
        ...only,
        measurement: { kind: 'exact' as const, amount, method: only.supplier },
      })
      return { ok: { ...fixtureBudget(), checks: [at('7'), at('90')] } }
    }
    function widerSelection(w: World, provided: string) {
      const { profile } = w.selection.resolution
      const { context } = profile.definition
      return {
        ...w.selection,
        resolution: {
          ...w.selection.resolution,
          profile: {
            ...profile,
            definition: {
              ...profile.definition,
              context: { ...context, window: { ...context.window, provided } },
            },
          },
        },
      }
    }

    it('keeps the facts of this moment: coverage, candidate, target and the prefix it was built on', async () => {
      const w = await createWorld({ meter: twoChecks })
      const result = okOf(
        await prepared(w, { beforeModelCall: w.passed, selection: widerSelection(w, '4000') }),
      )
      if (result.kind !== 'ready') throw new Error(`expected ready, got ${result.kind}`)
      const decoded = decodeFixedRequestRecord(result.state)
      if (!('ok' in decoded)) throw new Error(`state refused: ${JSON.stringify(decoded)}`)
      const record = decoded.ok
      expect(digest(record.coverage)).toBe(result.coverage.digest)
      expect(record.coverage).toEqual(w.candidates.at(-1)?.coverage)
      expect(record.candidate).toBe('action-1')
      expect(record.target).toEqual(w.f.target)
      const prefix = w.candidates.at(-1)?.continuation
      expect(prefix?.messagePrefix.length).toBeGreaterThan(0)
      expect(record.continuation).toEqual(prefix)
    })

    it('keeps the coverage of the candidate, not a coverage that a later read gives', async () => {
      const w = await createWorld({
        rows: Array.from({ length: 3 }, (_, i) => historyRow(i)),
        upper: 0,
      })
      const first = okOf(await prepared(w, { beforeModelCall: w.passed }))
      w.growTo(2)
      const later = okOf(await prepared(w, { beforeModelCall: w.passed }))
      if (first.kind !== 'ready' || later.kind !== 'ready') throw new Error('expected ready')
      const record = decodeFixedRequestRecord(first.state)
      if (!('ok' in record)) throw new Error('state refused')
      expect(digest(record.ok.coverage)).toBe(first.coverage.digest)
      expect(digest(record.ok.coverage)).not.toBe(later.coverage.digest)
    })

    it('stores only the original request references for needs-compaction preparations', async () => {
      const w = await createWorld()
      const assembled = okOf(await prepared(w))
      expect(assembled.kind).toBe('assembled')
      expect(assembled.state).toEqual({ kind: 'null' })
      const compact = await createWorld({ meter: meterBy(500) })
      const needs = okOf(await prepared(compact))
      expect(needs.kind).toBe('needs-compaction')
      expect(needs.state.kind).toBe('string')
      // Over the trigger line: the preparation says it compacts for the budget.
      expect(needs).toMatchObject({ calledFor: 'budget' })
    })
  })

  it('compacts for the person when the conditions say a request is held, however small the input', async () => {
    const w = await createWorld()
    const base = w.prepareInput()
    const asked = {
      ...base,
      conditions: { ...base.conditions, compactionRequested: true as const },
    }
    expect(okOf(await w.requests.prepare(base)).kind).toBe('assembled')
    const needs = okOf(await w.requests.prepare(asked))
    expect(needs).toMatchObject({ kind: 'needs-compaction', calledFor: 'requested' })
    // The preparation after a compaction has had its one: the request counts as consumed.
    const after = okOf(await w.requests.prepare({ ...asked, afterCompaction: true }))
    expect(after.kind).toBe('assembled')
  })

  it('declares continues in the second round when the first request is the fixed adoption', async () => {
    const w = await createWorld()
    okOf(await prepared(w, { beforeModelCall: w.passed }))
    expect(w.f.preparation.calls().every(seen => seen.lineage?.continues === undefined)).toBe(true)
    const first = w.candidates.at(-1)
    if (first === undefined) throw new Error('no candidate')
    const call = w.adopt(first, true)
    okOf(await prepared(w, { beforeModelCall: w.passed }))
    expect(w.f.preparation.calls().some(seen => seen.lineage?.continues === call)).toBe(true)
  })

  it('freezes complete history without driving the provider algorithm', async () => {
    const w = await createWorld({ meter: meterBy(500) })
    const result = okOf(await prepared(w))
    if (result.kind !== 'needs-compaction')
      throw new Error(`expected needs-compaction, got ${result.kind}`)
    expect(w.frozen).toHaveLength(1)
    expect(w.frozen[0]?.history.entries.map(e => e.message)).toEqual(
      w.candidates[0]?.preparation.rows.map(r => r.message),
    )
    expect(w.frozen[0]?.history.entries.every(e => e.represented.length === 1)).toBe(true)
    expect(result.input.digest).toBeDefined()
    expect(JSON.stringify(result.state)).not.toContain('read it')
  })

  it('freezes the call the main loop continues and how its prefix changed, for the summary request to continue it', async () => {
    const w = await createWorld({ meter: meterBy(500) })
    okOf(await prepared(w))
    expect(w.frozen[0]).not.toHaveProperty('continues')
    const first = w.candidates.at(-1)
    if (first === undefined) throw new Error('no candidate')
    const call = w.adopt(first, true)
    const result = okOf(await prepared(w))
    if (result.kind !== 'needs-compaction')
      throw new Error(`expected needs-compaction, got ${result.kind}`)
    const candidate = w.candidates.at(-1)
    expect(candidate?.assembled.continues).toBe(call)
    expect(w.frozen.at(-1)?.continues).toEqual({ call, change: candidate?.assembled.change })
  })

  it('rejects compaction context from a different history evidence before freezing', async () => {
    const w = await createWorld({ meter: meterBy(500) })
    const read = w.f.history.compactionContext.bind(w.f.history)
    vi.spyOn(w.f.history, 'compactionContext').mockImplementation(async input => {
      const result = await read(input)
      return result.kind === 'context'
        ? {
            ...result,
            evidence: { ...result.evidence, epoch: okOf(decodeEpochId('another-history-epoch')) },
          }
        : result
    })
    expect(await prepared(w)).toEqual({
      failure: {
        kind: 'invalid',
        field: 'history.compactionContext.evidence',
        reason: 'source-evidence-conflict',
      },
    })
    expect(w.frozen).toHaveLength(0)
  })

  it.each(['unknown', 'unavailable', 'epoch-changed'] as const)(
    'does not freeze an empty or stale history when compaction context is %s',
    async kind => {
      const w = await createWorld({ meter: meterBy(500) })
      vi.spyOn(w.f.history, 'compactionContext').mockResolvedValue(
        kind === 'epoch-changed'
          ? { kind, current: w.f.history.evidence() }
          : kind === 'unavailable'
            ? { kind, diagnostic: 'history owner offline' }
            : { kind },
      )
      expect(await prepared(w)).toHaveProperty(
        'failure.kind',
        kind === 'epoch-changed' ? 'changed' : 'unavailable',
      )
      expect(w.frozen).toHaveLength(0)
    },
  )

  it('gives cannot-fit with reason fixed when the fixed part is over the limit', async () => {
    const w = await createWorld({ meter: () => ({ ok: fixtureBudget('2000') }) })
    const result = okOf(await prepared(w))
    expect(result.kind === 'cannot-fit' && result.reason).toBe('fixed')
  })
})

describe('the groups that Request Context reads', () => {
  it('gives the fourth group the resolved scope and null definition and workspace', async () => {
    let w: World | undefined
    let prompt: unknown
    w = await createWorld({
      operations: real => ({
        ...real,
        assemble: async (call: AssemblyCall<string>) => {
          prompt = await w?.registered[0]?.groups.prompt.readSource(call)
          return real.assemble(call)
        },
      }),
    })
    okOf(await prepared(w))
    expect(prompt).toEqual({
      kind: 'value',
      value: {
        promptContributions: null,
        assembleContext: { scope: w.f.target.scope, definition: null, workspace: null, keys: {} },
      },
    })
  })

  describe('the fourth group with a definition', () => {
    const definition = { owner: 'release', name: 'coding', revision: '1', digest: 'sha256:coding' }
    const sections = [
      { id: 'role', text: '# Role' },
      { id: 'trust', text: '# Trust' },
      { id: 'tools', text: '# Tools' },
    ]
    const systemText = (result: Awaited<ReturnType<typeof prepared>>) => {
      const value = okOf(result)
      if (value.kind !== 'assembled') throw new Error(value.kind)
      const [block] = value.input.system
      return block?.kind === 'text' ? block.text : ''
    }

    it('contributes the instructions as the first sections, in the order of the definition', async () => {
      let prompt: unknown
      let w: World | undefined
      w = await createWorld({
        definitions: async ({ definition: asked }) =>
          asked.name === 'coding'
            ? { kind: 'value', value: sections }
            : { kind: 'unavailable', diagnostic: 'unknown' },
        operations: real => ({
          ...real,
          assemble: async (call: AssemblyCall<string>) => {
            prompt = await w?.registered[0]?.groups.prompt.readSource(call)
            return real.assemble(call)
          },
        }),
      })
      const text = systemText(await prepared(w, { definition }))
      expect(text.split('\n')).toEqual(['# Role', '# Trust', '# Tools'])
      expect(prompt).toMatchObject({
        kind: 'value',
        value: {
          promptContributions: {
            contributions: sections.map(section => ({
              kind: 'section',
              name: `definition/${section.id}`,
              scope: w?.f.target.scope,
              source: definition,
              template: section.text,
              uses: [],
            })),
          },
          assembleContext: { scope: w.f.target.scope, workspace: null, keys: {} },
        },
      })
      expect(
        (prompt as { value: { assembleContext: { definition: unknown } } }).value.assembleContext
          .definition,
      ).toEqual(expect.stringContaining('"name":"coding"'))
    })

    it('places each resident segment after the sections of the definition, as written, and keeps it through a saved request', async () => {
      const w = await createWorld({
        definitions: async () => ({ kind: 'value', value: sections }),
      })
      const segments = [
        { key: 'kept', text: '## Kept at hand\n- notes: keeps {{names}} as written' },
      ]
      const result = await prepared(w, {
        definition,
        conditions: { ...w.conditions, segments },
      })
      expect(systemText(result).split('\n')).toEqual([
        '# Role',
        '# Trust',
        '# Tools',
        '## Kept at hand',
        '- notes: keeps {{names}} as written',
      ])
      const { readMemento, saveMemento } = await import('../src/request-memento.ts')
      const memento = {
        schema: 'agent-context/original-request/1' as const,
        scope: 'scope-1',
        inputs: w.prepareInput().inputs,
        conditions: { ...w.conditions, segments },
        definition,
      }
      expect(readMemento(saveMemento(memento))?.conditions.segments).toEqual(segments)
      // A request saved without segments is one of a session that keeps none; segments that are not a list are not a request.
      const { segments: _segments, ...older } = memento.conditions
      expect(
        readMemento(saveMemento({ ...memento, conditions: older }))?.conditions.segments,
      ).toEqual([])
      const broken = { ...memento.conditions, segments: 'kept' }
      expect(readMemento(saveMemento({ ...memento, conditions: broken as never }))).toBeNull()
      // A compaction request the conditions said is part of the request saved: it reads back, or the resume finds another request.
      const asked = { ...memento.conditions, compactionRequested: true as const }
      const back = readMemento(saveMemento({ ...memento, conditions: asked }))
      expect(back?.conditions).toEqual(asked)
      expect(readMemento(saveMemento(memento))?.conditions).not.toHaveProperty(
        'compactionRequested',
      )
      const wrong = { ...memento.conditions, compactionRequested: 'yes' }
      expect(readMemento(saveMemento({ ...memento, conditions: wrong as never }))).toBeNull()
      // That the request asks nothing is part of it too: the preparation resumed after the compaction is measured the same way.
      expect(readMemento(saveMemento({ ...memento, asksNothing: true }))?.asksNothing).toBe(true)
      expect(readMemento(saveMemento(memento))).not.toHaveProperty('asksNothing')
      expect(readMemento(saveMemento({ ...memento, asksNothing: 'yes' as never }))).toBeNull()
    })

    it('a definition without sections still gets the resident segments', async () => {
      const w = await createWorld({
        definitions: async () => ({ kind: 'value', value: [] }),
      })
      const result = await prepared(w, {
        definition,
        conditions: { ...w.conditions, segments: [{ key: 'kept', text: '- only' }] },
      })
      expect(systemText(result)).toBe('- only')
    })

    it('fails closed when the definition cannot be read: no candidate, and no empty prompt is sent', async () => {
      let assembled = 0
      const w = await createWorld({
        definitions: async () => ({ kind: 'unavailable', diagnostic: 'definition-store-down' }),
        operations: real => ({
          ...real,
          assemble: async (call: AssemblyCall<string>) => {
            const result = await real.assemble(call)
            if ('candidate' in result) assembled += 1
            return result
          },
        }),
      })
      const refused = await prepared(w, { definition })
      expect('failure' in refused && refused.failure).toMatchObject({
        kind: 'unavailable',
        diagnostic: expect.stringContaining('definition-store-down'),
      })
      expect(assembled).toBe(0)
    })

    it('fails closed when no definition source was given and a definition is named', async () => {
      const w = await createWorld()
      const refused = await prepared(w, { definition })
      expect('failure' in refused && refused.failure).toMatchObject({
        kind: 'unavailable',
        diagnostic: expect.stringContaining('definition-source-absent'),
      })
    })

    it('contributes nothing for a definition that carries no instructions, and keeps the definition key', async () => {
      let prompt: unknown
      let w: World | undefined
      w = await createWorld({
        definitions: async () => ({ kind: 'value', value: null }),
        operations: real => ({
          ...real,
          assemble: async (call: AssemblyCall<string>) => {
            prompt = await w?.registered[0]?.groups.prompt.readSource(call)
            return real.assemble(call)
          },
        }),
      })
      expect(kindOf(await prepared(w, { definition }))).toBe('assembled')
      expect(prompt).toMatchObject({
        kind: 'value',
        value: { promptContributions: null, assembleContext: { scope: w.f.target.scope } },
      })
      expect(
        (prompt as { value: { assembleContext: { definition: unknown } } }).value.assembleContext
          .definition,
      ).toEqual(expect.stringContaining('"name":"coding"'))
    })

    it('a definition text that differs by one character gives another fourth-group token', async () => {
      const tokens: string[] = []
      let variant = sections
      let w: World | undefined
      w = await createWorld({
        definitions: async () => ({ kind: 'value', value: variant }),
        operations: real => ({
          ...real,
          assemble: async (call: AssemblyCall<string>) => {
            const read = await w?.registered[0]?.groups.prompt.readCount(call)
            if (read?.kind === 'value') tokens.push(read.value)
            return real.assemble(call)
          },
        }),
      })
      okOf(await prepared(w, { definition }))
      okOf(await prepared(w, { definition }))
      variant = [{ id: 'role', text: '# Role!' }, ...sections.slice(1)]
      okOf(await prepared(w, { definition }))
      expect(tokens).toHaveLength(3)
      expect(tokens[0]).toBe(tokens[1])
      expect(tokens[2]).not.toBe(tokens[0])
    })
  })

  it('gives no tool when the conditions name no binding, and tool-lookup-absent without a lookup otherwise', async () => {
    const w = await createWorld()
    expect(kindOf(await prepared(w))).toBe('assembled')
    const bound = { ...w.conditions, bindings: [owner] }
    const refused = await prepared(w, { conditions: bound })
    expect('failure' in refused && refused.failure).toMatchObject({
      kind: 'unavailable',
      diagnostic: expect.stringContaining('tool-lookup-absent'),
    })
  })

  it('tokens: same input same token, another input another token, never a constant', async () => {
    const tokens: string[] = []
    let w: World | undefined
    w = await createWorld({
      operations: real => ({
        ...real,
        assemble: async (call: AssemblyCall<string>) => {
          const read = await w?.registered[0]?.groups.control.readCount(call)
          if (read?.kind === 'value') tokens.push(read.value)
          return real.assemble(call)
        },
      }),
    })
    okOf(await prepared(w))
    okOf(await prepared(w))
    okOf(await prepared(w, { alterations: [evidence('alteration')] }))
    expect(tokens).toHaveLength(3)
    expect(tokens[0]).toBe(tokens[1])
    expect(tokens[2]).not.toBe(tokens[0])
  })
})

async function heldFor(gate: ReturnType<typeof gated>, count: number) {
  for (let turn = 0; gate.held.length < count; turn += 1) {
    if (turn > 200) throw new Error(`only ${gate.held.length} of ${count} calls reached the gate`)
    await new Promise(resolve => setTimeout(resolve, 0))
  }
}
const batch = (id: string) => ({
  id: must(decodeInputBatchId(id)),
  watermark: evidence('watermark'),
  ordered: [],
})
function must<T>(decoded: { ok: T } | { failure: unknown }): T {
  if (!('ok' in decoded)) throw new Error('fixture value')
  return decoded.ok
}
const absent = { kind: 'unavailable', diagnostic: 'call-input-absent' }

describe('the staging table', () => {
  it('runs two calls of one candidate at different positions together, each on its own input', async () => {
    const gate = gated()
    const w = await createWorld({ operations: gate.wrap })
    const answers = [
      w.requests.prepare(w.prepareInput({ inputs: batch('batch-1') })),
      w.requests.prepare(
        w.prepareInput({
          position: { ...position, work: 'execution-2' },
          inputs: batch('batch-2'),
        }),
      ),
    ]
    await heldFor(gate, 2)
    const history = w.registered[0]?.groups.history
    const reads = await Promise.all(gate.held.map(call => history?.readSource(call)))
    expect(
      reads.map(read => (read?.kind === 'value' ? read.value.inputs.batch : read)).sort(),
    ).toEqual(['batch-1', 'batch-2'])
    gate.open()
    expect((await Promise.all(answers)).map(kindOf)).toEqual(['assembled', 'assembled'])
    for (const call of gate.held) expect(await history?.readSource(call)).toEqual(absent)
  })

  it.each([
    ['purposes', { purpose: 'extension' }],
    ['candidates', { action: must(decodeActionId('action-2')) }],
  ] as const)('runs two calls at one position with different %s together', async (_, other) => {
    const gate = gated()
    const w = await createWorld({ operations: gate.wrap })
    const answers = [
      w.requests.prepare(w.prepareInput()),
      w.requests.prepare(w.prepareInput(other)),
    ]
    await heldFor(gate, 2)
    gate.open()
    for (const answer of await Promise.all(answers))
      expect(answer).not.toEqual({
        failure: { kind: 'unavailable', owner: 'agent-context', diagnostic: 'call-input-busy' },
      })
  })
  it('keys the values of one call identity apart by tenant', () => {
    const staging = createStaging<string>()
    const groupsOf = (name: string): StagedGroups<string> => {
      const read = { kind: 'unavailable' as const, diagnostic: name }
      return { history: read, prompt: read, model: read, tools: read, control: read }
    }
    const call = (tenant: TenantId): AssemblyCall<string> => ({
      access: { principal: 'ada', tenant },
      candidate: must(decodeCandidateRef('candidate_1')),
      position: must(decodePositionRef('position_1')),
      purpose: 'main',
    })
    const [one, two] = [tenantOf('1'), tenantOf('2')]
    const text = (tenant: TenantId) => {
      const value = tenantText(tenant)
      if (value === null) throw new Error('fixture tenant')
      return value
    }
    expect(staging.stage(text(one), call(one), groupsOf('one'))).not.toBeNull()
    expect(staging.stage(text(two), call(two), groupsOf('two'))).not.toBeNull()
    expect(staging.stage(text(one), call(one), groupsOf('again'))).toBeNull()
    return expect(staging.sources('g').history.readSource(call(two))).resolves.toEqual({
      kind: 'unavailable',
      diagnostic: 'two',
    })
  })

  it('answers call-input-busy to a second arrival of the same call in flight, and clears after', async () => {
    const gate = gated()
    const w = await createWorld({ operations: gate.wrap })
    const first = w.requests.prepare(w.prepareInput())
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(await w.requests.prepare(w.prepareInput())).toEqual({
      failure: { kind: 'unavailable', owner: 'agent-context', diagnostic: 'call-input-busy' },
    })
    gate.open()
    expect(kindOf(await first)).toBe('assembled')
    expect(kindOf(await w.requests.prepare(w.prepareInput()))).toBe('assembled')
  })

  it('leaves no group value behind: a read after the call answers call-input-absent', async () => {
    const w = await createWorld()
    okOf(await prepared(w))
    const call: AssemblyCall<string> = { ...w.f.call, access: w.access }
    expect(await w.registered[0]?.groups.history.readSource(call)).toEqual({
      kind: 'unavailable',
      diagnostic: 'call-input-absent',
    })
  })
})

describe('registration of the source set', () => {
  it('registers a target once, on its first call', async () => {
    const w = await createWorld()
    okOf(await prepared(w))
    okOf(await prepared(w))
    expect(w.counts.register).toBe(1)
  })

  it('answers source-set-conflict when another registrant holds the target, and replaces nothing', async () => {
    const w = await createWorld()
    const other = { ...owner, name: 'other' }
    const held = await w.registry.register({
      access: w.access,
      target: w.f.target,
      owner: other,
      sources: w.f.sources,
    })
    expect(held.kind).toBe('registered')
    expect(await prepared(w)).toEqual({
      failure: { kind: 'unavailable', owner: 'agent-context', diagnostic: 'source-set-conflict' },
    })
  })

  it('answers source-registration-denied when the registration authority refuses, and asks again later', async () => {
    const w = await createWorld()
    w.setRegisterAnswer({ kind: 'denied' })
    expect(await prepared(w)).toEqual({
      failure: {
        kind: 'unavailable',
        owner: 'agent-context',
        diagnostic: 'source-registration-denied',
      },
    })
    w.setRegisterAnswer(null)
    expect(kindOf(await prepared(w))).toBe('assembled')
    expect(w.counts.register).toBe(2)
  })

  it('close withdraws every registration, settles, and refuses later calls', async () => {
    const w = await createWorld()
    okOf(await w.requests.prepare(w.prepareInput()))
    expect(await w.requests.close()).toEqual({ kind: 'settled' })
    const other = { ...owner, name: 'next' }
    const next = await w.registry.register({
      access: w.access,
      target: w.f.target,
      owner: other,
      sources: w.f.sources,
    })
    expect(next.kind).toBe('registered')
    expect(await w.requests.prepare(w.prepareInput())).toEqual({
      failure: { kind: 'unavailable', owner: 'agent-context', diagnostic: 'agent-context-closed' },
    })
  })
})

describe('failures', () => {
  it('maps a refused history resolution as it is and asks Request Context nothing', async () => {
    const w = await createWorld()
    const before = w.counts.assemble
    const result = await w.requests.prepare(w.prepareInput({ history: evidence('another-head') }))
    expect(result).toEqual({
      failure: { kind: 'invalid', field: 'evidence', reason: 'unknown-epoch' },
    })
    expect(w.counts.assemble).toBe(before)
    expect(w.counts.register).toBe(0)
  })

  it('a deterministic Model refusal is invalid on request with the reason of Model', async () => {
    const w = await createWorld()
    w.planModel({ failure: { kind: 'invalid', field: 'parameters', reason: 'unsupported' } })
    expect(await prepared(w, { beforeModelCall: w.passed })).toEqual({
      failure: { kind: 'invalid', field: 'request', reason: 'unsupported' },
    })
  })

  it('a temporary Model failure stays unavailable', async () => {
    const w = await createWorld()
    w.planModel({
      failure: { kind: 'unavailable', dependency: 'transport', diagnostic: 'busy' },
    })
    expect(await prepared(w, { beforeModelCall: w.passed })).toEqual({
      failure: { kind: 'unavailable', owner: 'transport', diagnostic: 'busy' },
    })
  })

  it('denies a target of another tenant that the holder resolves, and asks nothing further', async () => {
    const w = await createWorld()
    const seen = { ...w.counts }
    w.resolveTo(tenantOf('2'))
    expect(await w.requests.prepare(w.prepareInput())).toEqual({
      failure: { kind: 'denied', action: 'prepare' },
    })
    expect(w.counts.resolveHistory).toBe(seen.resolveHistory + 1)
    expect({ ...w.counts, resolveHistory: 0 }).toEqual({ ...seen, resolveHistory: 0 })
  })

  it('denies another tenant at the history holder, before any assembly', async () => {
    const w = await createWorld()
    const stranger = { principal: 'bob', tenant: tenantOf('2') }
    expect(await w.requests.prepare(w.prepareInput(stranger))).toEqual({
      failure: { kind: 'denied', action: 'resolve-history' },
    })
    expect(w.candidates).toHaveLength(0)
  })
})

describe('compaction assessment and resume', () => {
  async function planned(options: WorldOptions = {}, asked: { asksNothing?: true } = {}) {
    const w = await createWorld({ meter: meterBy(500), ...options })
    const conditions = { ...w.conditions, compactionRequested: true as const }
    const held = asked.asksNothing === true ? { ...asked, conditions } : asked
    const original = okOf(await prepared(w, held))
    if (original.kind !== 'needs-compaction') throw new Error('expected compaction')
    const frozen = okOf(await w.compactionInputs.read({ ...w.access, reference: original.input }))
    const task = {
      authority: 'provider',
      task: okOf(decodeCompactionTaskId('task-1')),
      requestDigest: 'request-digest',
    }
    const judged = judgeMessage({
      role: 'compaction',
      id: frozen.outputMessageId,
      blocks: userMessage(90, 'the gist').blocks,
      covers: { from: frozen.history.origin, to: frozen.history.upper },
      retained: [],
      derivation: compactionGeneration(task),
    })
    if (!('ok' in judged) || judged.ok.role !== 'compaction') throw new Error('fixture compaction')
    const message = judged.ok
    const assessment = {
      ...w.access,
      advance: authority(),
      original,
      task,
      consumption: okOf(decodeConsumptionId('consumption-1')),
      result: { version: '1', evidence: evidence('result'), digest: 'result-digest' },
      received: evidence('custody'),
      message,
    }
    return { w, original, frozen, assessment }
  }

  it('accepts the complete service message unchanged after measuring the complete request', async () => {
    const { w, original, assessment } = await planned({
      meter: input => {
        const budget = fixtureBudget(String(input.assembled.messages.length * 500))
        return {
          ok: { ...budget, checks: budget.checks.map(check => ({ ...check, subject: 'request' })) },
        }
      },
    })
    const result = okOf(await w.requests.assessCompaction(assessment))
    expect(result.kind).toBe('accepted')
    if (result.kind !== 'accepted') return
    expect(result.value.message).toBe(assessment.message)
    expect(result.value.history).toEqual(original.input.source)
    expect(w.f.preparation.calls().at(-1)?.assembled.at(-1)?.messages).toContainEqual(
      assessment.message,
    )
    expect(w.counts.model).toBe(0)
  })

  it('freezes only model-visible content while keeping the whole effective history', async () => {
    const first = historyRow(0, 'visible goal')
    const hidden = userMessage(9, 'private human annotation').blocks.map(block => ({
      ...block,
      visibility: { toHuman: true, toModel: false },
    }))
    const judged = judgeMessage({ ...first.message, blocks: [...first.message.blocks, ...hidden] })
    if ('rejected' in judged || judged.ok.role !== 'user') throw new Error('user message fixture')
    const { frozen } = await planned({
      rows: [
        {
          seq: first.seq,
          entry: first.entry,
          bytes: first.bytes,
          prefixDigest: first.prefixDigest,
          message: judged.ok,
        },
        historyRow(1, 'visible continuation'),
      ],
    })
    expect(frozen.history.entries).toHaveLength(2)
    expect(JSON.stringify(frozen)).not.toContain('private human annotation')
    expect(JSON.stringify(frozen)).toContain('visible goal')
    expect(JSON.stringify(frozen)).toContain('visible continuation')
  })

  it('rejects substituted identity and generation without repair', async () => {
    const { w, assessment } = await planned()
    for (const message of [
      { ...assessment.message, id: userMessage(42, 'other').id },
      { ...assessment.message, derivation: evidence('forged') },
    ])
      expect(await w.requests.assessCompaction({ ...assessment, message })).toMatchObject({
        failure: { kind: 'invalid' },
      })
  })

  it('keeps the result pending when the meter provides no evidence for the required goal', async () => {
    let missing = false
    const { w, assessment } = await planned({
      meter: input => ({
        ok: missing
          ? { ...fixtureBudget('0'), checks: [] }
          : fixtureBudget(String(input.assembled.messages.length * 500)),
      }),
    })
    missing = true
    expect(await w.requests.assessCompaction(assessment)).toMatchObject({
      failure: { kind: 'unavailable', diagnostic: 'compaction-budget-unmeasured' },
    })
  })

  it('cites the call a retained reply names in its replay mark when it measures the request after the summary', async () => {
    const base = historyRow(1)
    const judged = judgeMessage({
      role: 'assistant',
      id: base.message.id,
      blocks: [
        { kind: 'text', id: 't1', visibility: { toModel: true, toHuman: true }, text: 'answer' },
        {
          kind: 'reasoning_state',
          id: 's1',
          visibility: { toModel: true, toHuman: false },
          payload: { kind: 'string', value: 'p' },
          pairs: [],
        },
      ],
      replay: { scope: 'A', format: 'f1', at: [1], call: 'mcall_marked' },
    })
    if (!('ok' in judged) || judged.ok.role !== 'assistant') throw new Error('fixture reply')
    const reply = judged.ok
    const { w, frozen, assessment } = await planned({
      rows: [historyRow(0, 'goal'), { ...base, message: reply }],
    })
    const kept = frozen.history.entries.find(entry => entry.message.id === reply.id)
    if (kept === undefined) throw new Error('the reply was not frozen')
    await w.requests.assessCompaction({
      ...assessment,
      message: { ...assessment.message, retained: [kept.ref] },
    })
    expect(w.f.preparation.calls().at(-1)?.lineage?.sources).toEqual([
      { message: reply.id, call: 'mcall_marked' },
    ])
  })

  it('returns cannot-fit when retained history plus summary remains too large', async () => {
    const { w, frozen, assessment } = await planned()
    const result = await w.requests.assessCompaction({
      ...assessment,
      message: { ...assessment.message, retained: frozen.history.entries.map(e => e.ref) },
    })
    expect(result).toMatchObject({ ok: { kind: 'cannot-fit' } })
  })

  it('resumes after the adapter is rebuilt and never freezes another task for the original request', async () => {
    const tools = async () => ({ kind: 'value' as const, value: [] })
    const { w, original } = await planned({ tools })
    await w.requests.close()
    const fresh = await createWorld({
      meter: meterBy(500),
      tools,
      compactionInputs: w.compactionInputs,
    })
    const result = await fresh.requests.resume({
      ...fresh.access,
      advance: authority(),
      original,
      transition: evidence('committed'),
      history: HEAD,
      selection: fresh.selection,
    })
    expect(result).toMatchObject({ ok: { kind: 'cannot-fit', reason: 'after-compaction' } })
    expect(fresh.counts.resume).toBe(1)
    expect(w.frozen).toHaveLength(1)
  })

  it('rebuilds the original request from the adopted current view after a cold restart', async () => {
    const tools: NonNullable<WorldOptions['tools']> = async ({ conditions }) =>
      conditions === null
        ? { kind: 'unavailable', diagnostic: 'tools require the original conditions' }
        : { kind: 'value', value: [] }
    const { w, original, assessment } = await planned({ tools })
    await w.requests.close()
    const row = historyRow(0, 'unused')
    const fresh = await createWorld({
      meter: meterBy(500),
      tools,
      compactionInputs: w.compactionInputs,
      rows: [
        {
          seq: row.seq,
          entry: row.entry,
          bytes: row.bytes,
          prefixDigest: row.prefixDigest,
          message: assessment.message,
        },
      ],
    })
    const result = okOf(
      await fresh.requests.resume({
        ...fresh.access,
        advance: authority(),
        original,
        transition: evidence('committed'),
        history: HEAD,
        selection: fresh.selection,
      }),
    )
    expect(result.kind).toBe('assembled')
    if (result.kind !== 'assembled') return
    expect(result.id).toBe(original.id)
    expect(result.purpose).toBe(original.purpose)
    expect(result.input.messages).toEqual([assessment.message])
    expect(w.frozen).toHaveLength(1)
  })

  it('plans the candidate of a preparation that asks nothing as unfinished, at first and when it is resumed', async () => {
    const plain = await createWorld()
    okOf(await prepared(plain))
    expect(plain.f.preparation.calls().flatMap(call => call.unfinished)).not.toContain(true)
    const { w, original } = await planned({}, { asksNothing: true })
    const whole = (calls: ReturnType<typeof w.f.preparation.calls>) =>
      calls.filter(call => call.assembled.some(each => each.messages.length > 0))
    expect(whole(w.f.preparation.calls()).map(call => call.unfinished)).toEqual([[true]])
    const before = w.f.preparation.calls().length
    await w.requests.resume({
      ...w.access,
      advance: authority(),
      original,
      transition: evidence('committed'),
      history: HEAD,
      selection: w.selection,
    })
    const resumed = whole(w.f.preparation.calls().slice(before))
    expect(resumed.length).toBeGreaterThan(0)
    expect(resumed.flatMap(call => call.unfinished)).not.toContain(false)
  })

  it('plans what a compaction leaves as unfinished, whatever the request asked', async () => {
    const { w, assessment } = await planned()
    const before = w.f.preparation.calls().length
    await w.requests.assessCompaction(assessment)
    const assessed = w.f.preparation.calls().slice(before)
    expect(assessed.map(call => call.unfinished)).toEqual([[true]])
  })

  it('rejects a substituted original request memento before resume', async () => {
    const { w, original } = await planned()
    const result = await w.requests.resume({
      ...w.access,
      advance: authority(),
      original: { ...original, state: { kind: 'string', value: '{}' } },
      transition: evidence('committed'),
      history: HEAD,
      selection: w.selection,
    })
    expect(result).toMatchObject({ failure: { kind: 'invalid', field: 'original' } })
  })
})

describe('the derivation of a long conversation grows with the new rows', () => {
  const seed = 2
  const perRound = 2
  const actionOf = (round: number) => {
    const id = decodeActionId(`action-${round}`)
    if ('failure' in id) throw new Error('fixture action')
    return id.ok
  }
  async function round(w: World, index: number, last: number) {
    w.growTo(last)
    w.observation.reset()
    const calls = w.f.preparation.calls().length
    const result = await w.requests.prepare(w.prepareInput({ action: actionOf(index) }))
    const kind = kindOf(result)
    if (kind !== 'assembled') throw new Error(`round ${index}: ${JSON.stringify(result)}`)
    const whole = w.f.preparation.calls()[calls]
    return {
      round: index,
      ...w.observation.counts(),
      measuredMessages: whole?.assembled[0]?.messages.length ?? 0,
      requestMessages:
        'ok' in result && result.ok.kind === 'assembled' ? result.ok.input.messages.length : 0,
    }
  }
  const worldOf = (rounds: number) =>
    createWorld({
      rows: Array.from({ length: seed + perRound * rounds }, (_, i) => historyRow(i, `row ${i}`)),
      upper: seed - 1,
    })

  it('reads only the new rows in the second and third round', async () => {
    const w = await worldOf(3)
    const first = await round(w, 1, seed - 1)
    const second = await round(w, 2, seed + perRound - 1)
    const third = await round(w, 3, seed + 2 * perRound - 1)
    expect(first).toMatchObject({ pageCalls: 1, returnedRows: seed })
    for (const next of [second, third])
      expect(next).toMatchObject({ pageCalls: 1, returnedRows: perRound, olderRowsTouched: 1 })
    expect(second.requestMessages).toBeGreaterThan(first.requestMessages)
    expect(third.requestMessages).toBeGreaterThan(second.requestMessages)
    expect(second.messageRows).toBeLessThan(first.messageRows + perRound * 2)
  })

  it('keeps derivation counts constant for 200 rounds', async () => {
    const rounds = 200
    const w = await worldOf(rounds)
    const table = [await round(w, 1, seed - 1)]
    for (let index = 2; index <= rounds; index++)
      table.push(await round(w, index, seed + perRound * (index - 1) - 1))
    const derived = (item: (typeof table)[number]) => ({
      pageCalls: item.pageCalls,
      returnedRows: item.returnedRows,
      messageRows: item.messageRows,
      touchedRows: item.touchedRows,
      olderRowsTouched: item.olderRowsTouched,
    })
    const early = table.slice(10, 30).map(derived)
    const late = table.slice(180, 200).map(derived)
    expect(late).toEqual(early.slice(0, late.length))
    for (const item of table.slice(1)) {
      expect(item.pageCalls).toBe(1)
      expect(item.returnedRows).toBe(perRound)
      expect(item.olderRowsTouched).toBe(1)
    }
    const requests = table.map(item => item.requestMessages)
    expect(requests.at(-1)).toBeGreaterThan((requests[19] ?? 0) * 5)
    expect(table.at(-1)?.measuredMessages).toBeGreaterThan(table[19]?.measuredMessages ?? 0)
    const out = process.env.CX14_COUNTS_OUT
    if (out !== undefined) writeFileSync(out, JSON.stringify(table, null, 1))
  })
})
