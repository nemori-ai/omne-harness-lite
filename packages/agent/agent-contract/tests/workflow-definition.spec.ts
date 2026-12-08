import { describe, expect, it } from 'vitest'
import {
  digestBytes,
  judgePackageContent,
  readBodyText,
  type PackageReader,
} from '@omne-harness/assets'
import { writeJsonText } from '@omne-harness/json-text'
import {
  GRAPH_BODY_LIMITS,
  LOOP_DEFINITION_CATALOG,
  decodeWorkflowDefinition,
  narrowLoopCatalog,
  workflowBodyContract,
  workflowDefinitionCategoryDisplay,
  type WorkflowRules,
} from '@omne-harness/agent-contract'

// A workflow definition: one graph with the shapes of its input and its outcome, checked by the catalog its owner gives (C309).

const utf8 = new TextEncoder()

function packageOf(files: Readonly<Record<string, string>>): PackageReader {
  const bytes = new Map(Object.entries(files).map(([path, text]) => [path, utf8.encode(text)]))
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

const RULES: WorkflowRules = {
  catalog: narrowLoopCatalog(LOOP_DEFINITION_CATALOG, {
    kinds: ['take', 'tool', 'finish', 'fail'],
    without: ['wait', 'detach'],
    required: { finish: ['reply'] },
  }),
  graphDefects: graph =>
    graph.start === 'take' ? [] : [`the owner refuses a graph that starts at ${graph.start}`],
  shapeDefect: (shape, of) =>
    (shape as { type?: unknown }).type === 'object' ? null : `the ${of} shape is not of an object`,
}

const leave = { to: 'end' }
const GRAPH = {
  start: 'take',
  vars: {},
  nodes: {
    take: { kind: 'take', exits: { taken: { to: 'sort' } } },
    sort: {
      kind: 'tool',
      name: "'Files'",
      exits: { result: leave, failed: leave, blocked: leave },
    },
    end: { kind: 'finish', reply: "'sorted'", exits: { vetoed: { to: 'end', back: 'budget' } } },
  },
}
const SHAPE = { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] }
const DOC = `---
name: triage
summary: Sorts the items it is given.
input: { type: object, properties: { city: { type: string } }, required: [city] }
outcome: { type: object, properties: { city: { type: string } }, required: [city] }
---
Give it the items as JSON.
`
const GRAPH_TEXT = JSON.stringify(GRAPH)
// The body keeps the graph one level down, and the graph keeps what a variable holds two levels down.
const DEEPEST = GRAPH_BODY_LIMITS.maxDepth - 3

const LIMITS = {
  maxBytes: 100_000,
  maxDepth: 20,
  maxItems: 1000,
  maxMembers: 80,
  maxStringLength: 20_000,
  maxNumberLength: 100,
}

function stored(value: object) {
  const read = readBodyText(JSON.stringify(value), LIMITS)
  if (read.kind !== 'ok') throw new Error(read.kind)
  return read.value
}

const judge = (files: Readonly<Record<string, string>>, name = 'triage') =>
  judgePackageContent(workflowBodyContract(RULES), packageOf(files), name)

async function refusal(files: Readonly<Record<string, string>>, name = 'triage') {
  const judged = await judge(files, name)
  if ('ok' in judged) throw new Error('the package was accepted')
  return judged.failure.kind === 'invalid-package' ? judged.failure.reason : judged.failure.kind
}

