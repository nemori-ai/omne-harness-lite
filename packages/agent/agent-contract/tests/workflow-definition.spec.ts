import { describe, expect, it } from 'vitest'
import {
  digestBytes,
  judgePackageContent,
  readBodyText,
  type PackageReader,
} from '@omne-harness/assets'
import { writeJsonText } from '@omne-harness/json-text'
import {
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
  })

  it('is refused, with the reason, when a file is missing or another is there', async () => {
    expect(await refusal({ 'workflow.json': GRAPH_TEXT })).toContain('WORKFLOW.md')
    expect(await refusal({ 'WORKFLOW.md': DOC })).toContain('workflow.json')
    const more = { 'WORKFLOW.md': DOC, 'workflow.json': GRAPH_TEXT, 'extra.md': 'x' }
    expect(await refusal(more)).toContain('extra.md')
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
    expect(said).toContain('workflow.json: ')
    expect(said).toContain('sort')
    expect(said).toContain('take')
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
    expect(contract.summarize?.(judged.ok.body)).toMatchObject({
      title: 'triage',
      description: 'Sorts the items it is given.',
    })
  })

  it('tells how to write one: the two files, and the kinds of node the catalog of its owner has', () => {
    const display = workflowDefinitionCategoryDisplay(RULES)
    expect(display.creation).toContain('WORKFLOW.md')
    expect(display.authoring).toContain('workflow.json')
    expect(display.authoring).toContain('- tool (')
    expect(display.authoring).not.toContain('- model (')
  })
})
