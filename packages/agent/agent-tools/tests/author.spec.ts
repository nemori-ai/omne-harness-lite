import { describe, expect, it, vi } from 'vitest'
import { createIndependentToolScope, executeTool } from '@omne-harness/tool'
import { readJsonText } from '@omne-harness/json-text'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import {
  commandArguments,
  commandGuide,
  deriveDefinition,
  judgeToolDefinition,
} from '@omne-harness/tool-contract/provider'
import {
  attachLoops,
  createLoopsAuthor,
  loopsOf,
  loopsToolModule,
  type BoundLoops,
  type LoopsFailure,
} from '@omne-harness/agent-tools'

function scope() {
  const answer = createIndependentToolScope({
    limits: {
      authorBufferBytes: 65536,
      authorBufferItems: 100,
      authorWaitHistoryBytes: 65536,
      authorWaitHistoryItems: 100,
    },
    signal: new AbortController().signal,
    process: null,
    waits: null,
  })
  if ('failure' in answer) throw new Error(JSON.stringify(answer.failure))
  return answer.ok
}
const json = (value: unknown) => {
  const read = readJsonText(JSON.stringify(value), {
    maxBytes: 65536,
    maxDepth: 8,
    maxItems: 64,
    maxMembers: 16,
    maxStringLength: 4096,
    maxNumberLength: 32,
  })
  if (read.kind !== 'ok') throw new Error('json')
  return read.value
}

function fixture(resultMaxBytes = 4096) {
  const created = createLoopsAuthor(json({ resultMaxBytes }))
  if ('failure' in created) throw new Error(JSON.stringify(created.failure))
  const registration = readToolRegistration(created.ok)
  if (registration?.kind !== 'commands') throw new Error('commands')
  const operations = registration.operations
  const definition = deriveDefinition(
    { asset: { name: 'Loops', adoption: loopsToolModule.executor }, requiredCapabilities: [] },
    created.ok.facts,
  )
  function decode(command: string, params: unknown) {
    const operation = operations.find(([name]) => name === command)?.[1]
    if (operation === undefined || operation.author.kind !== 'ordinary') throw new Error('ordinary')
    const text = JSON.stringify({ command, params })
    const cut = commandArguments(definition, command, {
      original: text,
      effective: text,
      complete: true,
    })
    return {
      operation: operation.author,
      parsed: 'failure' in cut ? cut : operation.author.parameters.parse(cut.ok),
    }
  }
  async function answer(command: string, params: unknown, loops?: BoundLoops) {
    const { operation, parsed } = decode(command, params)
    if ('failure' in parsed) throw new Error(JSON.stringify(parsed.failure))
    const execution = loops === undefined ? scope() : attachLoops(scope(), loops)
    const result = await executeTool(parsed.ok, operation.executor, null, execution)
    if ('failure' in result) throw new Error(JSON.stringify(result.failure))
    const checked = operation.output.check({ arguments: parsed.ok, value: result.ok })
    if ('failure' in checked) throw new Error(JSON.stringify(checked.failure))
    const text = operation.renderer.render(checked.ok as never)
    if ('failure' in text) throw new Error(JSON.stringify(text.failure))
    const data =
      operation.program.kind === 'json' ? operation.program.encode(checked.ok as never) : null
    if (data !== null && 'failure' in data) throw new Error(JSON.stringify(data.failure))
    return { text: String(text.ok), data: data === null ? null : data.ok }
  }
  async function run(command: string, params: unknown, loops?: BoundLoops) {
    return (await answer(command, params, loops)).text
  }
  return { definition, decode, run, answer, operations }
}

const planner = { name: 'planner', summary: 'Plans, then works the plan.', version: '3' }
function port(overrides: Partial<BoundLoops> = {}) {
  const mocks = {
    list: vi.fn<BoundLoops['list']>(async () => ({ ok: [planner] })),
    show: vi.fn<BoundLoops['show']>(async () => ({
      ok: {
        ...planner,
        description: 'Asks for a plan first.',
        points: [{ name: 'review', side: 'before', allows: ['veto'] }],
      },
    })),
    current: vi.fn<BoundLoops['current']>(async () => ({ ok: null })),
    use: vi.fn<BoundLoops['use']>(async () => ({ ok: 'selected' })),
    clear: vi.fn<BoundLoops['clear']>(async () => ({ ok: 'cleared' })),
  }
  return { mocks, loops: { ...mocks, ...overrides } as BoundLoops }
}
const failing = (failure: LoopsFailure) => async () => ({ failure })

