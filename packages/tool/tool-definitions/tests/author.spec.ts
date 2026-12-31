import { commandStandingOf } from '@omne-harness/tool-contract'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import { describedAdoption } from '@omne-harness/tool-contract/provider'
import { succeed } from '@omne-harness/operation-result'
import { hitlDecisionWait } from '@omne-harness/human-intervention-tool'
import { describe, expect, it } from 'vitest'
import { createAuthor, type AuthorOptions, type CommandGates } from '../src/author.ts'
import type { Command } from '../src/protocol.ts'

const COMMANDS: readonly Command[] = [
  {
    name: 'turn',
    summary: 'Turns one piece.',
    fields: [{ name: 'kind', kind: 'string', description: 'What piece.' }],
  },
]
const GATES: CommandGates = {
  gates: [
    { id: 'hot', title: '热加工', default: 'ask' },
    { id: 'cold', title: '冷加工', default: 'ask' },
  ],
  of: {
    turn: {
      gates: ['hot', 'cold'],
      select: { field: 'kind', cases: [{ value: 'steel', gate: 'hot' }], otherwise: 'cold' },
    },
  },
}
const picture = async () => ({
  content: [],
  data: { kind: 'none' as const },
  original: { kind: 'none' as const },
  attachments: [],
})
const codec = describedAdoption({
  owner: '@omne-harness/lathe',
  name: 'lathe-state',
  revision: '1',
  changes: 'Nothing.',
})
const CHECKPOINT = {
  schema: { id: '@omne-harness/lathe/state', revision: '1', digest: codec.digest },
  codec,
  maxBytes: 1024,
}
const lathe = (options: AuthorOptions<null>) =>
  createAuthor<null>('Lathe', 'Turns.', COMMANDS, [], 4096, 'Turn.', async () => 'turned', options)

function turnOf(options: AuthorOptions<null>) {
  const registration = readToolRegistration(lathe(options))
  if (registration?.kind !== 'commands') throw new Error('Expected commands')
  const turn = registration.operations.find(([name]) => name === 'turn')?.[1]
  if (turn === undefined) throw new Error('Expected turn')
  return { registration, turn }
}

describe('createAuthor', () => {
  it.each([
    ['steel', 'hot'],
    ['brass', 'cold'],
  ])('lets one argument of a call choose its gate: %s', (kind, gate) => {
    const shape = lathe({ gates: GATES }).facts.implements
    const call = JSON.stringify({ command: 'turn', params: { kind } })
    expect(commandStandingOf(shape, 'turn', [], call, null)).toMatchObject({
      gate: { gate: { id: gate } },
    })
  })

  it('gives a command that answers in blocks a release target and words for the person', async () => {
    const { turn } = turnOf({
      gates: GATES,
      structured: { turn: { modalities: ['image'], execute: picture } },
      target: {
        turn: async () => ({ kind: 'target', key: 'k', rows: [{ label: '件', value: '轴' }] }),
      },
      describe: { turn: async () => ({ rows: [{ label: '件', value: '轴' }] }) },
    })
    expect(turn.releaseTarget).toBeTypeOf('function')
    expect(turn.describeRelease).toBeTypeOf('function')
  })
  it('lets a command that answers in blocks stop for a person and be taken up again', () => {
    const { turn } = turnOf({
      structured: {
        turn: {
          modalities: ['image'],
          pausing: {
            executor: {
              checkpoint: CHECKPOINT,
              initial: async () => succeed({ kind: 'completed', value: await picture() }),
              resume: async () => succeed({ kind: 'completed', value: await picture() }),
            },
            waits: [hitlDecisionWait],
            conditions: ['person-answers'],
          },
        },
      },
    })
    expect(turn.segments).not.toBeNull()
    expect(turn.author.waits).toEqual([hitlDecisionWait])
    expect(turn.author.kind).toBe('structured')
  })
})
