import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { LoopCall, LoopData } from '@omne-harness/agent-contract'
import { intentFault } from '@omne-harness/tool-contract/provider'
import { differs, isRecord, requestOf, type LoopRequest } from '../src/engine/loop-request.ts'

const call = (value: object) => value as LoopCall
const taken = call({ kind: 'taken' })
const pass = (point: string, object: LoopData) => call({ kind: 'pass', point, object })
const held = (kind: 'asked' | 'issued' | 'blocked', target: object, request: LoopData = null) =>
  call({ kind, target, request })
const model = { kind: 'model', action: 'a' }
const compact = { kind: 'compact', action: 'a' }
const tool = (name: string) => ({ kind: 'tool', tool: name, action: 'a' })
const act = { kind: 'act', actions: ['a', 'b'] }
const finish = (kind: 'complete' | 'fail') => ({ kind: 'finish', outcome: { kind } })

const TAKE: LoopRequest = { kind: 'take', wait: null, most: null }
const MODEL: LoopRequest = { kind: 'model', asked: {} }
const NAMED_MODEL: LoopRequest = { kind: 'model', asked: { model: 'm-2' } }
const WITHDRAW: LoopRequest = { kind: 'withdraw', of: 2 }
const withdrawal = (of: number) =>
  call({ kind: 'withdrawal', call: 4, of, fed: false, held: false })
const COMPACT: LoopRequest = { kind: 'compact' }
const ACT: LoopRequest = { kind: 'act', ids: ['a', 'b'] }
const READ: LoopRequest = { kind: 'tool', tool: 'read', arguments: { path: 'A.md' }, detach: false }
const HEAR: LoopRequest = { kind: 'extend', point: 'heard', object: { value: 1 } }
const FINISH: LoopRequest = { kind: 'finish', reply: 'done' }
const FAIL: LoopRequest = { kind: 'fail', reason: 'no', cannotFit: false, vetoable: false }
const read = { name: 'read', arguments: { path: 'A.md' } }

describe('the intent of a command call, against the record', () => {
  const asks = (tool: string, intent: string, params: LoopData): LoopRequest => ({
    kind: 'tool',
    tool,
    arguments: { command: 'dispatch', intent, params },
    detach: false,
  })
  const recorded = (name: string, intent: string, params: LoopData) =>
    held('asked', tool(name), { name, arguments: { command: 'dispatch', intent, params } })

  it.each(['Agents', 'DynamicWorkflow', 'Code'])(
    'is not compared for %s: words for people do not make it another call, and everything else does',
    name => {
      const before = recorded(name, 'spawn an agent', { n: 1 })
      expect(differs(asks(name, 'fix it', { n: 1 }), before)).toBeNull()
      expect(differs(asks(name, 'fix it', { n: 2 }), before)).toBe(
        `the record asked tool ${name} with other arguments`,
      )
    },
  )

  it('is an argument like any other for another tool', () => {
    expect(differs(asks('Payments', 'fix it', null), recorded('Payments', 'other', null))).toBe(
      'the record asked tool Payments with other arguments',
    )
  })
})

describe('what counts as a record of fields', () => {
  it('is an object that is neither null nor a list', () => {
    expect(isRecord({})).toBe(true)
    expect(isRecord({ ok: true })).toBe(true)
    for (const other of [null, 'text', 7, true, [], [{ ok: true }]] as const)
      expect(isRecord(other), JSON.stringify(other)).toBe(false)
  })
})

