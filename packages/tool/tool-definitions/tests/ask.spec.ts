import { hitlDecisionWait } from '@omne-harness/human-intervention-tool'
import { describe, expect, it } from 'vitest'
import { readJsonText, writeJsonText } from '@omne-harness/json-text'
import { createSchemaProvider, validate } from '@omne-harness/schema-provider'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import {
  askCommands,
  askExecutor,
  askToolModule,
  type AskArguments,
  type AskCommand,
} from '@omne-harness/tool-definitions'
import type { ToolDecision } from '@omne-harness/tool-contract'

const context = {
  signal: new AbortController().signal,
  emit: () => Promise.reject(new Error('Ask initial emits nothing.')),
}

function parse(command: AskCommand, args: unknown) {
  const entry = askCommands.find(item => item.name === command)
  if (entry === undefined) throw new Error(`Missing command ${command}`)
  const text = JSON.stringify(args)
  return entry.codec.parse({ original: text, effective: text, complete: true })
}
function parsed(command: AskCommand, args: unknown): AskArguments {
  const answer = parse(command, args)
  if ('failure' in answer) throw new Error(JSON.stringify(answer.failure))
  return answer.ok
}
async function suspended(args: AskArguments) {
  const segment = await askExecutor.initial(args, null, context)
  if ('failure' in segment) throw new Error(JSON.stringify(segment.failure))
  if (segment.ok.kind !== 'suspended') throw new Error('Ask initial must suspend.')
  return {
    state: JSON.parse(new TextDecoder().decode(segment.ok.state)),
    closedResult: segment.ok.closedResult,
    wait: segment.ok.wait,
    request: JSON.parse(writeJsonText(segment.ok.wait.request)),
  }
}

const twoOptions = [
  { label: '8080 (Recommended)', description: 'The usual one.' },
  { label: '9090', description: 'A spare one.' },
]
const oneQuestion = {
  questions: [
    {
      title: 'Which database?',
      description: 'The service needs one store.',
      options: [
        { label: 'SQLite', description: 'One file, one process.' },
        { label: 'Postgres', description: 'A server.', diagram: 'app -> pg' },
      ],
    },
    {
      title: 'Which port?',
      description: 'The listener needs a port.',
      options: twoOptions,
    },
  ],
}
const options = (count: number) =>
  Array.from({ length: count }, (_, at) => ({ label: `L${at}`, description: 'D' }))
const questions = (count: number) =>
  Array.from({ length: count }, (_, at) => ({
    title: `T${at}`,
    description: 'D',
    options: options(4),
  }))

