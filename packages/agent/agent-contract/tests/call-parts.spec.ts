import { describe, expect, it } from 'vitest'
import { instructionsInCalls, judgeAgentDefinition } from '@omne-harness/agent-contract'

const TEXT = [
  'Before any heading.',
  '# Role\n\nYou help.\n\n## Doing the work\n\nA lower heading.',
  '#  Doing the work #\n\n   ```sh\n# Role\n~~~\n# Role\n~~\n````\n\nA line with ``` in it.\n\nStill the work.',
  '# Safety\n\n```md\n# Doing the work\n```\n\nStill safety.',
  '# Doing the work\n\nMore of it.',
].join('\n\n')
const inCall = (text: string, ...notInCalls: readonly string[]) =>
  instructionsInCalls([{ id: 'instructions', text, ...(notInCalls.length > 0 && { notInCalls }) }])

describe('the instructions a call takes', () => {
  it('are the whole of them unless the definition says otherwise, whatever its headings are', () => {
    expect(inCall(TEXT)).toEqual([{ id: 'instructions', text: TEXT }])
  })

  it('leave out every part under a first-level heading the definition names, and keep the rest as written', () => {
    expect(inCall(TEXT, 'Doing the work')).toEqual([
      {
        id: 'instructions',
        text: [
          'Before any heading.',
          '# Role\n\nYou help.\n\n## Doing the work\n\nA lower heading.',
          '# Safety\n\n```md\n# Doing the work\n```\n\nStill safety.',
        ].join('\n\n'),
      },
    ])
  })

  it('are gone when nothing of a section is left', () => {
    expect(inCall('# 动手\n\n先读。', '动手')).toEqual([])
  })
})

describe('the parts a definition says a call leaves out', () => {
  const judged = (notInCalls: unknown, text = TEXT) =>
    judgeAgentDefinition({
      category: 'AgentDefinition',
      name: 'helper',
      type: 'master',
      summary: 'Helps.',
      references: [],
      attributes: [],
      instructions: [{ id: 'instructions', text, notInCalls }],
    })

  it('are kept with the text as written', async () => {
    expect(await judged(['Role', 'Doing the work'])).toMatchObject({
      kind: 'accepted',
      value: { instructions: [{ text: TEXT, notInCalls: ['Role', 'Doing the work'] }] },
    })
  })

  it.each([
    [[], 'notInCalls is not a list of first-level headings of the instructions'],
    [['Role', 'Role'], 'notInCalls names a heading twice'],
    [
      ['Doing the works'],
      'notInCalls names "Doing the works", and the instructions have no first-level heading of that text',
    ],
  ])('are refused when they are %j, saying why', async (written, why) => {
    expect(await judged(written)).toEqual({
      kind: 'refused',
      reason: 'malformed',
      detail: `instructions[0]: ${why}`,
    })
  })
})
