import { describe, expect, it } from 'vitest'
import {
  LOOP_DEFINITION_CATALOG,
  loopGraphGuide,
  parseLoopGraph,
  type LoopData,
} from '@omne-harness/agent-contract'
import {
  dispatchReportWait,
  reportWaitAnswer,
  reportWaitRequest,
} from '@omne-harness/dispatch-tool'
import { readJsonText, writeJsonText } from '@omne-harness/json-text'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import {
  commandArguments,
  commandGuide,
  deriveDefinition,
  judgeToolDefinition,
} from '@omne-harness/tool-contract/provider'
import {
  WORKFLOW_DEFINITION_RULES,
  WORKFLOW_NODE_CATALOG,
  createWorkflowAuthor,
  runExecutor,
  workflowToolModule,
} from '../src/index.ts'
import { attachAgents } from '../src/port.ts'
import { CONTEXT, dispatchOf, done, world } from './world.ts'

const json = (value: unknown) => {
  const read = readJsonText(JSON.stringify(value), {
    maxBytes: 262_144,
    maxDepth: 16,
    maxItems: 1024,
    maxMembers: 64,
    maxStringLength: 65_536,
    maxNumberLength: 32,
  })
  if (read.kind !== 'ok') throw new Error('json')
  return read.value
}

function author(maximum = 65_536) {
  const created = createWorkflowAuthor(json({ resultMaxBytes: maximum }))
  if ('failure' in created) throw new Error(JSON.stringify(created.failure))
  const read = readToolRegistration(created.ok)
  if (read?.kind !== 'commands') throw new Error('commands')
  const registration = read
  const definition = deriveDefinition(
    {
      asset: { name: 'DynamicWorkflow', adoption: workflowToolModule.executor },
      requiredCapabilities: [],
    },
    created.ok.facts,
  )
  if (definition.kind !== 'commands') throw new Error('commands')
  function decode(command: string, params: unknown, intent?: string) {
    const operation = registration.operations.find(([name]) => name === command)?.[1]
    const text = JSON.stringify({ command, ...(intent === undefined ? {} : { intent }), params })
    const cut = commandArguments(definition, command, {
      original: text,
      effective: text,
      complete: true,
    })
    if ('failure' in cut) return cut
    if (operation === undefined || operation.author.kind !== 'ordinary') throw new Error('ordinary')
    return operation.author.parameters.parse(cut.ok)
  }
  return { definition, registration, decode }
}

const GRAPH = {
  start: 'take',
  nodes: {
    take: { kind: 'take', exits: { taken: { to: 'end' } } },
    end: { kind: 'finish', reply: "'done'", exits: { vetoed: { to: 'end', back: 'budget' } } },
  },
}
const RUN = { command: 'run', params: { graph: GRAPH, input: 'the eight items' } } as const