describe('ask', () => {
  it('suspends with the whole batch, one question card per question in order', async () => {
    const { request, state, wait } = await suspended(parsed('ask', oneQuestion))
    expect(wait.kind).toBe('ask')
    expect(wait.contract).toBe(hitlDecisionWait)
    expect(request).toEqual({
      questions: [
        {
          cardId: 'q1',
          kind: 'question',
          title: 'Which database?',
          description: 'The service needs one store.',
          options: [
            { id: 'o1', label: 'SQLite', description: 'One file, one process.' },
            { id: 'o2', label: 'Postgres', description: 'A server.\n\napp -> pg' },
          ],
          declineConsequence: '跳过此题，不作答',
          answerableOutside: true,
        },
        {
          cardId: 'q2',
          kind: 'question',
          title: 'Which port?',
          description: 'The listener needs a port.',
          options: [
            { id: 'o1', label: '8080 (Recommended)', description: 'The usual one.' },
            { id: 'o2', label: '9090', description: 'A spare one.' },
          ],
          declineConsequence: '跳过此题，不作答',
          answerableOutside: true,
        },
      ],
    })
    expect(state).toEqual({
      questions: [
        {
          cardId: 'q1',
          title: 'Which database?',
          options: [
            { id: 'o1', label: 'SQLite' },
            { id: 'o2', label: 'Postgres' },
          ],
        },
        {
          cardId: 'q2',
          title: 'Which port?',
          options: [
            { id: 'o1', label: '8080 (Recommended)' },
            { id: 'o2', label: '9090' },
          ],
        },
      ],
    })
  })

  it.each([
    ['no questions', { questions: [] }, 'questions: it takes at least 1 items'],
    [
      'a question without options',
      { questions: [{ title: 'T', description: 'D', options: [] }] },
      'questions[0].options: it takes at least 2 items',
    ],
    [
      'a question with one option',
      { questions: [{ ...oneQuestion.questions[1], options: [twoOptions[0]] }] },
      'questions[0].options: it takes at least 2 items',
    ],
    [
      'a question with five options',
      { questions: [{ ...oneQuestion.questions[1], options: options(5) }] },
      'questions[0].options: it takes at most 4 items',
    ],
    ['eight questions', { questions: questions(8) }, 'questions: it takes at most 7 items'],
    [
      'an empty title',
      { questions: [{ ...oneQuestion.questions[1], title: '' }] },
      'questions[0].title: it must not be empty',
    ],
    [
      'a blank description',
      { questions: [{ ...oneQuestion.questions[1], description: ' \n' }] },
      'questions[0].description: it must be text that is not blank',
    ],
    [
      'two options with one label',
      {
        questions: [
          {
            title: 'T',
            description: 'D',
            options: [
              { label: 'A', description: 'x' },
              { label: 'A', description: 'y' },
            ],
          },
        ],
      },
      'questions[0].options[1].label: it stands there twice; make each different',
    ],
    [
      'a title longer than a card allows',
      { questions: [{ ...oneQuestion.questions[1], title: '题'.repeat(257) }] },
      'questions[0].title: it takes at most 256 characters',
    ],
    [
      'a diagram that makes the option text too long',
      {
        questions: [
          {
            title: 'T',
            description: 'D',
            options: [
              { label: 'A', description: 'x'.repeat(4000), diagram: 'y'.repeat(100) },
              { label: 'B', description: 'z' },
            ],
          },
        ],
      },
      'questions[0].options[0].diagram: it and the description together take at most 4096 characters',
    ],
    [
      'a field that the command does not declare',
      { ...oneQuestion, timeout: 'PT1M' },
      'timeout: there is no such field here; leave it out',
    ],
    [
      'an option that is not text',
      { questions: [{ title: 'T', description: 'D', options: ['A'] }] },
      'questions[0].options: it takes at least 2 items; questions[0].options[0]: it takes an object',
    ],
  ])('rejects %s before the executor', (_name, args, reason) => {
    expect(parse('ask', args)).toMatchObject({ failure: { kind: 'invalid', reason } })
  })

  it('accepts the widest batch: 7 questions of 4 options each', async () => {
    const { request } = await suspended(parsed('ask', { questions: questions(7) }))
    expect(request.questions.map((card: { cardId: string }) => card.cardId)).toEqual([
      'q1',
      'q2',
      'q3',
      'q4',
      'q5',
      'q6',
      'q7',
    ])
    expect(request.questions[6].options.map((option: { id: string }) => option.id)).toEqual([
      'o1',
      'o2',
      'o3',
      'o4',
    ])
  })

  it('rejects an invalid batch in initial too, without a wait', async () => {
    const args: AskArguments = {
      command: 'ask',
      questions: [{ title: 'T', description: 'D', options: [] }],
    }
    expect(await askExecutor.initial(args, null, context)).toEqual({
      failure: {
        kind: 'invalid',
        problems: [
          { at: 'questions[0].options', got: '0 items', takes: 'it takes from 2 to 4 items' },
        ],
      },
    })
  })
})

describe('the result for a wait that a control closes', () => {
  it('says for a question that nothing was selected', async () => {
    expect((await suspended(parsed('ask', oneQuestion))).closedResult).toBe(
      'No selection was made: the question was closed before the person answered.',
    )
  })
})