describe('the Loops declaration', () => {
  it('is one wrapped declaration with help, three reads, use and clear, without a tenant, session or principal field', async () => {
    const test = fixture()
    expect(judgeToolDefinition(test.definition)).toHaveProperty('ok')
    if (test.definition.kind !== 'commands') throw new Error('commands')
    expect(test.definition.encoding).toBe('wrapped')
    expect(test.definition.commands.map(item => item.name)).toEqual([
      'help',
      'list',
      'show',
      'current',
      'use',
      'clear',
    ])
    const declared = JSON.stringify(test.definition)
    for (const field of ['tenant', 'session', 'principal', 'account'])
      expect(declared).not.toContain(`"${field}"`)
    expect(await test.run('help', {})).toBe(`done Loops help\n${commandGuide(test.definition)}`)
  })

  it('marks use and clear as the commands that change something', () => {
    const { definition } = fixture()
    if (definition.kind !== 'commands') throw new Error('commands')
    const readOnly = Object.fromEntries(
      definition.commands.map(command => [command.name, command.readOnly === true]),
    )
    expect(readOnly).toEqual({
      help: true,
      list: true,
      show: true,
      current: true,
      use: false,
      clear: false,
    })
  })

  it('reads behind one gate and selects behind another, both released without asking', () => {
    const { definition } = fixture()
    if (definition.kind !== 'commands') throw new Error('commands')
    const gates = Object.fromEntries(
      definition.commands.map(command => [
        command.name,
        command.release !== undefined && 'gate' in command.release
          ? command.release.gate
          : undefined,
      ]),
    )
    expect(gates).toEqual({
      help: 'read',
      list: 'read',
      show: 'read',
      current: 'read',
      use: 'select',
      clear: 'select',
    })
    expect(definition.gates).toEqual([
      { id: 'read', title: '看环', default: 'auto' },
      { id: 'select', title: '选环', default: 'auto' },
    ])
  })

  it.each([
    ['show', {}],
    ['use', {}],
    ['use', { name: '' }],
    ['list', { name: 'planner' }],
    ['current', { session: 'other' }],
    ['clear', { name: 'planner' }],
  ])('refuses %s with %j before it runs', (command, params) => {
    const { parsed } = fixture().decode(command, params)
    expect(parsed).toHaveProperty('failure')
  })

  it.each([{}, { resultMaxBytes: 1023 }, { resultMaxBytes: 4096, other: 1 }])(
    'refuses the construction %j: it takes only resultMaxBytes, at least 1024',
    construction => {
      expect(createLoopsAuthor(json(construction))).toHaveProperty('failure')
    },
  )
})