describe('the DynamicWorkflow declaration (C310)', () => {
  it('is one wrapped declaration with help and run; run runs in the background under an intent, where there is room below the session', () => {
    const { definition, decode } = author()
    expect(judgeToolDefinition(definition)).toHaveProperty('ok')
    expect(definition.encoding).toBe('wrapped')
    expect(definition.commands.map(item => item.name)).toEqual(['help', 'run', 'stop'])
    const run = definition.commands.find(item => item.name === 'run')
    expect(run?.background).toEqual({ unless: [], start: 'launch' })
    expect((run as { conditions?: readonly string[] }).conditions).toEqual(['room-below'])
    const help = definition.commands.find(item => item.name === 'help')
    expect(help?.background).toBeUndefined()
    expect((help as { conditions?: readonly string[] }).conditions).toBeUndefined()
    expect(decode('run', RUN.params)).toHaveProperty('failure')
    expect(decode('run', RUN.params, 'sum up the eight items')).toEqual({ ok: RUN })
  })

  it('runs run on a checkpoint that waits for the report, and help as one call', () => {
    for (const [name, operation] of author().registration.operations) {
      if (operation.author.kind !== 'ordinary') throw new Error('ordinary')
      expect(operation.author.waits, name).toEqual(name === 'run' ? [dispatchReportWait] : [])
      expect(operation.segments === null, name).toBe(name !== 'run')
    }
  })

  it('is the same whatever the operator gives it to build with', () => {
    expect(JSON.stringify(author(64).definition)).toBe(JSON.stringify(author(1_000_000).definition))
  })

  it.each([
    ['a field run does not have', { ...RUN.params, agent: 'coding' }],
    ['no input', { graph: GRAPH }],
    ['a graph that is not an object', { graph: 'take', input: 'x' }],
  ])('refuses the params of run with %s, before anything is asked', (_name, params) => {
    expect(author().decode('run', params, 'sum up')).toHaveProperty('failure')
  })

  it('answers help through its command: the menu and the guide, or the usage of one command', async () => {
    const help = author().registration.operations.find(([name]) => name === 'help')?.[1]
    if (help?.author.kind !== 'ordinary') throw new Error('ordinary')
    const { executor } = help.author as unknown as {
      executor: { execute(args: unknown, environment: null, context: unknown): Promise<string> }
    }
    const all = await executor.execute({ command: 'help', params: {} }, null, {})
    expect(all.split('\n')[0]).toBe('done DynamicWorkflow help')
    expect(all).toContain('lists every place')
    const one = await executor.execute({ command: 'help', params: { name: 'run' } }, null, {})
    expect(one.split('\n')[0]).toBe('done DynamicWorkflow help run')
    expect(one).toContain('"input"')
    await expect(executor.execute(RUN, null, {})).rejects.toThrow(/checkpoint/u)
  })

  it('puts help behind the gate to read and run behind its own, both automatic; only help reads; no command is open to programs', () => {
    const { definition } = author()
    expect((definition.gates ?? []).map(gate => [gate.id, gate.default])).toEqual([
      ['read', 'auto'],
      ['run', 'auto'],
    ])
    expect(
      definition.commands.map(item => [
        item.name,
        item.release !== undefined && 'gate' in item.release ? item.release.gate : undefined,
        item.readOnly,
        item.program,
      ]),
    ).toEqual([
      ['help', 'read', true, { kind: 'closed' }],
      ['run', 'run', false, { kind: 'closed' }],
      ['stop', 'run', false, { kind: 'closed' }],
    ])
  })

  it('takes only resultMaxBytes, at least 64, and holds every result to it', () => {
    for (const construction of [{}, { resultMaxBytes: 63 }, { resultMaxBytes: 64, more: 1 }])
      expect(createWorkflowAuthor(json(construction))).toEqual({
        failure: {
          field: 'construction',
          reason: 'DynamicWorkflow takes only resultMaxBytes, at least 64',
        },
      })
    const operation = author(64).registration.operations[0]![1]
    if (operation.author.kind !== 'ordinary') throw new Error('ordinary')
    const check = (value: unknown) =>
      operation.author.output.check({ arguments: null as never, value } as never)
    expect(check('x'.repeat(64))).toEqual({ ok: 'x'.repeat(64) })
    expect(check('x'.repeat(65))).toEqual({
      failure: { reason: 'the result exceeds resultMaxBytes' },
    })
  })

  it('answers help with the guide to writing a graph from the nodes a workflow has, and what run does with it', () => {
    const { definition } = author()
    const guide = commandGuide(definition)
    expect(guide).toContain(loopGraphGuide(WORKFLOW_NODE_CATALOG).join('\n'))
    expect(guide).not.toContain('- model (')
    expect(guide).toContain('lists every place')
    expect(guide).toContain('or the name of a published workflow definition')
    expect(guide).toContain('an agent node or a workflow node needs two layers')
    expect(commandGuide(definition, 'run')).toContain('"input"')
  })
})

