import { describe, expect, it } from 'vitest'
import { LOOP_DEFINITION_CATALOG, parseLoopGraph } from '@omne-harness/agent-contract'
import { NAMED_CALL_PARAMETERS } from '@omne-harness/model-contract'
import { at, conversing, fanning, problemsOf } from './loop-graph-samples.ts'

describe('what the check refuses in the shape of a graph', () => {
  it('finds nothing wrong with the samples', () => {
    expect(problemsOf(conversing())).toEqual([])
    expect(problemsOf(fanning())).toEqual([])
  })

  it('refuses what is not plain data', () => {
    expect(problemsOf('take')).toEqual([at('malformed', null)])
    expect(problemsOf({ ...conversing(), run: () => 1 })).toEqual([at('malformed', null)])
  })

  it('refuses a region with a field it does not read', () => {
    expect(problemsOf({ ...conversing(), name: 'default' })).toEqual([at('malformed', null)])
  })

  it('refuses a start that is no node', () => {
    expect(problemsOf({ ...conversing(), start: 'begin' })).toContainEqual(
      at('unknown-start', null),
    )
  })

  it('refuses a node name that is not letters, digits, _ and -', () => {
    const graph = conversing()
    graph['nodes']['a/b'] = { kind: 'fail', reason: "'x'" }

    expect(problemsOf(graph)).toContainEqual(at('invalid-name', 'a/b'))
  })

  it('refuses a variable named like what an expression reads from its place', () => {
    for (const name of ['answer', 'item', 'index', '9lives'])
      expect(problemsOf({ ...conversing(), vars: { [name]: null } })).toContainEqual(
        at('invalid-name', null),
      )
  })

  it('refuses a kind the catalog does not have', () => {
    const graph = conversing()
    graph['nodes']['fail'] = { kind: 'sleep', exits: {} }

    expect(problemsOf(graph)).toEqual([at('unknown-kind', 'fail')])
  })

  it('refuses return and raise in the top region', () => {
    const graph = conversing()
    graph['nodes']['fail'] = { kind: 'raise', reason: "'x'" }

    expect(problemsOf(graph)).toEqual([at('misplaced-kind', 'fail')])
  })

  it('refuses in a sub-region a kind the catalog keeps to the top', () => {
    const graph = fanning()
    graph['nodes']['each']['body']['nodes']['bad'] = { kind: 'fail', reason: "'x'" }

    expect(problemsOf(graph)).toEqual([at('misplaced-kind', 'bad', null, ['each'])])
  })

  it('keeps compaction to the top, where one node goes at a time: a session never hands its work on while a node waits', () => {
    const graph = fanning()
    const exits = { done: { to: 'fail' } }
    graph['nodes']['each']['body']['nodes']['compacts'] = { kind: 'compact', exits }

    expect(problemsOf(graph)).toContainEqual(at('misplaced-kind', 'compacts', null, ['each']))
  })

  it('refuses a node without the exit of one of its outcomes', () => {
    const graph = conversing()
    delete graph['nodes']['model']['exits']['lost']

    expect(problemsOf(graph)).toEqual([at('missing-exit', 'model', 'lost')])
  })

  it('asks every graph to say where a truncated reply of its model node goes', () => {
    const graph = conversing()
    delete graph['nodes']['model']['exits']['truncated']

    expect(problemsOf(graph)).toEqual([at('missing-exit', 'model', 'truncated')])
  })

  it('refuses an exit for an outcome the node does not have', () => {
    const graph = conversing()
    graph['nodes']['take']['exits']['nobody'] = { to: 'fail' }

    expect(problemsOf(graph)).toEqual([at('extra-exit', 'take', 'nobody')])
  })

  it('gives a node the outcomes of the variant its literals make it', () => {
    const graph = conversing()
    graph['nodes']['take']['wait'] = true
    expect(problemsOf(graph)).toEqual([at('missing-exit', 'take', 'nobody')])

    graph['nodes']['fail']['vetoable'] = true
    graph['nodes']['take']['exits']['nobody'] = { to: 'fail' }
    expect(problemsOf(graph)).toEqual([at('missing-exit', 'fail', 'vetoed')])
  })

  it('gives a map the outcomes of its join', () => {
    const graph = fanning()
    graph['nodes']['each']['join'] = 'first'

    expect(problemsOf(graph)).toEqual([
      at('missing-exit', 'each', 'won'),
      at('missing-exit', 'each', 'none'),
      at('extra-exit', 'each', 'done'),
    ])
  })

  it('refuses a table that does not end with the route for the rest', () => {
    const graph = conversing()
    graph['nodes']['model']['exits']['reply'].pop()
    expect(problemsOf(graph)).toContainEqual(at('invalid-table', 'model', 'reply'))

    graph['nodes']['model']['exits']['reply'] = []
    expect(problemsOf(graph)).toContainEqual(at('invalid-table', 'model', 'reply'))
  })

  it('refuses a table whose only route without a condition is not the last', () => {
    const graph = conversing()
    graph['nodes']['model']['exits']['reply'] = [
      { to: 'finish' },
      { when: 'size(answer.actions) > 0', to: 'act' },
    ]

    expect(problemsOf(graph)).toEqual([at('invalid-table', 'model', 'reply')])
  })

  it('refuses a route without a condition before the last of a table', () => {
    const graph = conversing()
    delete graph['nodes']['model']['exits']['reply'][0]['when']

    expect(problemsOf(graph)).toContainEqual(at('invalid-table', 'model', 'reply'))
  })

  it('refuses a condition on a route that stands alone', () => {
    const graph = conversing()
    graph['nodes']['act']['exits']['done']['when'] = 'true'

    expect(problemsOf(graph)).toEqual([at('invalid-table', 'act', 'done')])
  })

  it('refuses a route that is not a mapping of to, when, set and back', () => {
    const graph = conversing()
    graph['nodes']['act']['exits']['done'] = 'take'
    expect(problemsOf(graph)).toContainEqual(at('malformed', 'act', 'done'))

    graph['nodes']['act']['exits']['done'] = { else: 'take', back: 'budget' }
    expect(problemsOf(graph)).toContainEqual(at('malformed', 'act', 'done'))
  })

  it('refuses a bound that is neither the budget nor a positive count with where to go after it', () => {
    for (const back of [
      { max: 0, exhausted: 'fail' },
      { max: 1.5, exhausted: 'fail' },
      { max: 2 },
      'forever',
    ])
      expect(
        problemsOf({
          ...conversing(),
          nodes: {
            ...conversing()['nodes'],
            act: { kind: 'act', actions: '[]', exits: { done: { to: 'take', back } } },
          },
        }),
      ).toEqual([at('invalid-bound', 'act', 'done')])
  })

  it('refuses a field the catalog does not give the kind', () => {
    const graph = conversing()
    graph['nodes']['model']['wait'] = true

    expect(problemsOf(graph)).toEqual([at('unknown-field', 'model')])
  })

  it('lets a model node name its model by an expression, and refuses one that is not text (C207)', () => {
    const graph = conversing()
    graph['nodes']['model']['model'] = "'m-' + '2'"
    expect(problemsOf(graph)).toEqual([])
    graph['nodes']['model']['model'] = 7
    expect(problemsOf(graph)).toEqual([at('invalid-field', 'model')])
  })

  it('refuses a node without a field its kind requires', () => {
    const graph = conversing()
    delete graph['nodes']['act']['actions']

    expect(problemsOf(graph)).toEqual([at('missing-field', 'act')])
  })

  it('refuses a literal the field does not accept, and an expression that is not text', () => {
    const graph = conversing()
    graph['nodes']['take']['wait'] = 'person'
    graph['nodes']['act']['actions'] = ['a1']

    expect(problemsOf(graph)).toEqual([at('invalid-field', 'take'), at('invalid-field', 'act')])
  })

  describe('the nodes that read the runtime context or a medium (C215)', () => {
    const placed = (node: Record<string, unknown>) => {
      const graph = fanning()
      graph['nodes']['each']['body']['nodes']['read'] = node
      return problemsOf(graph)
    }
    const ended = ['refused', 'unavailable', 'failed', 'blocked']
    const exits = (...outcomes: string[]) =>
      Object.fromEntries(
        outcomes.map(outcome => [outcome, { to: ended.includes(outcome) ? 'bad' : 'ok' }]),
      )
    const wrong = (code: string) => at(code, 'read', null, ['each'])
    const REF =
      '{"storage": "s", "key": "k", "mediaType": "text/plain", "bytes": "1", "digest": "d"}'

    it('runtime_context reads the blocks an expression names and leaves by read, refused or unavailable', () => {
      const node = { kind: 'runtime_context', blocks: '["session.modes"]' }
      expect(placed({ ...node, exits: exits('read', 'refused', 'unavailable') })).toEqual([])
      expect(
        placed({ kind: 'runtime_context', exits: exits('read', 'refused', 'unavailable') }),
      ).toEqual([wrong('missing-field')])
    })

    it('media takes a reference from the data and a literal of what to read, and leaves by result, failed or blocked', () => {
      const node = {
        kind: 'media',
        ref: REF,
        as: 'text',
        exits: exits('result', 'failed', 'blocked'),
      }
      expect(placed(node)).toEqual([])
      expect(placed({ ...node, as: 'original' })).toEqual([])
      expect(placed({ ...node, as: 'pdf' })).toEqual([wrong('invalid-field')])
    })
  })

  describe('the nodes of a live call (C216)', () => {
    const placed = (node: Record<string, unknown>) => {
      const graph = fanning()
      graph['nodes']['each']['body']['nodes']['read'] = node
      return problemsOf(graph)
    }
    const ended = ['failed', 'blocked', 'refused', 'unavailable']
    const exits = (...outcomes: string[]) =>
      Object.fromEntries(
        outcomes.map(outcome => [outcome, { to: ended.includes(outcome) ? 'bad' : 'ok' }]),
      )
    const wrong = (code: string) => at(code, 'read', null, ['each'])

    it('live_open opens a call of a live model by its name with instructions, and leaves by opened, failed or blocked', () => {
      const opening = exits('opened', 'failed', 'blocked')
      const node = { kind: 'live_open', model: "'v-1'", instructions: "'be brief'", exits: opening }
      expect(placed(node)).toEqual([])
      expect(placed({ ...node, history: '[]', voice: "'alloy'" })).toEqual([])
      expect(placed({ kind: 'live_open', model: "'v-1'", exits: opening })).toEqual([
        wrong('missing-field'),
      ])
    })

    it('live_open opens on the conversation or on a history, never both, and may leave the model and media to the data', () => {
      const opening = exits('opened', 'failed', 'blocked')
      const node = { kind: 'live_open', instructions: "'be brief'", exits: opening }
      expect(placed({ ...node, conversation: true })).toEqual([])
      expect(placed({ ...node, conversation: true, media: 'item' })).toEqual([])
      expect(placed(node)).toEqual([])
      expect(placed({ ...node, conversation: true, history: '[]' })).toEqual([
        wrong('invalid-field'),
      ])
      expect(placed({ ...node, conversation: false })).toEqual([wrong('invalid-field')])
      expect(placed({ ...node, conversation: 'yes' })).toEqual([wrong('invalid-field')])
      expect(placed({ ...node, media: 7 })).toEqual([wrong('invalid-field')])
      expect(placed({ ...node, conversation: true, asks: "[{'name': 'end_call'}]" })).toEqual([])
      expect(placed({ ...node, asks: 7 })).toEqual([wrong('invalid-field')])
      const graph = fanning()
      graph['nodes']['each']['body']['nodes']['read'] = {
        ...node,
        conversation: true,
        history: '[]',
      }
      const parsed = parseLoopGraph(graph, LOOP_DEFINITION_CATALOG)
      expect('failure' in parsed ? parsed.failure.map(each => each.reason) : []).toEqual([
        'live_open: write one of conversation and history, not both',
      ])
    })

    it('live_say says words to a call in one of three uses, and leaves by taken, seen, refused or unavailable', () => {
      const saying = exits('taken', 'seen', 'refused', 'unavailable')
      const node = { kind: 'live_say', call: "'c-1'", use: 'speak', content: "'hi'", exits: saying }
      expect(placed(node)).toEqual([])
      expect(placed({ ...node, use: 'context', about: "'d-1'" })).toEqual([])
      expect(placed({ ...node, use: 'shout' })).toEqual([wrong('invalid-field')])
    })

    it('live_end asks a call to end, and leaves by requested, settled or unavailable', () => {
      const ending = exits('requested', 'settled', 'unavailable')
      expect(placed({ kind: 'live_end', call: "'c-1'", exits: ending })).toEqual([])
      expect(placed({ kind: 'live_end', exits: ending })).toEqual([wrong('missing-field')])
    })
  })

  describe('the nodes that call a model by its name (C207)', () => {
    const placed = (node: Record<string, unknown>) => {
      const graph = fanning()
      graph['nodes']['each']['body']['nodes']['read'] = node
      return problemsOf(graph)
    }
    const leave = { to: 'ok' }
    const ended = ['failed', 'blocked']
    const exits = (...outcomes: string[]) =>
      Object.fromEntries(
        outcomes.map(outcome => [outcome, ended.includes(outcome) ? { to: 'bad' } : leave]),
      )
    const wrong = (code: string, exit: string | null = null) => at(code, 'read', exit, ['each'])

    it('chat, generate, embed and rerank take what Model lets a caller set by name, every parameter and under its own name', () => {
      for (const call of ['chat', 'generate', 'embed', 'rerank'] as const) {
        const { shape } = NAMED_CALL_PARAMETERS[call]
        expect(Object.keys(LOOP_DEFINITION_CATALOG[call].fields)).toEqual(Object.keys(shape))
      }
    })

    it('chat takes a model and a prompt from the data, wherever it stands, and leaves by reply, failed or blocked', () => {
      const chat = { kind: 'chat', model: "'m-1'", prompt: "'line ' + string(item)" }
      expect(placed({ ...chat, exits: exits('reply', 'failed', 'blocked') })).toEqual([])
      const more = {
        system: "'be brief'",
        media: '[]',
        maxOutputTokens: '64',
        reasoningEffort: "'low'",
        opening: "{'text': 'shared'}",
      }
      expect(placed({ ...chat, ...more, exits: exits('reply', 'failed', 'blocked') })).toEqual([])
      expect(
        placed({ kind: 'chat', model: "'m-1'", exits: exits('reply', 'failed', 'blocked') }),
      ).toEqual([wrong('missing-field')])
      expect(placed({ ...chat, exits: exits('reply', 'failed') })).toEqual([
        wrong('missing-exit', 'blocked'),
      ])
    })

    it('chat may write the schema its reply is held to: an output schema of the subset the models take, written in the graph', () => {
      const chat = { kind: 'chat', model: "'m-1'", prompt: "'who'" }
      const output = {
        type: 'object',
        properties: { city: { type: 'string' } },
        required: ['city'],
        additionalProperties: false,
      }
      const all = exits('reply', 'failed', 'blocked')
      expect(placed({ ...chat, output, exits: all })).toEqual([])
      for (const bad of [{ ...output, additionalProperties: true }, { type: 'string' }, 'a schema'])
        expect(placed({ ...chat, output: bad, exits: all })).toContainEqual(wrong('invalid-field'))
    })

    it('says why an output schema is not of the subset, in the words of the shared reading of it', () => {
      const graph = fanning()
      graph['nodes']['each']['body']['nodes']['read'] = {
        kind: 'chat',
        model: "'m-1'",
        prompt: "'who'",
        output: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] },
        exits: exits('reply', 'failed', 'blocked'),
      }
      const parsed = parseLoopGraph(graph, LOOP_DEFINITION_CATALOG)
      const reasons = 'failure' in parsed ? parsed.failure.map(problem => problem.reason) : []
      expect(reasons).toContainEqual(expect.stringContaining('additionalProperties is not false'))
    })

    it('generate takes a model and its parameters, and leaves by made, failed or blocked', () => {
      const generate = { kind: 'generate', model: "'g-1'", parameters: "{'prompt': 'a cat'}" }
      expect(placed({ ...generate, exits: exits('made', 'failed', 'blocked') })).toEqual([])
      expect(placed({ ...generate, exits: exits('made', 'failed', 'blocked', 'reply') })).toEqual([
        wrong('extra-exit', 'reply'),
      ])
    })

    it('embed leaves by placed and rerank by ranked, or by failed or blocked, and each needs what it reads', () => {
      const embed = { kind: 'embed', model: "'e-1'", items: "['a', 'b']" }
      const rerank = { kind: 'rerank', model: "'r-1'", query: "'q'", documents: "['a', 'b']" }
      const ends = ['failed', 'blocked']
      expect(placed({ ...embed, purpose: "'document'", exits: exits('placed', ...ends) })).toEqual(
        [],
      )
      expect(placed({ ...rerank, top: '1', exits: exits('ranked', ...ends) })).toEqual([])
      const { items: _items, ...bare } = embed
      expect(placed({ ...bare, exits: exits('placed', ...ends) })).not.toEqual([])
      const { query: _query, ...unasked } = rerank
      expect(placed({ ...unasked, exits: exits('ranked', ...ends) })).not.toEqual([])
      expect(placed({ ...rerank, exits: exits('placed', ...ends) })).not.toEqual([])
    })

    const decide = {
      kind: 'decide',
      model: "'d-1'",
      state: "{'line': item}",
      instructions: "'Is the line worth keeping?'",
      options: { keep: 'the line is worth keeping', drop: null },
    }
    it('decide asks with the instructions it writes: a decide without them is refused', () => {
      const { instructions: _stem, ...stemless } = decide
      const all = exits('keep', 'drop', 'refused', 'failed', 'blocked')
      expect(placed({ ...stemless, exits: all })).toEqual([wrong('missing-field')])
    })
    it('decide has one outcome for each option it writes, beside refused, failed and blocked', () => {
      const all = exits('keep', 'drop', 'refused', 'failed', 'blocked')
      expect(placed({ ...decide, exits: all })).toEqual([])
      const { drop: _none, ...withoutDrop } = all
      expect(placed({ ...decide, exits: withoutDrop })).toEqual([wrong('missing-exit', 'drop')])
      expect(placed({ ...decide, exits: { ...all, maybe: leave } })).toEqual([
        wrong('extra-exit', 'maybe'),
      ])
      const three = { ...decide.options, hold: null }
      expect(placed({ ...decide, options: three, exits: { ...all, hold: leave } })).toEqual([])
    })

    it('refuses options that are not written in the graph as at least two names, each a criterion or none, none of them an outcome every decide has', () => {
      const all = exits('keep', 'drop', 'refused', 'failed', 'blocked')
      const { options: _written, ...unwritten } = decide
      expect(placed({ ...unwritten, exits: all })).toEqual([wrong('missing-field')])
      for (const options of [
        { keep: null },
        { keep: null, 'Not A Name': null },
        { keep: null, 'drop it': null },
        { keep: null, failed: null },
        { keep: 7, drop: null },
        ['keep', 'drop'],
        'keep or drop',
      ])
        expect(placed({ ...decide, options, exits: all })).toContainEqual(wrong('invalid-field'))
    })

    it('lets decide omit model, name its choice question and attach further questions unless a check collides with the choice question', () => {
      const all = exits('keep', 'drop', 'refused', 'failed', 'blocked')
      const { model: _model, ...opportunistic } = decide
      expect(placed({ ...opportunistic, exits: all })).toEqual([])
      expect(
        placed({
          ...opportunistic,
          name: 'exchange',
          questions: { hang_now: { type: 'noul', instructions: 'True when both sides closed.' } },
          exits: all,
        }),
      ).toEqual([])
      for (const bad of [
        { ...opportunistic, model: 7 },
        { ...opportunistic, name: 'Not-Valid' },
        { ...opportunistic, questions: {} },
        { ...opportunistic, questions: { hang_now: { type: 'maybe' } } },
        { ...opportunistic, questions: { '': { type: 'noul' } } },
        { ...opportunistic, questions: { choice: { type: 'noul' } } },
        {
          ...opportunistic,
          name: 'exchange',
          questions: { exchange: { type: 'noul' } },
        },
      ])
        expect(placed({ ...bad, exits: all })).toContainEqual(wrong('invalid-field'))
    })
  })

  describe('the select_loop node (C107)', () => {
    const placed = (node: Record<string, unknown>) => {
      const graph = fanning()
      graph['nodes']['each']['body']['nodes']['read'] = node
      return problemsOf(graph)
    }
    const ends = ['selected', 'refused', 'blocked', 'unavailable', 'unknown']
    const exits = Object.fromEntries(
      ends.map(end => [end, { to: end === 'selected' ? 'ok' : 'bad' }]),
    )

    it('names a loop or null, and leaves by selected, refused, blocked, unavailable or unknown', () => {
      expect(placed({ kind: 'select_loop', loop: "'planner'", exits })).toEqual([])
      expect(placed({ kind: 'select_loop', loop: 'null', exits })).toEqual([])
      expect(placed({ kind: 'select_loop', exits })).toEqual([
        at('missing-field', 'read', null, ['each']),
      ])
      const { unknown: _unknown, ...fewer } = exits
      expect(placed({ kind: 'select_loop', loop: "'planner'", exits: fewer })).toEqual([
        at('missing-exit', 'read', 'unknown', ['each']),
      ])
    })
  })

  describe('the agent node (C208)', () => {
    const placed = (node: Record<string, unknown>) => {
      const graph = fanning()
      graph['nodes']['each']['body']['nodes']['read'] = node
      return problemsOf(graph)
    }
    const exits = {
      report: { to: 'ok' },
      failed: { to: 'bad' },
      withdrawn: { to: 'bad' },
      blocked: { to: 'bad' },
    }
    const wrong = (code: string, exit: string | null = null) => at(code, 'read', exit, ['each'])

    it('takes the definition and the instruction from the data, may name a loop and write a report shape, and leaves by report, failed, withdrawn or blocked', () => {
      const agent = { kind: 'agent', agent: "'coder'", instruction: "'fix ' + string(item)" }
      expect(placed({ ...agent, exits })).toEqual([])
      const shape = {
        type: 'object',
        properties: { n: { type: 'integer' } },
        required: ['n'],
        additionalProperties: false,
      }
      const more = { loop: "'plan-act'", expectation: "'a diff'", shape }
      expect(placed({ ...agent, ...more, exits })).toEqual([])
      expect(placed({ ...agent, shape: { type: 'string' }, exits })).toEqual([
        wrong('invalid-field'),
      ])
      expect(placed({ kind: 'agent', agent: "'coder'", exits })).toEqual([wrong('missing-field')])
      const { withdrawn: _withdrawn, ...fewer } = exits
      expect(placed({ ...agent, exits: fewer })).toEqual([wrong('missing-exit', 'withdrawn')])
    })

    it('spawns without a definition, may name a model and an effort, and needs the definition when it delegates (C106)', () => {
      const instruction = "'fix it'"
      const chosen = { model: "'fast'", effort: "'high'" }
      expect(placed({ kind: 'agent', mode: 'spawn', instruction, ...chosen, exits })).toEqual([])
      expect(
        placed({ kind: 'agent', mode: 'spawn', agent: "'coder'", instruction, exits }),
      ).toEqual([])
      expect(
        placed({ kind: 'agent', mode: 'delegate', agent: "'coder'", instruction, exits }),
      ).toEqual([])
      const missing = at('missing-field', 'read', null, ['each'])
      expect(placed({ kind: 'agent', mode: 'delegate', instruction, exits })).toEqual([missing])
      expect(placed({ kind: 'agent', instruction, exits })).toEqual([missing])
      const graph = fanning()
      graph['nodes']['each']['body']['nodes']['read'] = { kind: 'agent', instruction, exits }
      const parsed = parseLoopGraph(graph, LOOP_DEFINITION_CATALOG)
      expect('failure' in parsed && parsed.failure.map(problem => problem.reason)).toEqual([
        'agent: agent is required unless mode is spawn',
      ])
      const copied = { kind: 'agent', agent: "'coder'", instruction, exits }
      expect(placed({ ...copied, isolated: true, name: 'item' })).toEqual([])
      expect(placed({ ...copied, isolated: false })).toEqual([])
      expect(placed({ ...copied, isolated: true })).toEqual([missing])
      expect(placed({ ...copied, isolated: 'yes', name: 'item' })).toEqual([wrong('invalid-field')])
      expect(placed({ kind: 'agent', mode: 'fork', instruction, exits })).toEqual([
        wrong('invalid-field'),
      ])
    })
  })

  it('takes the program of a code node as the text written in the graph, and its input as an expression (C206)', () => {
    const coded = (node: Record<string, unknown>) => {
      const graph = fanning()
      const read = graph['nodes']['each']['body']['nodes']['read']
      graph['nodes']['each']['body']['nodes']['read'] = {
        kind: 'code',
        exits: read['exits'],
        ...node,
      }
      return problemsOf(graph)
    }
    expect(coded({ program: 'return input.line * 2', input: "{'line': item}" })).toEqual([])
    // The program is never worked out: text that would read a name as an expression is the program.
    expect(coded({ program: 'item' })).toEqual([])
    expect(coded({})).toEqual([at('missing-field', 'read', null, ['each'])])
    for (const program of [7, '', { text: 'return 1' }, ['return 1']])
      expect(coded({ program })).toEqual([at('invalid-field', 'read', null, ['each'])])
    expect(coded({ program: 'return 1', input: { line: 1 } })).toEqual([
      at('invalid-field', 'read', null, ['each']),
    ])
  })

  it('refuses a map without what it runs over, with a join it does not know, or a limit that is no positive count', () => {
    const missing = fanning()
    delete missing['nodes']['each']['over']
    expect(problemsOf(missing)).toContainEqual(at('missing-field', 'each'))

    const joined = fanning()
    joined['nodes']['each']['join'] = 'race'
    expect(problemsOf(joined)).toContainEqual(at('invalid-field', 'each'))

    const limited = fanning()
    limited['nodes']['each']['limit'] = 0
    expect(problemsOf(limited)).toContainEqual(at('invalid-field', 'each'))
  })

  it('says in words what is wrong and where', () => {
    const graph = conversing()
    delete graph['nodes']['model']['exits']['lost']
    const parsed = parseLoopGraph(graph, LOOP_DEFINITION_CATALOG)

    expect('failure' in parsed && parsed.failure[0]?.reason).toBe(
      'there is no exit for "lost"; model\'s outcomes are reply, truncated, interrupted, no_reply, not_taken, rejected, needs_compaction, lost, blocked',
    )
  })
})