describe('a workflow definition package', () => {
  it('reads the name, the summary, the two shapes, the description and the graph', async () => {
    const judged = await judge({ 'WORKFLOW.md': DOC, 'workflow.json': GRAPH_TEXT })
    if (!('ok' in judged)) throw new Error(JSON.stringify(judged.failure))
    const { manifest, ...body } = JSON.parse(writeJsonText(judged.ok.body)) as Record<
      string,
      unknown
    >
    expect(manifest).toBeDefined()
    expect(body).toEqual({
      name: 'triage',
      summary: 'Sorts the items it is given.',
      description: 'Give it the items as JSON.',
      graph: GRAPH,
      input: SHAPE,
      outcome: SHAPE,
    })
    expect(decodeWorkflowDefinition(RULES, judged.ok.body)).toMatchObject({
      ok: { name: 'triage', graph: GRAPH, input: SHAPE, outcome: SHAPE },
    })
  })

  it('declares no shape when it writes none: its input and its outcome are then any text', async () => {
    const bare = '---\nname: triage\nsummary: Sorts the items it is given.\n---\n'
    const judged = await judge({ 'WORKFLOW.md': bare, 'workflow.json': GRAPH_TEXT })
    if (!('ok' in judged)) throw new Error(JSON.stringify(judged.failure))
    expect(decodeWorkflowDefinition(RULES, judged.ok.body)).toMatchObject({
      ok: { description: '', input: null, outcome: null },
    })
    const kept = JSON.parse(writeJsonText(judged.ok.body)) as Record<string, unknown>
    expect(Object.keys(kept).sort()).toEqual(['graph', 'manifest', 'name', 'summary'])
  })

  it('takes the two files in whichever order the directory lists them', async () => {
    expect(await judge({ 'workflow.json': GRAPH_TEXT, 'WORKFLOW.md': DOC })).toHaveProperty('ok')
  })

  it('is refused, with the reason, when a file is missing or another is there', async () => {
    expect(await refusal({ 'workflow.json': GRAPH_TEXT })).toContain('WORKFLOW.md')
    expect(await refusal({ 'WORKFLOW.md': DOC })).toContain('workflow.json')
    const more = { 'WORKFLOW.md': DOC, 'workflow.json': GRAPH_TEXT, 'extra.md': 'x' }
    expect(await refusal(more)).toBe(
      'a workflow definition is WORKFLOW.md and workflow.json; the directory also has extra.md',
    )
    expect(await refusal({ 'WORKFLOW.md': DOC, 'workflow.json': '{ start }' })).toBe(
      'workflow.json is not JSON',
    )
  })

  it('is refused when its graph does not pass the check by the catalog of its owner, saying each node it found wrong', async () => {
    const asking = { kind: 'model', exits: {} }
    const waiting = { kind: 'take', wait: true, exits: { taken: { to: 'sort' } } }
    const nodes = { ...GRAPH.nodes, take: waiting, sort: asking }
    const said = await refusal({
      'WORKFLOW.md': DOC,
      'workflow.json': JSON.stringify({ ...GRAPH, nodes }),
    })
    expect(said.startsWith('workflow.json: ')).toBe(true)
    expect(said).toMatch(/"wait"; sort: /u)
    expect(said).toContain('sort')
    expect(said).toContain('take')
  })

  it('is refused as too large or too deep to keep when its graph is read but the whole definition is past the bound', async () => {
    const nest = (levels: number): unknown => (levels === 0 ? 'x' : { deeper: nest(levels - 1) })
    const outcomeAt = async (levels: number) => {
      const graph = JSON.stringify({ ...GRAPH, vars: { held: nest(levels) } })
      const judged = await judge({ 'WORKFLOW.md': DOC, 'workflow.json': graph })
      if ('ok' in judged) return 'accepted'
      return judged.failure.kind === 'invalid-package' ? judged.failure.reason : judged.failure.kind
    }
    expect([
      await outcomeAt(DEEPEST),
      await outcomeAt(DEEPEST + 1),
      await outcomeAt(DEEPEST + 2),
    ]).toEqual([
      'accepted',
      'WORKFLOW.md: the definition is too large or too deep to keep',
      'workflow.json is not JSON',
    ])
  })

  it('is refused when a shape is none its owner takes, or its name is not the one it is published under', async () => {
    const odd = DOC.replace('input: { type: object,', 'input: { type: string,')
    expect(await refusal({ 'WORKFLOW.md': odd, 'workflow.json': GRAPH_TEXT })).toBe(
      'WORKFLOW.md: the input shape is not of an object',
    )
    const listed = DOC.replace(/outcome: .*\n/u, 'outcome: [a]\n')
    expect(await refusal({ 'WORKFLOW.md': listed, 'workflow.json': GRAPH_TEXT })).toBe(
      'WORKFLOW.md: outcome is not a shape: a JSON Schema written as a mapping',
    )
    expect(await refusal({ 'WORKFLOW.md': DOC, 'workflow.json': GRAPH_TEXT }, 'other')).toBe(
      'name-mismatch',
    )
    const unread = DOC.replace('summary:', 'points: []\nsummary:')
    expect(await refusal({ 'WORKFLOW.md': unread, 'workflow.json': GRAPH_TEXT })).toContain(
      'points',
    )
  })
})

describe('a workflow definition body that is refused', () => {
  const WHOLE = { name: 'triage', summary: 'Sorts the items it is given.', graph: GRAPH }
  const refused = (body: object, context?: { capabilityName: string }) => {
    const decoded = decodeWorkflowDefinition(RULES, stored(body), context)
    if ('ok' in decoded) throw new Error('the body was accepted')
    return decoded.failure
  }

  it('says which part is wrong by its code, and why in words', () => {
    const named = (name: unknown) => ({
      code: 'invalid-name',
      reason: `name ${JSON.stringify(name)} is not letters, digits, - and _ starting with a letter`,
    })
    expect(refused({ ...WHOLE, name: true })).toEqual(named(true))
    expect(refused({ ...WHOLE, name: '1st' })).toEqual(named('1st'))
    expect(refused(WHOLE, { capabilityName: 'other' })).toEqual({
      code: 'name-mismatch',
      reason: 'name is triage, not the name it is published under',
    })
    expect(refused({ ...WHOLE, summary: 5 })).toEqual({
      code: 'invalid-summary',
      reason: 'summary is missing or is not text',
    })
    expect(refused({ ...WHOLE, summary: ' ' })).toEqual({
      code: 'invalid-summary',
      reason: 'summary: says nothing',
    })
    expect(refused({ ...WHOLE, description: 5 })).toEqual({
      code: 'invalid-description',
      reason: 'the description is not text',
    })
    expect(refused({ ...WHOLE, input: [] })).toEqual({
      code: 'invalid-shape',
      reason: 'input is not a shape: a JSON Schema written as a mapping',
    })
    expect(refused({ ...WHOLE, outcome: { type: 'string' } })).toEqual({
      code: 'invalid-shape',
      reason: 'the outcome shape is not of an object',
    })
    expect(refused({ ...WHOLE, graph: 5 }).code).toBe('invalid-graph')
    const finishing = { start: 'end', vars: {}, nodes: { end: GRAPH.nodes.end } }
    expect(refused({ ...WHOLE, graph: finishing })).toEqual({
      code: 'invalid-graph',
      reason: 'workflow.json: the owner refuses a graph that starts at end',
    })
    expect(refused({ ...WHOLE, points: [] })).toEqual({
      code: 'unknown-field',
      reason: 'the body has the field "points"',
    })
    expect(decodeWorkflowDefinition(RULES, 5)).toEqual({
      failure: { code: 'unknown-field', reason: 'the body is not an object' },
    })
  })
})