describe('the Loops commands', () => {
  it('answers too-large for a result past the operator bound, and never cuts it', async () => {
    const many = Array.from({ length: 40 }, (_, at) => ({
      ...planner,
      name: `planner${String(at)}`,
    }))
    const { loops } = port({ list: async () => ({ ok: many }) })
    const said = await fixture(1024).run('list', {}, loops)
    expect(said).toMatch(/^too-large reason=the result has \d+ bytes, more than 1024$/u)
  })

  it('lists, shows and tells the current loop through the attached port', async () => {
    const test = fixture()
    const { mocks, loops } = port()
    expect(await test.run('list', {}, loops)).toBe(
      `done Loops list loops=1\n${JSON.stringify([planner])}`,
    )
    expect(await test.run('show', { name: 'planner' }, loops)).toContain(
      'done Loops show name=planner\n{"name":"planner"',
    )
    expect(mocks.show).toHaveBeenCalledWith('planner')
    expect(await test.run('current', {}, loops)).toBe('done Loops current loop=default')
    mocks.current.mockResolvedValueOnce({ ok: 'planner' })
    expect(await test.run('current', {}, loops)).toBe('done Loops current loop=planner')
  })

  it('selects a loop for the next runs; default selects the built-in loop by its name (D6)', async () => {
    const test = fixture()
    const { mocks, loops } = port()
    expect(await test.run('use', { name: 'planner' }, loops)).toBe(
      'done Loops use loop=planner changed=true\nThe next run of this session takes it; this run keeps the loop it started with.',
    )
    expect(await test.run('use', { name: 'default' }, loops)).toContain(
      'done Loops use loop=default changed=true',
    )
    expect(mocks.use.mock.calls).toEqual([['planner'], ['default']])
    mocks.use.mockResolvedValueOnce({ ok: 'unchanged' })
    expect(await test.run('use', { name: 'planner' }, loops)).toBe(
      'done Loops use loop=planner changed=false\nThis session already runs on it.',
    )
  })

  it('clears the selection of the session: the next runs take the loop of its Agent definition (C107)', async () => {
    const test = fixture()
    const { mocks, loops } = port()
    expect(await test.run('clear', {}, loops)).toBe(
      'done Loops clear changed=true\nThe next run of this session takes the loop of its Agent definition; this run keeps the loop it started with.',
    )
    mocks.clear.mockResolvedValueOnce({ ok: 'unchanged' })
    expect(await test.run('clear', {}, loops)).toBe(
      'done Loops clear changed=false\nThis session has no selection.',
    )
    expect(mocks.clear.mock.calls).toEqual([[], []])
    expect(mocks.use).not.toHaveBeenCalled()
  })

  it.each<[LoopsFailure, string]>([
    [
      { kind: 'not-permitted' },
      'not-permitted reason=this call cannot read or change the loop of its session',
    ],
    [{ kind: 'unavailable', diagnostic: 'assets' }, 'unavailable reason=assets'],
    [
      { kind: 'unknown' },
      'unknown reason=the change was sent and whether it landed is not known; current tells',
    ],
  ])('says a clear that does not land in one line: %j', async (failure, line) => {
    const { loops } = port({ clear: failing(failure) })
    expect(await fixture().run('clear', {}, loops)).toBe(line)
  })

  it.each<[LoopsFailure, string]>([
    [
      { kind: 'refused', reason: 'unknown-name' },
      'refused reason=no loop definition named planner for this user; list gives the ones there are',
    ],
    [
      { kind: 'refused', reason: 'disabled' },
      'refused reason=the loop definition planner is disabled',
    ],
    [
      { kind: 'unfit', missing: 'the definition references no tool named Shell' },
      'refused reason=the loop planner does not fit the Agent definition of this session: the definition references no tool named Shell',
    ],
    [
      { kind: 'not-permitted' },
      'not-permitted reason=this call cannot read or change the loop of its session',
    ],
    [{ kind: 'unavailable', diagnostic: 'assets' }, 'unavailable reason=assets'],
    [
      { kind: 'unknown' },
      'unknown reason=the change was sent and whether it landed is not known; current tells',
    ],
  ])('says a use that does not select in one line: %j', async (failure, line) => {
    const { loops } = port({ use: failing(failure) })
    expect(await fixture().run('use', { name: 'planner' }, loops)).toBe(line)
  })

  it('gives what use and clear did as data, whether they changed the selection or not (C107)', async () => {
    const test = fixture()
    const { mocks, loops } = port()
    const data = async (command: string, params: unknown) =>
      (await test.answer(command, params, loops)).data
    expect(await data('use', { name: 'planner' })).toEqual(
      json({ outcome: 'selected', loop: 'planner' }),
    )
    mocks.use.mockResolvedValueOnce({ ok: 'unchanged' })
    expect(await data('use', { name: 'planner' })).toEqual(
      json({ outcome: 'unchanged', loop: 'planner' }),
    )
    expect(await data('clear', {})).toEqual(json({ outcome: 'cleared', loop: null }))
    mocks.clear.mockResolvedValueOnce({ ok: 'unchanged' })
    expect(await data('clear', {})).toEqual(json({ outcome: 'unchanged', loop: null }))
    expect((await test.answer('current', {}, loops)).data).toBeNull()
  })

  it.each<[LoopsFailure, string | null]>([
    [{ kind: 'refused', reason: 'unknown-name' }, 'unknown-name'],
    [{ kind: 'refused', reason: 'disabled' }, 'disabled'],
    [
      { kind: 'unfit', missing: 'the definition references no tool named Shell' },
      'the definition references no tool named Shell',
    ],
    [{ kind: 'not-permitted' }, null],
    [{ kind: 'unavailable', diagnostic: 'assets' }, 'assets'],
    [{ kind: 'unknown' }, null],
  ])(
    'gives a use or clear that did not change as data with its detail: %j',
    async (failure, detail) => {
      const { loops } = port({ use: failing(failure), clear: failing(failure) })
      const test = fixture()
      const outcome = failure.kind
      expect((await test.answer('use', { name: 'planner' }, loops)).data).toEqual(
        json({ outcome, loop: 'planner', detail }),
      )
      expect((await test.answer('clear', {}, loops)).data).toEqual(
        json({ outcome, loop: null, detail }),
      )
    },
  )

  it('gives unavailable as data when the port is not attached', async () => {
    expect((await fixture().answer('use', { name: 'planner' })).data).toEqual(
      json({
        outcome: 'unavailable',
        loop: 'planner',
        detail: 'the loops are not attached to this call',
      }),
    )
  })

  it('says unavailable without the port, and detaches the port when the call finishes', async () => {
    const test = fixture()
    expect(await test.run('list', {})).toBe(
      'unavailable reason=the loops are not attached to this call',
    )
    const base = scope()
    const attached = attachLoops(base, port().loops)
    expect(loopsOf(attached.context)).toBeDefined()
    await attached.finish({ kind: 'completed' } as never)
    expect(loopsOf(attached.context)).toBeUndefined()
  })
})