describe('what the check refuses in the shape of a part', () => {
  const withNode = (name: string, node: unknown) => {
    const graph = conversing()
    graph['nodes'][name] = node
    return graph
  }
  const withRoute = (route: unknown) =>
    withNode('act', { kind: 'act', actions: '[]', exits: { done: route } })

  it('refuses a region whose start is no text, whose nodes are no mapping, or whose variables are none', () => {
    expect(problemsOf({ ...conversing(), start: 1 })).toEqual([at('malformed', null)])
    expect(problemsOf({ ...conversing(), nodes: ['take'] })).toEqual([at('malformed', null)])
    expect(problemsOf({ ...conversing(), vars: ['progression'] })).toEqual([at('malformed', null)])
  })

  it('refuses a variable name with anything after its letters, digits and _', () => {
    expect(problemsOf({ ...conversing(), vars: { 'a-b': null } })).toContainEqual(
      at('invalid-name', null),
    )
  })

  it('refuses a node that is no mapping or has no kind', () => {
    expect(problemsOf(withNode('spare', 'fail'))).toEqual([at('malformed', 'spare')])
    expect(problemsOf(withNode('spare', { reason: "'x'" }))).toEqual([at('malformed', 'spare')])
  })

  it('refuses exits that are no mapping', () => {
    expect(problemsOf(withNode('act', { kind: 'act', actions: '[]', exits: 'take' }))).toEqual([
      at('invalid-field', 'act'),
    ])
  })

  it('refuses a route whose to or when is no text, or whose set does not map variables to text', () => {
    for (const route of [
      { to: 1 },
      { to: 'take', back: 'budget', when: true },
      { to: 'take', back: 'budget', set: 'reply' },
      { to: 'take', back: 'budget', set: { reply: 1 } },
    ])
      expect(problemsOf(withRoute(route))).toEqual([at('malformed', 'act', 'done')])
  })

  it('refuses a bound with a field it does not read', () => {
    expect(
      problemsOf(withRoute({ to: 'take', back: { max: 2, exhausted: 'fail', after: 'fail' } })),
    ).toEqual([at('invalid-bound', 'act', 'done')])
  })

  it('refuses a field a choice, a return or a raise does not have, and a value that is no text', () => {
    expect(
      problemsOf(
        withNode('act', { kind: 'choice', over: '[]', exits: { evaluated: { to: 'fail' } } }),
      ),
    ).toEqual([at('unknown-field', 'act')])

    const graph = fanning()
    graph['nodes']['each']['body']['nodes']['ok'] = { kind: 'return', value: 1 }
    graph['nodes']['each']['body']['nodes']['bad'] = { kind: 'raise', reason: "'x'", value: "'y'" }
    expect(problemsOf(graph)).toEqual([
      at('invalid-field', 'ok', null, ['each']),
      at('unknown-field', 'bad', null, ['each']),
    ])
  })

  it('refuses a map without a body or without its exit', () => {
    const bodiless = fanning()
    delete bodiless['nodes']['each']['body']
    expect(problemsOf(bodiless)).toEqual([at('missing-field', 'each')])

    const exitless = fanning()
    delete exitless['nodes']['each']['exits']
    expect(problemsOf(exitless)).toEqual([at('missing-exit', 'each', 'done')])
  })

  it('refuses a graph nested past the limits of one', () => {
    let deep: unknown = "'x'"
    for (let depth = 0; depth < 80; depth += 1) deep = [deep]

    expect(problemsOf({ ...conversing(), vars: { deep } })).toEqual([at('malformed', null)])
  })

  it('reports everything wrong with the parts, and leaves the rules of the whole for when they are right', () => {
    const graph = withNode('spare', { kind: 'fail', reason: "'x'" })
    delete graph['nodes']['model']['exits']['lost']
    graph['nodes']['act']['exits']['done']['to'] = 'nowhere'
    graph['nodes']['take']['wait'] = 'person'

    expect(problemsOf(graph)).toEqual([
      at('invalid-field', 'take'),
      at('missing-exit', 'model', 'lost'),
    ])
  })
})
