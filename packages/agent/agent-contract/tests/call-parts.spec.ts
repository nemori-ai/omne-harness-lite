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

  it('a fence ends only at a mark of its own kind and at least its length: until then a heading is text', () => {
    const fenced = (open: string, inside: string, close: string) =>
      `# Role\n\n${open}\n${inside}\n# Doing the work\n${close}\n\n# Safety\n\nStay safe.`
    for (const [open, inside, close] of [
      ['````', '```', '````'],
      ['~~~', '```', '~~~'],
      ['```', '~~~', '````'],
    ] as const) {
      const text = fenced(open, inside, close)
      expect(inCall(text, 'Safety')).toEqual([
        { id: 'instructions', text: text.slice(0, text.indexOf('\n\n# Safety')) },
      ])
      expect(inCall(text, 'Doing the work')).toEqual([{ id: 'instructions', text }])
    }
  })

  it('one or two marks open no fence', () => {
    for (const mark of ['`a` is code', '~a~ is struck'])
      expect(inCall(`# Role\n\n${mark}\n\n# Doing the work\n\nRead.`, 'Doing the work')).toEqual([
        { id: 'instructions', text: `# Role\n\n${mark}` },
      ])
  })

  it('keep a section that says nothing of calls as it was written, down to its last line end', () => {
    const section = { id: 'instructions', text: '# Role\n\nYou help.\n' }
    expect(instructionsInCalls([section])).toEqual([section])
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