describe('a request read against the call the record holds at its number', () => {
  it.each([
    ['a take', TAKE, taken],
    ['a model call asked', MODEL, held('asked', model)],
    ['a model call issued', MODEL, held('issued', model)],
    ['a model call of the model it names', NAMED_MODEL, held('asked', model, { model: 'm-2' })],
    ['the same named model issued', NAMED_MODEL, held('issued', model, { model: 'm-2' })],
    ['a withdrawal of the same call', WITHDRAW, withdrawal(2)],
    ['a compaction', COMPACT, held('issued', compact)],
    ['the same actions', ACT, held('asked', act, { ids: ['a', 'b'] })],
    ['the same tool call asked', READ, held('asked', tool('read'), read)],
    ['the same tool call issued', READ, held('issued', tool('read'), read)],
    ['the same tool call blocked', READ, held('blocked', tool('read'), read)],
    ['the same pass', HEAR, pass('heard', { value: 1 })],
    ['a finish', FINISH, held('issued', finish('complete'))],
    ['a failure', FAIL, held('issued', finish('fail'))],
  ] as const)('is the recorded call: %s', (_, request, recorded) => {
    expect(differs(request, recorded)).toBeNull()
  })

  it.each([
    [TAKE, held('issued', model), 'the record has issued model, not a take'],
    [TAKE, pass('heard', null), 'the record has a pass at heard, not a take'],
    [MODEL, taken, 'the record has a take, not a model call'],
    [MODEL, pass('heard', null), 'the record has a pass at heard, not a model call'],
    [MODEL, held('issued', compact), 'the record has issued compact, not a model call'],
    [NAMED_MODEL, held('asked', model), 'the record asked a model call with other settings'],
    [WITHDRAW, withdrawal(3), 'the record has a withdrawal of call 3, not a withdrawal of call 2'],
    [WITHDRAW, held('asked', model), 'the record has asked model, not a withdrawal of call 2'],
    [TAKE, withdrawal(2), 'the record has a withdrawal of call 2, not a take'],
    [
      MODEL,
      held('issued', model, { model: 'm-2' }),
      'the record asked a model call with other settings',
    ],
    [
      NAMED_MODEL,
      held('blocked', model, { model: 'm-3' }),
      'the record asked a model call with other settings',
    ],
    [COMPACT, taken, 'the record has a take, not a compaction'],
    [COMPACT, pass('heard', null), 'the record has a pass at heard, not a compaction'],
    [COMPACT, held('issued', model), 'the record has issued model, not a compaction'],
    [ACT, held('asked', act, { ids: ['a'] }), 'the record has asked act, not act on a, b'],
    [ACT, held('asked', act), 'the record has asked act, not act on a, b'],
    [ACT, held('issued', act, { ids: ['a', 'b'] }), 'the record has issued act, not act on a, b'],
    [ACT, held('asked', model, { ids: ['a', 'b'] }), 'the record has asked model, not act on a, b'],
    [READ, taken, 'the record has a take, not tool read'],
    [READ, held('asked', model, read), 'the record has asked model, not tool read'],
    [READ, held('asked', tool('write'), read), 'the record has tool write, not tool read'],
    [
      READ,
      held('asked', tool('read'), { name: 'read', arguments: { path: 'B.md' } }),
      'the record asked tool read with other arguments',
    ],
    [HEAR, taken, 'the record has a take, not a pass at heard'],
    [HEAR, pass('seen', { value: 1 }), 'the record has a pass at seen, not a pass at heard'],
    [HEAR, pass('heard', { value: 2 }), 'the record passed heard another object'],
    [FINISH, held('issued', model), 'the record has issued model, not a finish'],
    [FINISH, held('asked', finish('complete')), 'the record has asked finish, not a finish'],
    [FINISH, held('issued', finish('fail')), 'the record has issued finish, not a finish'],
    [FAIL, held('issued', finish('complete')), 'the record has issued finish, not a fail'],
  ] as const)('says how %j differs from %j', (request, recorded, reason) => {
    expect(differs(request, recorded)).toBe(reason)
  })
})

describe('the reads a loop makes: what they ask and how they read against the record (C215)', () => {
  const REF = { storage: 's', key: 'k', mediaType: 'application/pdf', bytes: '1', digest: 'd' }
  const CONTEXT: LoopRequest = {
    kind: 'read',
    read: { from: 'runtime_context', blocks: ['session.modes'] },
  }
  const MEDIUM: LoopRequest = { kind: 'read', read: { from: 'media', ref: REF, as: 'text' } }
  const reading = (from: string) => ({ kind: 'read', from, action: 'a' })

  it('asks a read of the named blocks, or of a reference as its original or its text; anything else is no request', () => {
    expect(requestOf('runtime_context', { blocks: ['session.modes'] })).toEqual(CONTEXT)
    expect(requestOf('media', { ref: REF, as: 'text' })).toEqual(MEDIUM)
    for (const blocks of [[], [''], 'session.modes'])
      expect(typeof requestOf('runtime_context', { blocks })).toBe('string')
    for (const ref of [{ ...REF, more: 'x' }, { ...REF, key: '' }, null])
      expect(requestOf('media', { ref, as: 'text' })).toBe('ref is not a content reference')
    expect(requestOf('media', { ref: REF, as: 'pdf' })).toBe('ref is not a content reference')
  })

  it('is the recorded read only when it reads the same thing with the same fields', () => {
    const blocks = { blocks: ['session.modes'] }
    expect(differs(CONTEXT, held('asked', reading('runtime_context'), blocks))).toBeNull()
    expect(differs(MEDIUM, held('blocked', reading('media'), { ref: REF, as: 'text' }))).toBeNull()
    expect(differs(CONTEXT, held('asked', reading('media'), blocks))).toBe(
      'the record has asked read, not a read of runtime_context',
    )
    expect(differs(CONTEXT, held('asked', reading('runtime_context'), { blocks: ['b'] }))).toBe(
      'the record read runtime_context with other fields',
    )
  })

  it('asks no read of a malformed reference or list of blocks, and is no read against a record of none', () => {
    expect(requestOf('media', { ref: { ...REF, bytes: 1 }, as: 'text' })).toBe(
      'ref is not a content reference',
    )
    expect(requestOf('media', { ref: REF, as: 'original' })).toEqual({
      kind: 'read',
      read: { from: 'media', ref: REF, as: 'original' },
    })
    for (const blocks of [['session.modes', 3], [3]])
      expect(requestOf('runtime_context', { blocks })).toBe(
        'blocks is not a list of the names of blocks',
      )
    expect(differs(CONTEXT, taken)).toBe('the record has a take, not a read of runtime_context')
  })
})