describe('the nodes a workflow has (C305)', () => {
  const graph = (nodes: Readonly<Record<string, unknown>>) =>
    ({ start: 'take', nodes: { ...GRAPH.nodes, ...nodes } }) as LoopData

  it('are those of a loop save model, act and compact, the extension points and the live calls', () => {
    expect(Object.keys(WORKFLOW_NODE_CATALOG)).toEqual([
      'take',
      'tool',
      'code',
      'runtime_context',
      'media',
      'chat',
      'decide',
      'generate',
      'agent',
      'workflow',
      'finish',
      'fail',
    ])
    expect(parseLoopGraph(graph({}), WORKFLOW_NODE_CATALOG)).toHaveProperty('ok')
  })

  it('have a workflow node that runs a workflow definition as one step, and waits for it (C309)', () => {
    const leave = { to: 'end' }
    const step = {
      kind: 'workflow',
      name: "'triage'",
      input: "'the items'",
      exits: { result: leave, failed: leave, withdrawn: leave, blocked: leave },
    }
    const take = { kind: 'take', exits: { taken: { to: 'step' } } }
    expect(parseLoopGraph(graph({ take, step }), WORKFLOW_NODE_CATALOG)).toHaveProperty('ok')
    const detached = {
      ...step,
      detach: true,
      exits: { backgrounded: leave, failed: leave, blocked: leave },
    }
    expect(parseLoopGraph(graph({ take, step: detached }), WORKFLOW_NODE_CATALOG)).toHaveProperty(
      'failure',
    )
    expect(parseLoopGraph(graph({ take, step: detached }), LOOP_DEFINITION_CATALOG)).toHaveProperty(
      'ok',
    )
  })

  it.each([
    [
      'a take that waits for a person',
      {
        take: { kind: 'take', wait: true, exits: { taken: { to: 'end' }, nobody: { to: 'end' } } },
      },
    ],
    [
      'a call it does not wait for',
      {
        take: { kind: 'take', exits: { taken: { to: 'read' } } },
        read: {
          kind: 'tool',
          name: "'Files'",
          detach: true,
          exits: { backgrounded: { to: 'end' }, failed: { to: 'end' }, blocked: { to: 'end' } },
        },
      },
    ],
    ['a finish without its reply', { end: { kind: 'finish', exits: GRAPH.nodes.end.exits } }],
    ['a model node', { end: { kind: 'model', exits: {} } }],
  ])('refuse %s, which a loop may have', (_name, nodes) => {
    expect(parseLoopGraph(graph(nodes), WORKFLOW_NODE_CATALOG)).toHaveProperty('failure')
  })

  it('refuse those only because a workflow has no such field: the whole catalog takes them', () => {
    const waits = {
      kind: 'take',
      wait: true,
      exits: { taken: { to: 'end' }, nobody: { to: 'end' } },
    }
    expect(parseLoopGraph(graph({ take: waits }), LOOP_DEFINITION_CATALOG)).toHaveProperty('ok')
  })

  it('leave the nodes a loop has as they were', () => {
    const { reply: _reply, ...silent } = GRAPH.nodes.end
    expect(parseLoopGraph(graph({ end: silent }), LOOP_DEFINITION_CATALOG)).toHaveProperty('ok')
  })
})

type World = ReturnType<typeof world>
function segment(w: World) {
  attachAgents({ context: w.context, limits: {}, finish: async () => undefined } as never, w.bound)
  return w.context as never
}