describe('the workflow definition category', () => {
  it('is named WorkflowDefinition, keeps its packages under workflows, and sums a definition up by its name, its summary and its shapes', async () => {
    const contract = workflowBodyContract(RULES)
    expect(contract.category).toBe('WorkflowDefinition')
    expect(contract.layout?.namespace).toBe('workflows')
    const judged = await judge({ 'WORKFLOW.md': DOC, 'workflow.json': GRAPH_TEXT })
    if (!('ok' in judged)) throw new Error(JSON.stringify(judged.failure))
    expect(contract.judge(judged.ok.body)).toEqual({ ok: true })
    expect(contract.judge({ name: 'triage' })).toMatchObject({ ok: false })
    const whole = { name: 'triage', summary: 'Sorts the items it is given.', graph: GRAPH }
    expect(contract.judge(stored(whole))).toEqual({ ok: true })
    expect(contract.judge(stored({ ...whole, points: [] }))).toEqual({
      ok: false,
      rejected: 'unknown-field',
    })
    expect(contract.summarize?.(judged.ok.body)).toEqual({
      title: 'triage',
      description: 'Sorts the items it is given.',
      facts: [
        { name: '输入', text: '照声明的形状写的 JSON' },
        { name: '结局', text: '照声明的形状写的 JSON' },
      ],
    })
    expect(contract.summarize?.(stored(whole))?.facts).toEqual([
      { name: '输入', text: '任意文字' },
      { name: '结局', text: '任意文字' },
    ])
    expect(() => contract.summarize?.(stored({ name: 'triage', graph: GRAPH }))).toThrow(
      'workflow definition body failed judgment: invalid-summary',
    )
    expect(contract.layout?.limits).toEqual({ files: 16, fileBytes: 65_536, totalBytes: 131_072 })
    expect(contract.deriveDeclarations(judged.ok.body)).toEqual({ entries: [] })
    expect(contract.references(judged.ok.body)).toEqual([])
  })

  it('tells how to write one: the two files, and the kinds of node the catalog of its owner has', () => {
    const display = workflowDefinitionCategoryDisplay(RULES)
    expect(display.creation).toContain('WORKFLOW.md')
    expect(display.authoring).toContain('workflow.json')
    expect(display.authoring).toContain('- tool (')
    expect(display.authoring).not.toContain('- model (')
    expect(display.title).toBe('工作流定义')
    expect(display.summary).toBe('一张编排好的图：按名字发起一次，或在别的图里当一步用。')
    expect(display.authoring).toContain(
      'The kinds of node, their fields and their outcomes follow.',
    )
    expect(display.authoring).toContain('input and outcome are optional JSON Schemas of an object.')
    expect(display.authoring).toContain('DynamicWorkflow run starts it by its name')
  })

  it('shows an example that passes its own check: the two files as written are a definition', async () => {
    const lines = (workflowDefinitionCategoryDisplay(RULES).authoring ?? '').split('\n')
    const open = lines.indexOf('---')
    const close = lines.indexOf('---', open + 1)
    const drawn = lines.indexOf('and workflow.json beside it, the graph:')
    expect(lines[open - 1]).toContain('WORKFLOW.md, whole and minimal:')
    const judged = await judge({
      'WORKFLOW.md': `${lines.slice(open, close + 1).join('\n')}\n`,
      'workflow.json': lines.slice(drawn + 1, drawn + 4).join('\n'),
    })
    if (!('ok' in judged)) throw new Error(JSON.stringify(judged.failure))
    expect(decodeWorkflowDefinition(RULES, judged.ok.body)).toMatchObject({
      ok: {
        name: 'triage',
        summary: 'Sorts the items it is given and says which need a person.',
        input: {
          type: 'object',
          properties: { items: { type: 'array', items: { type: 'string' } } },
          required: ['items'],
          additionalProperties: false,
        },
        outcome: null,
      },
    })
  })
})