describe('the live calls a loop makes: what they ask and how they read against the record (C216)', () => {
  const SAY = { call: 'c-1', use: 'speak', about: null, content: 'hi' } as const
  const SAYING: LoopRequest = { kind: 'live', live: { act: 'say', ...SAY } }
  const ENDING: LoopRequest = { kind: 'live', live: { act: 'end', call: 'c-1' } }
  const live = (act: string) => ({ kind: 'live', act, action: 'a' })

  it('opens a live call by its name, says words into one or ends it; anything else is no request', () => {
    const opening = { model: 'v-1', instructions: 'be brief' }
    expect(requestOf('live_open', opening)).toEqual({
      kind: 'named',
      command: 'live',
      fields: opening,
    })
    expect(requestOf('live_open', { model: 'v-1' })).toBe('instructions is not text')
    expect(requestOf('live_say', SAY)).toEqual(SAYING)
    const { about: _, ...unsaid } = SAY
    expect(requestOf('live_say', unsaid)).toEqual(SAYING)
    expect(requestOf('live_say', { ...SAY, about: 'd-1' })).toEqual({
      kind: 'live',
      live: { act: 'say', ...SAY, about: 'd-1' },
    })
    expect(requestOf('live_say', { ...SAY, content: 3 })).toBe('content is not text')
    expect(requestOf('live_say', { ...SAY, about: 3 })).toBe('about is not a delegation')
    expect(requestOf('live_say', { ...SAY, use: 'shout' })).toBe(
      'use is not directive, context or speak',
    )
    for (const call of ['', 7])
      expect(requestOf('live_say', { ...SAY, call })).toBe(
        'call is not the reference of a live call',
      )
    expect(requestOf('live_end', { call: 'c-1' })).toEqual(ENDING)
    expect(requestOf('live_end', { call: 7 })).toBe('call is not the reference of a live call')
  })

  it('is the recorded say or end only when it does the same with the same fields', () => {
    expect(differs(SAYING, held('asked', live('say'), SAY))).toBeNull()
    expect(differs(ENDING, held('asked', live('end'), { call: 'c-1' }))).toBeNull()
    expect(differs(ENDING, held('asked', live('say'), { call: 'c-1' }))).toBe(
      'the record has asked live, not an end of a live call',
    )
    expect(differs(SAYING, held('asked', live('say'), { ...SAY, call: 'c-2' }))).toBe(
      'the record has a say into a live call with other fields',
    )
    expect(differs(ENDING, taken)).toBe('the record has a take, not an end of a live call')
  })

  it('gives what was heard before the errand, each a thing of its own, and says what is not well formed', () => {
    const frame = { call: 'c-1', seq: 4 }
    const ref = { storage: 'local', key: 'k', mediaType: 'image/png', bytes: '1', digest: 'd' }
    const errand = { id: 'd1', text: 'a map', media: [ref], seq: 5 }
    const relay = (fields: Readonly<Record<string, LoopData>>) =>
      requestOf('live_relay', { call: 'c-1', ...fields })
    const RELAYING = {
      kind: 'live',
      live: {
        act: 'relay',
        call: 'c-1',
        items: [
          { kind: 'heard', said: frame, wake: true },
          { kind: 'errand', ...errand },
        ],
      },
    }
    expect(relay({ heard: [frame], wake: true, errand })).toEqual(RELAYING)
    expect(relay({ errand: { id: 'd1' } })).toMatchObject({
      live: { items: [{ kind: 'errand', id: 'd1', text: null, media: [], seq: null }] },
    })
    expect(relay({ call: null, heard: [frame] })).toBe('call is not the reference of a live call')
    expect(relay({ heard: ['words'] })).toBe('heard is not a list of live values')
    expect(relay({ heard: [frame], wake: 'yes' })).toBe('wake is not true or false')
    expect(relay({})).toBe('neither heard nor errand gives anything')
    for (const wrong of ['d1', { id: '' }, { id: 'd1', text: 3 }, { id: 'd1', media: ['x'] }])
      expect(relay({ errand: wrong })).toBe('errand is not {id, text, media, seq}')
    const asked = RELAYING as unknown as LoopRequest
    const items = RELAYING.live.items as unknown as LoopData
    expect(differs(asked, held('asked', live('relay'), { call: 'c-1', items }))).toBeNull()
    expect(differs(asked, held('asked', live('relay'), { call: 'c-1', items: [] }))).toBe(
      'the record has a relay from a live call with other fields',
    )
  })
})