describe('wait contract and checkpoint', () => {
  it('forbids expiry, and the cards pass the declared request schema', async () => {
    expect(hitlDecisionWait.expiry).toBe('forbidden')
    const provider = createSchemaProvider({
      maxSnapshots: 4,
      maxConstructDepth: 16,
      maxConstructNodes: 256,
      failureBackoffMs: 0,
      maxAttempts: 1,
    })
    const segment = await askExecutor.initial(parsed('ask', oneQuestion), null, context)
    if (!('ok' in segment) || segment.ok.kind !== 'suspended') throw new Error('suspend')
    const { wait, state } = segment.ok
    const read = readJsonText(writeJsonText(wait.request), {
      maxBytes: hitlDecisionWait.request.maxBytes,
      maxDepth: 8,
      maxItems: 32_768,
      maxMembers: 16,
      maxStringLength: 8192,
      maxNumberLength: 32,
    })
    expect((await validate(provider, hitlDecisionWait.request.ref, read)).kind).toBe('valid')
    expect(state.byteLength).toBeLessThanOrEqual(askExecutor.checkpoint.maxBytes)
  })

  it('accepts the batch reply shape that the resume segment will read', async () => {
    const provider = createSchemaProvider({
      maxSnapshots: 4,
      maxConstructDepth: 16,
      maxConstructNodes: 256,
      failureBackoffMs: 0,
      maxAttempts: 1,
    })
    const check = (value: unknown) =>
      validate(
        provider,
        hitlDecisionWait.response.ref,
        readJsonText(JSON.stringify(value), {
          maxBytes: 65536,
          maxDepth: 8,
          maxItems: 1024,
          maxMembers: 16,
          maxStringLength: 8192,
          maxNumberLength: 32,
        }),
      )
    const reply = {
      answers: [
        { cardId: 'q1', kind: 'selection', optionId: 'o2' },
        { cardId: 'q2', kind: 'text', text: 'Use 9090.' },
        { cardId: 'q3', kind: 'no-answer' },
      ],
    }
    expect((await check(reply)).kind).toBe('valid')
    expect((await check({ answers: [{ cardId: 'q1', kind: 'decline' }] })).kind).toBe('invalid')
  })

  it('rejects a checkpoint that it cannot read', async () => {
    const answer = await askExecutor.resume(
      { checkpoint: new Uint8Array([0xff]), response: { kind: 'no-answer' } },
      null,
      context,
    )
    expect(answer).toEqual({
      failure: {
        kind: 'fault',
        what: 'what was asked could not be read back, so its answer is lost',
        effect: 'done',
      },
    })
  })
})

async function checkpointOf(command: AskCommand, args: unknown) {
  const segment = await askExecutor.initial(parsed(command, args), null, context)
  if ('failure' in segment || segment.ok.kind !== 'suspended') throw new Error('must suspend')
  return segment.ok.state
}
async function resumed(checkpoint: Uint8Array, response: ToolDecision<unknown>) {
  return askExecutor.resume({ checkpoint, response }, null, context)
}
const answered = (...answers: readonly object[]): ToolDecision<unknown> => ({
  kind: 'answer',
  value: { answers },
})

