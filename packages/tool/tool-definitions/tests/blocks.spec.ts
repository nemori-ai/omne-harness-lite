import {
  describedAdoption,
  markProgramCall,
  segmentContextOf,
} from '@omne-harness/tool-contract/provider'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import { hitlDecisionWait } from '@omne-harness/human-intervention-tool'
import { succeed } from '@omne-harness/operation-result'
import { describe, expect, it } from 'vitest'
import { createAuthor, type AuthorOptions } from '../src/author.ts'
import type { BlocksAnswer } from '../src/program-side.ts'
import type { Command } from '../src/protocol.ts'
import { runRaw } from './run-author.ts'

const NONE = { kind: 'none' } as const
const RESULT: BlocksAnswer['result'] = {
  content: [],
  data: NONE,
  original: NONE,
  attachments: [],
}
const schema = {
  type: 'object',
  required: ['length'],
  properties: { length: { type: 'integer' } },
}
const commands = (program: Command['program']): readonly Command[] => [
  { name: 'turn', summary: 'Turns one piece.', fields: [], ...(program && { program }) },
]
const OPEN = { kind: 'data', external: true, schema } as const
const lathe = (
  structured: NonNullable<AuthorOptions<null>['structured']>[string],
  program: Command['program'] = OPEN,
  maximum = 4096,
) =>
  createAuthor<null>(
    'Lathe',
    'Turns.',
    commands(program),
    [],
    maximum,
    'Turn.',
    async () => 'turned',
    { structured: { turn: structured } },
  )
const answering = (answer: Omit<BlocksAnswer, 'result'>) =>
  ({
    modalities: ['image'],
    answers: { execute: async () => ({ result: RESULT, ...answer }) },
  }) as const
const operation = (made: ReturnType<typeof lathe>) => {
  const registration = readToolRegistration(made)
  if (registration?.kind !== 'commands') throw new Error('Expected commands')
  return registration.operations[0]![1]
}
const asked = (made: ReturnType<typeof lathe>, fromProgram: boolean) =>
  runRaw(made, 'turn', {}, null, undefined, fromProgram)

describe('a command that answers in blocks and gives a program a value', () => {
  it('gives the value to a program, under the contract it declares, and to nobody else', async () => {
    const made = lathe(answering({ data: { length: 3 } }))
    const { returns } = operation(made)
    if (returns.program.kind !== 'json') throw new Error('Expected a declared value')
    const { contract, schema: identity } = returns.program
    expect(await asked(made, true)).toMatchObject({
      data: {
        kind: 'json',
        contract,
        schema: identity,
        value: { kind: 'object', entries: [{ key: 'length', value: { lexeme: '3' } }] },
      },
    })
    expect(await asked(made, false)).toMatchObject({ data: NONE })
  })

  it('tells a program why there is none, in a sentence with a limit of its own', async () => {
    const message = 'x'.repeat(9000)
    const made = lathe(answering({ failure: { kind: 'failed', effect: 'none', message } }))
    const answer = (await asked(made, true)) as { data: { failure: { message: string } } }
    expect(answer.data).toMatchObject({ kind: 'none', failure: { kind: 'failed' } })
    expect(answer.data.failure.message.length).toBeLessThan(message.length)
    expect(await asked(lathe(answering({})), true)).toMatchObject({ data: NONE })
  })

  it('keeps the value whole beside blocks that are held to their own limit', async () => {
    const { codec } = operation(lathe(answering({}), OPEN, 1024)).author as never as {
      codec: { encode(value: unknown): object; decode(bytes: Uint8Array): object }
    }
    const value = { kind: 'string', value: 'y'.repeat(5000) }
    const data = { kind: 'json', contract: {}, schema: {}, value }
    const encoded = codec.encode({ ...RESULT, data }) as { ok: Uint8Array }
    expect(codec.decode(encoded.ok)).toMatchObject({ ok: { data } })
    const text = { kind: 'text', id: 't', visibility: { toHuman: true, toModel: true } }
    const long = { ...RESULT, content: [{ ...text, text: 'z'.repeat(5000) }] }
    expect(codec.encode(long)).toMatchObject({ failure: { reason: 'tools-output-budget' } })
    for (const bytes of ['{', '[]', '{"message":"{}"}'])
      expect(codec.decode(new TextEncoder().encode(bytes))).toHaveProperty('failure')
  })

  it('gives it after a pause for a person as well', async () => {
    const codec = describedAdoption({
      owner: '@omne-harness/lathe',
      name: 'lathe-state',
      revision: '1',
      changes: 'Nothing.',
    })
    const completed = async () =>
      succeed({ kind: 'completed' as const, value: { result: RESULT, data: { length: 4 } } })
    const made = lathe({
      modalities: ['image'],
      answers: {
        pausing: {
          executor: {
            checkpoint: {
              schema: { id: '@omne-harness/lathe/state', revision: '1', digest: codec.digest },
              codec,
              maxBytes: 1024,
            },
            initial: completed,
            resume: completed,
          },
          waits: [hitlDecisionWait],
        },
      },
    })
    const { segments, author } = operation(made)
    if (segments === null) throw new Error('Expected segments')
    expect(author.program.kind).toBe('json')
    const context = { emit: async () => undefined, signal: new AbortController().signal } as never
    const both = async () => {
      const call = segmentContextOf(context)
      const input = { checkpoint: new Uint8Array(), response: {} as never }
      return [
        await segments.initial({} as never, null, call),
        await segments.resume(input, null, call),
      ]
    }
    for (const over of await both())
      expect(over).toEqual({ ok: { kind: 'completed', value: RESULT } })
    markProgramCall({ context } as never)
    for (const over of await both())
      expect(over).toMatchObject({ ok: { value: { data: { kind: 'json' } } } })
  })

  it('has to declare that value', () => {
    expect(() => lathe(answering({}), { kind: 'closed' })).toThrow('Lathe.turn declares no value')
  })
})