describe('run: the first segment', () => {
  it('asks for a workflow with the graph and the input under the reference of the call, and suspends on the report wait', async () => {
    const accepted = dispatchOf({ mode: 'workflow', agent: 'coding', loop: { graph: GRAPH } })
    const w = world({ dispatch: async () => done(accepted) })
    const first = await runExecutor.initial(RUN, null, segment(w))
    if (!('ok' in first) || first.ok.kind !== 'suspended') throw new Error(JSON.stringify(first))
    expect(first.ok.wait).toEqual({
      kind: 'ask',
      key: 'report',
      contract: dispatchReportWait,
      request: reportWaitRequest(accepted.id),
    })
    expect(first.ok.closedResult).toContain('The workflow stops with this call')
    expect(first.ok.closedResult).toContain('No outcome follows')
    expect(w.made('dispatch')).toEqual([
      [CONTEXT, { mode: 'workflow', graph: GRAPH, instruction: 'the eight items', call: 'call-1' }],
    ])
  })

  it('asks for a workflow definition by its name when run names one, and takes a graph or a name, one of the two (C309)', async () => {
    const named = { command: 'run', params: { name: 'triage', input: 'the eight items' } } as const
    const { decode } = author()
    expect(decode('run', named.params, 'triage the items')).toEqual({ ok: named })
    expect(decode('run', { input: 'x' }, 'run')).toHaveProperty('failure')
    expect(decode('run', { ...RUN.params, name: 'triage' }, 'run')).toHaveProperty('failure')
    const accepted = dispatchOf({ mode: 'workflow', agent: 'coding', loop: { graph: GRAPH } })
    const w = world({ dispatch: async () => done(accepted) })
    await runExecutor.initial(named, null, segment(w))
    expect(w.made('dispatch')).toEqual([
      [
        CONTEXT,
        { mode: 'workflow', definition: 'triage', instruction: 'the eight items', call: 'call-1' },
      ],
    ])
  })

  it.each([
    ['no-such-workflow', undefined, 'no workflow definition of that name'],
    ['input-unfit', 'the input is not JSON', 'the input is not JSON'],
  ])('fails with %s and what to do, and does not suspend', async (reason, detail, said) => {
    const refusal = { kind: 'refused', reason, ...(detail === undefined ? {} : { detail }) }
    const w = world({ dispatch: async () => refusal as never })
    const first = await runExecutor.initial(RUN, null, segment(w))
    expect(first).toMatchObject({
      failure: { kind: 'invalid', reason: expect.stringContaining(`${reason}: `) },
    })
    expect(JSON.stringify(first)).toContain(said)
  })

  it('fails with every place of a graph that does not check, and does not suspend (DP-13)', async () => {
    const detail = 'node "end": a finish says its reply\nnode "read": no tool named Shell'
    const w = world({
      dispatch: async () => ({ kind: 'refused', reason: 'graph-refused', detail }) as never,
    })
    const first = await runExecutor.initial(RUN, null, segment(w))
    expect(first).toEqual({
      failure: {
        kind: 'invalid',
        reason: `graph-refused: the graph does not check, or names what this session cannot use now; fix every place and run it again:\n${detail}`,
      },
    })
  })

  it('is unavailable as DynamicWorkflow run when the dispatch services are not attached to the call', async () => {
    const w = world()
    expect(await runExecutor.initial(RUN, null, w.context as never)).toEqual({
      failure: {
        kind: 'unavailable',
        operation: 'DynamicWorkflow.run',
        reason: 'the dispatch services are not attached to this call',
      },
    })
  })

  it('fails when there is no room below the session for the layers the graph needs (DP-09)', async () => {
    const w = world({ dispatch: async () => ({ kind: 'refused', reason: 'too-deep' }) as never })
    const first = await runExecutor.initial(RUN, null, segment(w))
    expect(first).toMatchObject({
      failure: { kind: 'unsupported', reason: expect.stringContaining('too-deep: ') },
    })
    expect(JSON.stringify(first)).toContain('an agent node or a workflow node needs two')
  })
})