describe('resume', () => {
  it('writes one line per question in card order, for each kind of answer', async () => {
    const checkpoint = await checkpointOf('ask', {
      questions: [
        ...oneQuestion.questions,
        { ...oneQuestion.questions[1], title: 'Keep "old" config?' },
      ],
    })
    const answer = await resumed(
      checkpoint,
      answered(
        { cardId: 'q1', kind: 'selection', optionId: 'o2' },
        { cardId: 'q2', kind: 'text', text: 'Use 7070.\nNot 8080.' },
        { cardId: 'q3', kind: 'no-answer' },
      ),
    )
    expect(answer).toEqual({
      ok: {
        kind: 'completed',
        value: [
          'Q1 Which database?: selected "Postgres"',
          'Q2 Which port?: the person wrote: "Use 7070.\\nNot 8080."',
          'Q3 Keep "old" config?: no answer (the person skipped this question)',
        ].join('\n'),
      },
    })
  })

  it.each([
    ['no-answer', 'The person did not answer any question.'],
    ['declined', 'The person declined to reply.'],
  ] as const)('answers %s without a value', async (kind, value) => {
    const checkpoint = await checkpointOf('ask', oneQuestion)
    expect(await resumed(checkpoint, { kind })).toEqual({ ok: { kind: 'completed', value } })
  })

  it.each([
    ['fewer answers than cards', [{ cardId: 'q1', kind: 'no-answer' }]],
    [
      'more answers than cards',
      [
        { cardId: 'q1', kind: 'no-answer' },
        { cardId: 'q2', kind: 'no-answer' },
        { cardId: 'q3', kind: 'no-answer' },
      ],
    ],
    [
      'cards out of order',
      [
        { cardId: 'q2', kind: 'no-answer' },
        { cardId: 'q1', kind: 'no-answer' },
      ],
    ],
    [
      'an option that the question does not have',
      [
        { cardId: 'q1', kind: 'selection', optionId: 'o9' },
        { cardId: 'q2', kind: 'no-answer' },
      ],
    ],
  ])('rejects %s', async (_name, answers) => {
    const checkpoint = await checkpointOf('ask', oneQuestion)
    expect(await resumed(checkpoint, answered(...answers))).toEqual({
      failure: {
        kind: 'fault',
        what: 'the answer that came back does not fit what was asked, so it cannot be used',
        effect: 'done',
      },
    })
  })
})

describe('the Ask command tool', () => {
  const json = (value: unknown) => {
    const read = readJsonText(JSON.stringify(value), {
      maxBytes: 1024,
      maxDepth: 4,
      maxItems: 16,
      maxMembers: 16,
      maxStringLength: 64,
      maxNumberLength: 32,
    })
    if (read.kind !== 'ok') throw new Error('fixture construction')
    return read.value
  }
  const slots = (construction: unknown) => {
    const author = askToolModule.createAuthor(json(construction))
    if ('failure' in author) throw new Error(JSON.stringify(author.failure))
    const registration = readToolRegistration(author.ok)
    if (registration?.kind !== 'commands') throw new Error('Ask must be a command tool')
    return new Map(registration.operations)
  }

  it('runs each command in segments with the Ask executor and wait protocol', () => {
    const operations = slots({ resultMaxBytes: 64 })
    expect([...operations.keys()]).toEqual(['ask', 'form'])
    for (const [, slot] of operations) {
      expect(slot.segments).toBe(askExecutor)
      expect(slot.author.waits).toEqual([hitlDecisionWait])
    }
  })

  it('says why it exists and that it is no way to ask for permission, and declares no command gated', () => {
    const author = askToolModule.createAuthor(json({ resultMaxBytes: 64 }))
    if ('failure' in author) throw new Error(JSON.stringify(author.failure))
    const { description, implements: shape } = author.ok.facts
    if (shape.kind !== 'commands') throw new Error('Ask must be a command tool')
    expect(description).toContain('Not for asking permission')
    expect(shape.guide).toContain(
      'Use Ask when a few options to pick let the person answer faster.',
    )
    expect(shape.guide).toContain('Do not use Ask to ask for permission')
    expect(shape.guide).toContain('An answer to Ask grants no permission for any action.')
    expect(shape.guide).toContain('There is no timeout and no default answer.')
    expect(shape.gates).toBeUndefined()
    expect(shape.commands.map(command => [command.name, command.release])).toEqual([
      ['ask', { gate: null }],
      ['form', { gate: null }],
    ])
  })

  it('keeps a result within resultMaxBytes and refuses a longer one', () => {
    const slot = slots({ resultMaxBytes: 4 }).get('ask')
    if (slot === undefined) throw new Error('no ask command')
    expect(slot.author.output.check({ arguments: null, value: 'abcd' })).toEqual({ ok: 'abcd' })
    expect(slot.author.output.check({ arguments: null, value: 'abcde' })).toMatchObject({
      failure: {},
    })
  })

  it('refuses a construction without resultMaxBytes or with another field', () => {
    for (const construction of [{}, { resultMaxBytes: 64, other: 1 }])
      expect(askToolModule.createAuthor(json(construction))).toMatchObject({
        failure: { field: 'construction' },
      })
  })
})
