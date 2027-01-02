import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { digestBytes, judgePackageContent, type PackageReader } from '@omne-harness/assets'
import {
  LOOP_DEFINITION_CATALOG,
  loopBodyContract,
  agentDefinitionCategoryDisplay,
  loopDefinitionCategoryDisplay,
} from '@omne-harness/agent-contract'
import { LOOP_NODE_SUMMARIES, loopNodeTable } from '../src/loop-authoring.ts'

const authoring = loopDefinitionCategoryDisplay.authoring ?? ''
const lines = authoring.split('\n')

function packageOf(files: Readonly<Record<string, string>>): PackageReader {
  const bytes = new Map(
    Object.entries(files).map(([path, text]) => [path, new TextEncoder().encode(text)]),
  )
  return {
    manifest: async () => ({
      ok: {
        entries: [...bytes].map(([path, content]) => ({
          path,
          bytes: content.byteLength,
          digest: digestBytes(content),
        })),
      },
    }),
    async open(path) {
      const found = bytes.get(path)
      return found === undefined ? { failure: 'entry-not-found' } : { ok: found }
    },
  }
}

describe('the authoring of the loop definition category (C211)', () => {
  it('says every kind of node of the catalog with each of its outcomes, and every kind the check reads', () => {
    const rarer = lines.find(each => each.startsWith('Rarer kinds: ')) ?? ''
    for (const [kind, entry] of Object.entries(LOOP_DEFINITION_CATALOG)) {
      const own = lines.find(each => each.startsWith(`- ${kind} (`))
      // A kind without a line of its own is named among the rarer ones, and its place says the rest.
      if (own === undefined) expect(rarer, kind).toMatch(new RegExp(`\\b${kind}\\b`, 'u'))
      const line = own ?? loopDefinitionCategoryDisplay.places?.[kind]
      expect(line, kind).toMatch(new RegExp(`^- ${kind} \\(`, 'u'))
      const outcomes = [...entry.outcomes, ...entry.variants.flatMap(variant => variant.outcomes)]
      for (const outcome of outcomes) expect(line, `${kind} ${outcome}`).toContain(outcome)
    }
    for (const kind of ['choice', 'map', 'return', 'raise']) expect(authoring).toContain(`${kind} `)
  })

  it('renders a node the catalog gains, so the table cannot fall behind the catalog', () => {
    const ping = {
      where: 'anywhere',
      fields: { at: { form: 'expression', required: true } },
      outcomes: ['pong'],
      uses: [],
      variants: [],
    } as const
    const table = loopNodeTable(
      { ...LOOP_DEFINITION_CATALOG, ping },
      { ...LOOP_NODE_SUMMARIES, ping: 'Pings at.' },
    )
    expect(table).toContain('- ping (at): Pings at. Outcomes: pong.')
    const echo = {
      where: 'top',
      fields: {
        program: { form: 'literal', required: true, accepts: z.string() },
        note: { form: 'expression', required: false },
      },
      named: 'options',
      outcomes: ['failed'],
      uses: [],
      variants: [
        { field: 'detach', equals: true, outcomes: ['started'] },
        { field: 'items', listed: true, outcomes: ['each', 'done'] },
      ],
    } as const
    const quiet = { where: 'anywhere', fields: {}, outcomes: [], uses: [], variants: [] } as const
    expect(loopNodeTable({ echo, quiet }, { echo: 'Echoes.', quiet: 'Is quiet.' })).toEqual([
      '- echo (program literal, note?), top level only: Echoes. Outcomes: each key of options, failed. With detach true: started. With items a list: each, done.',
      '- quiet (no fields): Is quiet. Outcomes: none.',
    ])
  })

  it('shows a LOOP.md and a graph that together pass the check a publish makes', async () => {
    const declared = /---\n[\s\S]*?\n---\n/u.exec(authoring)?.[0] ?? ''
    const from = authoring.indexOf('{ "start"')
    const graph = authoring.slice(from, authoring.indexOf('\nA graph is', from))
    const judged = await judgePackageContent(
      loopBodyContract(),
      packageOf({ 'LOOP.md': declared, 'loop.json': graph }),
      'careful',
    )
    expect(judged, JSON.stringify(judged)).toMatchObject({ ok: expect.anything() })
  })

  it('says in the authoring of an Agent definition how it chooses its loops', () => {
    const written = agentDefinitionCategoryDisplay.authoring ?? ''
    expect(written).toContain('defaultLoop names the loop')
    expect(written).toContain('allowedLoops: those a session may select')
  })

  it('keeps the first look compact and serves full map, chat and decide semantics via places', () => {
    const written = loopDefinitionCategoryDisplay.authoring ?? ''
    const places = loopDefinitionCategoryDisplay.places ?? {}
    expect(written).toContain(
      '- decide (model?, name literal?, state, instructions, options literal, questions literal?)',
    )
    expect(written).toContain('help with category LoopDefinition/<kind>')
    expect(places.map).toContain('a body has vars of its own')
    expect(places.chat).toContain('sets additionalProperties to false')
    expect(places.decide).toContain('answer.answers')
    expect(places.point).toContain('before|after')
  })
})