describe('run: the segment after the wait (C307)', () => {
  const run = dispatchOf({ mode: 'workflow', agent: 'coding', loop: { graph: GRAPH } })
  const state = new TextEncoder().encode(JSON.stringify({ dispatch: run.id }))
  const resume = (outcome: Parameters<typeof reportWaitAnswer>[0]) =>
    runExecutor.resume(
      {
        checkpoint: state,
        response: { kind: 'answer', value: JSON.parse(writeJsonText(reportWaitAnswer(outcome))) },
      } as never,
      null,
      {} as never,
    )

  it('completes with the final reply of the run as the result of the call', async () => {
    const result = await resume({
      ...run,
      state: 'reported',
      report: { text: 'eight answers', origin: 'final-reply' },
    })
    if (!('ok' in result) || result.ok.kind !== 'completed') throw new Error(JSON.stringify(result))
    const [head, ...rest] = result.ok.value.split('\n')
    expect(head).toBe('done DynamicWorkflow run')
    expect(JSON.parse(rest.join('\n'))).toMatchObject({ dispatch: run.id, report: 'eight answers' })
  })

  it('fails saying it was interrupted, by whom, which nodes finished and which were stopped (C307)', async () => {
    const result = await resume({
      ...run,
      state: 'withdrawn',
      interrupted: { by: 'call-stopped', nodes: { done: ['take'], stopped: ['hold'] } },
    })
    expect(result).toMatchObject({
      failure: {
        reason: expect.stringContaining(
          'was interrupted by a stop of the call that started it. Nodes that finished: take. Nodes stopped: hold.',
        ),
      },
    })
  })

  it.each([
    ['dispatcher', 'the session that started it'],
    ['dispatcher-archived', 'the archive of the session that started it'],
    ['carrier', 'a cancel in its own session'],
    ['someone-new', 'someone-new'],
  ])('names who interrupted it (%s), and says none where no node is listed', async (by, said) => {
    const result = await resume({
      ...run,
      state: 'withdrawn',
      interrupted: { by: by as never, nodes: { done: ['take', 'sort'], stopped: [] } },
    })
    expect(result).toMatchObject({
      failure: {
        reason: expect.stringContaining(
          `was interrupted by ${said}. Nodes that finished: take, sort. Nodes stopped: none.`,
        ),
      },
    })
  })

  it('fails with the node the run stopped at', async () => {
    const detail = 'the run failed at node fan/read: no such file'
    const result = await resume({
      ...run,
      state: 'failed',
      failure: { cause: 'run-failed', detail },
    })
    expect(result).toMatchObject({ failure: { reason: expect.stringContaining(detail) } })
  })
})

describe('stop (C308)', () => {
  const workflow = dispatchOf({ mode: 'workflow', agent: 'coding', loop: { graph: GRAPH } })
  const stop = { command: 'stop', params: { dispatch: workflow.id } } as const
  const executorOf = () => {
    const operation = author().registration.operations.find(([name]) => name === 'stop')?.[1]
    if (operation?.author.kind !== 'ordinary') throw new Error('ordinary')
    return (
      operation.author as unknown as {
        executor: { execute(args: unknown, environment: null, context: unknown): Promise<string> }
      }
    ).executor
  }

  it('withdraws a workflow this session ran, as its dispatcher, and says that the stop is confirmed later', async () => {
    const w = world({
      show: async () => done(workflow),
      withdraw: async () => done({ ...workflow, state: 'withdrawn', stop: 'requested' }),
    })
    const said = await executorOf().execute(stop, null, segment(w))
    const [head, ...rest] = said.split('\n')
    expect(head).toBe('done DynamicWorkflow stop')
    expect(JSON.parse(rest.join('\n'))).toMatchObject({
      dispatch: workflow.id,
      state: 'withdrawn',
      stop: 'requested',
      note: expect.stringContaining('confirmed once every node has its end'),
    })
    expect(w.made('withdraw')).toEqual([[CONTEXT, workflow.id]])
  })

  it('on a workflow that was already stopped, says who stopped it and which nodes finished and which were stopped (C308)', async () => {
    const interrupted = {
      by: 'call-stopped',
      nodes: { done: ['take'], stopped: ['hold'] },
    } as const
    const ended = { ...workflow, state: 'withdrawn', stop: 'confirmed', interrupted } as const
    const w = world({ show: async () => done(workflow), withdraw: async () => done(ended, true) })
    const said = await executorOf().execute(stop, null, segment(w))
    expect(JSON.parse(said.split('\n').slice(1).join('\n'))).toMatchObject({
      state: 'withdrawn',
      stop: 'confirmed',
      recalled: true,
      interrupted,
    })
  })

  it('says nothing of an interruption while none stands', async () => {
    const w = world({ show: async () => done(workflow), withdraw: async () => done(workflow) })
    const said = await executorOf().execute(stop, null, segment(w))
    expect(JSON.parse(said.split('\n').slice(1).join('\n'))).not.toHaveProperty('interrupted')
  })

  it('asks for the withdrawal when the dispatch cannot be read first: the registry answers for it', async () => {
    const w = world({
      show: async () => ({ kind: 'unavailable' }) as never,
      withdraw: async () => done({ ...workflow, state: 'withdrawn', stop: 'requested' }),
    })
    const said = await executorOf().execute(stop, null, segment(w))
    expect(said.split('\n')[0]).toBe('done DynamicWorkflow stop')
    expect(w.made('withdraw')).toEqual([[CONTEXT, workflow.id]])
  })

  it('refuses a dispatch that is not a workflow, and withdraws nothing', async () => {
    const w = world({ show: async () => done(dispatchOf()) })
    await expect(executorOf().execute(stop, null, segment(w))).rejects.toThrow(
      'not-a-workflow: that dispatch is not a workflow: stop takes a workflow this session ran; withdraw other work with Agents',
    )
    expect(w.made('withdraw')).toEqual([])
  })

  it('is unavailable when the dispatch services are not attached to the call', async () => {
    await expect(executorOf().execute(stop, null, {})).rejects.toThrow(/not attached/u)
  })
})