const intentOf = (request: LoopRequest | string): unknown =>
  typeof request === 'string' || request.kind !== 'tool' || !isRecord(request.arguments)
    ? null
    : request.arguments['intent']

describe('what a call the graph makes is told apart by (Agent SPEC「目录里的节点」)', () => {
  it.each([
    [
      'the name of the node',
      'agent',
      { agent: 'coder', instruction: 'fix it', name: 'fee' },
      'fee',
    ],
    [
      'the first line of the errand that has words',
      'agent',
      { agent: 'coder', instruction: '\n  \u2028 修好 登录 \r\nthen test it' },
      '修好 登录',
    ],
    [
      'the definition, the errand having none',
      'agent',
      { agent: 'coder', instruction: ' ' },
      'coder',
    ],
    [
      'the way it dispatches, nothing having any',
      'agent',
      { mode: 'spawn', instruction: '' },
      'spawn',
    ],
    ['the workflow', 'workflow', { name: 'triage', input: 'the items' }, 'triage'],
    ['the first line of the program', 'code', { program: '\n// sum up\nreturn 1' }, '// sum up'],
    ['the command, the program having no words', 'code', { program: ' ' }, 'execute'],
  ] as const)('%s', (_case, entry, fields, intent) => {
    expect(intentOf(requestOf(entry, fields))).toBe(intent)
  })

  it('is an intent Tool takes, whatever the words, and never half a character', () => {
    fc.assert(
      fc.property(
        fc.string({ unit: 'binary', maxLength: 400 }),
        fc.constantFrom('', '字'.repeat(300), 'é🙂'.repeat(80)),
        (some, more) => {
          const instruction = `${some}${more}`
          const intent = intentOf(requestOf('agent', { mode: 'spawn', instruction }))
          expect(intentFault(intent)).toBeNull()
          expect(intent === 'spawn' || instruction.includes(String(intent))).toBe(true)
        },
      ),
    )
  })
})

describe('an agent node as one call of the tool Agents (C106)', () => {
  const dispatching = (intent: string, params: LoopData, detach = false): LoopRequest => ({
    kind: 'tool',
    tool: 'Agents',
    detach,
    arguments: { command: 'dispatch', intent, params },
  })

  it('delegates to the definition it names when it writes no mode, as it did before modes', () => {
    expect(requestOf('agent', { agent: 'coder', instruction: 'fix it' })).toEqual(
      dispatching('fix it', { mode: 'delegate', agent: 'coder', instruction: 'fix it' }),
    )
    expect(requestOf('agent', { mode: 'delegate', agent: 'coder', instruction: 'fix it' })).toEqual(
      dispatching('fix it', { mode: 'delegate', agent: 'coder', instruction: 'fix it' }),
    )
  })

  it('asks for a copy of its own under the name that came out of the graph, and for none under what is no name', () => {
    const copied = { agent: 'coder', instruction: 'fix it', isolated: true }
    expect(requestOf('agent', { ...copied, name: 'fee' })).toEqual(
      dispatching('fee', { mode: 'delegate', ...copied, name: 'fee' }),
    )
    for (const name of [7, '', null])
      expect(requestOf('agent', { ...copied, name })).toBe('name is not text')
  })

  it('spawns with the model and the effort it writes, and names no definition it does not write', () => {
    const spawning = { mode: 'spawn', instruction: 'fix it', model: 'fast', effort: 'high' }
    expect(requestOf('agent', { ...spawning, loop: 'plan-act', detach: true })).toEqual(
      dispatching(
        'fix it',
        { mode: 'spawn', instruction: 'fix it', model: 'fast', effort: 'high', loop: 'plan-act' },
        true,
      ),
    )
    expect(requestOf('agent', { ...spawning, agent: 'coder' })).toEqual(
      dispatching('fix it', {
        mode: 'spawn',
        agent: 'coder',
        instruction: 'fix it',
        model: 'fast',
        effort: 'high',
      }),
    )
  })

  it('makes no request when a field did not come out as it must, and says which', () => {
    const asked = { agent: 'coder', instruction: 'fix it' }
    for (const model of ['', 7, null])
      expect(requestOf('agent', { ...asked, model })).toBe('model is not the name of a model')
    for (const effort of ['', 7, null])
      expect(requestOf('agent', { ...asked, effort })).toBe('effort is not text')
    const NOT_ASKED = 'agent is not the name of an agent definition, or instruction is not text'
    for (const agent of ['', 7]) expect(requestOf('agent', { ...asked, agent })).toBe(NOT_ASKED)
    expect(requestOf('agent', { instruction: 'fix it' })).toBe(NOT_ASKED)
    expect(requestOf('agent', { mode: 'spawn', instruction: 7 })).toBe(NOT_ASKED)
  })
})