describe('the rules Dispatch gives the workflow definition category (C309)', () => {
  it('are its own catalog of nodes, and the shapes it can hold an input and an outcome to', () => {
    expect(WORKFLOW_DEFINITION_RULES.catalog).toBe(WORKFLOW_NODE_CATALOG)
    const shape = { type: 'object', properties: {}, required: [], additionalProperties: false }
    expect(WORKFLOW_DEFINITION_RULES.shapeDefect(shape, 'input')).toBeNull()
    expect(WORKFLOW_DEFINITION_RULES.shapeDefect({ type: 'string' }, 'input')).toBe(
      'the input shape is not of type object',
    )
    expect(WORKFLOW_DEFINITION_RULES.shapeDefect({ type: 'string' }, 'outcome')).toBe(
      'the report shape is not of type object',
    )
  })

  describe('and that a graph takes its one input before it can finish', () => {
    const finish = (reply: string, vetoed = 'end') => ({
      kind: 'finish',
      reply,
      exits: { vetoed: { to: vetoed, back: 'budget' } },
    })
    const take = (to: string) => ({ kind: 'take', exits: { taken: { to } } })
    const defectsOf = (graph: object) => {
      const parsed = parseLoopGraph(graph, WORKFLOW_NODE_CATALOG)
      if (!('ok' in parsed)) throw new Error(JSON.stringify(parsed.failure))
      return WORKFLOW_DEFINITION_RULES.graphDefects(parsed.ok)
    }
    const UNTAKEN = (node: string) =>
      `node ${node}: the run can reach this finish before it takes its input, and a run that holds an input it did not take cannot finish; take the input with a take node first`

    it('refuses no graph that takes the input on its way to every finish, nor one that only fails', () => {
      expect(
        defectsOf({ start: 'take', vars: {}, nodes: { take: take('end'), end: finish("'ok'") } }),
      ).toEqual([])
      const fails = { kind: 'fail', reason: "'nothing to do'" }
      expect(defectsOf({ start: 'give_up', vars: {}, nodes: { give_up: fails } })).toEqual([])
    })

    it('names a finish the run can reach before any take, also through a map and a choice', () => {
      const computes = {
        start: 'sum',
        vars: { out: '' },
        nodes: {
          sum: {
            kind: 'map',
            over: '[1, 2]',
            join: 'settle',
            body: { start: 'one', nodes: { one: { kind: 'return', value: 'item' } } },
            exits: { done: { to: 'finish' } },
          },
          finish: finish('out', 'fail'),
          fail: { kind: 'fail', reason: "'vetoed'" },
        },
      }
      expect(defectsOf(computes)).toEqual([UNTAKEN('finish')])
      const either = {
        start: 'pick',
        vars: { read: true },
        nodes: {
          pick: {
            kind: 'choice',
            exits: { evaluated: [{ when: 'read', to: 'take' }, { to: 'end' }] },
          },
          take: take('read_end'),
          read_end: finish("'read'"),
          end: finish("'skipped'"),
        },
      }
      expect(defectsOf(either)).toEqual([UNTAKEN('end')])
    })
  })
})