describe('a select_loop node as one call of the tool Loops (C107)', () => {
  const loops = (args: LoopData): LoopRequest => ({
    kind: 'tool',
    tool: 'Loops',
    detach: false,
    arguments: args,
  })

  it('uses the loop it names, and clears the selection when the name is null', () => {
    expect(requestOf('select_loop', { loop: 'planner' })).toEqual(
      loops({ command: 'use', params: { name: 'planner' } }),
    )
    expect(requestOf('select_loop', { loop: null })).toEqual(
      loops({ command: 'clear', params: {} }),
    )
  })

  it('makes no request when the loop came out as anything else', () => {
    for (const loop of ['', 7, true, ['a'], { name: 'a' }])
      expect(requestOf('select_loop', { loop })).toBe('loop is not the name of a loop, or null')
  })
})

describe('a decide node with optional model, question name and further questions', () => {
  const base = {
    state: { caller: 'bye' },
    instructions: 'Closed?',
    options: { open: null, closed: 'finished' },
  }

  it('asks a decision without naming a model, or with null, and carries name and questions when given', () => {
    expect(requestOf('decide', base)).toEqual({ kind: 'named', command: 'decide', fields: base })
    const full = {
      ...base,
      model: null,
      name: 'exchange',
      questions: { hang_now: { type: 'noul', instructions: 'True when done.' } },
    }
    expect(requestOf('decide', full)).toEqual({ kind: 'named', command: 'decide', fields: full })
    const target = { kind: 'model', named: 'decide', action: 'a' }
    expect(
      differs({ kind: 'named', command: 'decide', fields: full }, held('asked', target, full)),
    ).toBeNull()
  })

  it('refuses invalid model, instructions, name or questions, including one colliding with the choice question', () => {
    expect(requestOf('decide', { ...base, model: '' })).toBe('model is not the name of a model')
    expect(requestOf('decide', { ...base, model: 7 })).toBe('model is not the name of a model')
    expect(requestOf('decide', { ...base, instructions: 7 })).toBe('instructions is not text')
    expect(requestOf('decide', { ...base, name: 7 })).toBe('name is not a question name')
    expect(requestOf('decide', { ...base, name: 'Bad' })).toBe('name is not a question name')
    expect(requestOf('decide', { ...base, name: 'good-bad' })).toBe('name is not a question name')
    expect(requestOf('decide', { ...base, questions: 'bad' })).toBe(
      'questions is not a mapping of question names to typed questions',
    )
    expect(requestOf('decide', { ...base, questions: {} })).toBe(
      'questions is not a mapping of question names to typed questions',
    )
    expect(requestOf('decide', { ...base, questions: { hang_now: 'noul' } })).toBe(
      'questions is not a mapping of question names to typed questions',
    )
    expect(requestOf('decide', { ...base, questions: { hang_now: { type: 7 } } })).toBe(
      'questions is not a mapping of question names to typed questions',
    )
    expect(requestOf('decide', { ...base, questions: { Bad: { type: 'noul' } } })).toBe(
      'questions is not a mapping of question names to typed questions',
    )
    expect(
      requestOf('decide', {
        ...base,
        questions: { hang_now: { type: 'noul' }, 'bad-key': { type: 'noul' } },
      }),
    ).toBe('questions is not a mapping of question names to typed questions')
    expect(requestOf('decide', { ...base, questions: { choice: { type: 'noul' } } })).toBe(
      'questions cannot also use the question name "choice"',
    )
    expect(
      requestOf('decide', { ...base, name: 'exchange', questions: { exchange: { type: 'noul' } } }),
    ).toBe('questions cannot also use the question name "exchange"')
  })
})
