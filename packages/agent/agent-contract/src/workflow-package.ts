import {
  readBodyText,
  type AssetSummary,
  type JsonValue,
  type JudgeContext,
  type Judgment,
  type PackageLayout,
  type PackageReader,
  type SyncBodyContract,
} from '@omne-harness/assets'
import { succeed } from '@omne-harness/operation-result'
import type { Shape } from '@omne-harness/shape'
import { said, type Read } from './frontmatter.ts'
import { GRAPH_BODY_LIMITS, readGraphPackage, type GraphPackageFiles } from './graph-package.ts'
import {
  WORKFLOW_FILE,
  WORKFLOW_GRAPH_FILE,
  decodeWorkflowDefinition,
  type WorkflowDefinition,
  type WorkflowRules,
} from './workflow-definition.ts'

const FILES: GraphPackageFiles = Object.freeze({
  doc: WORKFLOW_FILE,
  graph: WORKFLOW_GRAPH_FILE,
  what: 'a workflow definition',
  fields: ['name', 'summary', 'input', 'outcome'],
})
const TOO_LARGE = `${WORKFLOW_FILE}: the definition is too large or too deep to keep`

function canonicalBody(rules: WorkflowRules, written: object): Read<JsonValue> {
  const read = readBodyText(JSON.stringify(written), GRAPH_BODY_LIMITS)
  if (read.kind !== 'ok') return said(TOO_LARGE)
  const decoded = decodeWorkflowDefinition(rules, read.value)
  if (!('ok' in decoded)) {
    const { code, reason } = decoded.failure
    return said(code === 'invalid-graph' ? reason : `${WORKFLOW_FILE}: ${reason}`)
  }
  const kept = Object.fromEntries(
    Object.entries(decoded.ok).filter(([, value]) => value !== null && value !== ''),
  )
  const canonical = readBodyText(JSON.stringify(kept), GRAPH_BODY_LIMITS)
  return canonical.kind === 'ok' ? succeed(canonical.value) : said(TOO_LARGE)
}

const schemaRead = readBodyText(
  '{"kind":"workflow-definition-body","properties":{"name":"string","summary":"string","description?":"string","graph":"object","input?":"object","outcome?":"object"}}',
  {
    maxBytes: 1000,
    maxDepth: 8,
    maxItems: 64,
    maxMembers: 16,
    maxStringLength: 300,
    maxNumberLength: 20,
  },
)
if (schemaRead.kind !== 'ok')
  throw new TypeError('workflow definition schema text is not a document')
const schema: JsonValue = schemaRead.value

const shapeText = (shape: unknown) => (shape === null ? '任意文字' : '照声明的形状写的 JSON')

function summaryOf(definition: WorkflowDefinition): AssetSummary {
  return {
    title: definition.name,
    description: definition.summary,
    facts: [
      { name: '输入', text: shapeText(definition.input) },
      { name: '结局', text: shapeText(definition.outcome) },
    ],
  }
}

const text = { kind: 'text' } as const

/** What one workflow definition looks like: the frontmatter of the doc, with the graph of the file beside it. */
const bodyShape: Shape = {
  kind: 'object',
  says: 'one workflow definition',
  fields: {
    name: { shape: text, says: 'the name work is handed to it by' },
    summary: { shape: text, says: 'what this one is fit for' },
    description: { shape: text, optional: true, says: 'the body of the doc' },
    graph: { shape: { kind: 'json' }, says: `what ${WORKFLOW_GRAPH_FILE} wrote` },
    input: {
      shape: { kind: 'record', value: { kind: 'json' } },
      optional: true,
      says: 'the JSON Schema of what it is given; left out, it takes text',
    },
    outcome: {
      shape: { kind: 'record', value: { kind: 'json' } },
      optional: true,
      says: 'the JSON Schema of what it gives back; left out, it gives text',
    },
    manifest: {
      optional: true,
      shape: {
        kind: 'opaque',
        name: 'file list',
        says: 'the files of the directory it was read from',
      },
    },
  },
}

/** The body contract of the workflow definition category, by the rules its owner gives. */
export function workflowBodyContract(rules: WorkflowRules): SyncBodyContract {
  const layout: PackageLayout = Object.freeze({
    namespace: 'workflows',
    limits: Object.freeze({ files: 16, fileBytes: 64 * 1024, totalBytes: 128 * 1024 }),
    async inspect(pkg: PackageReader): Promise<Read<JsonValue>> {
      const read = await readGraphPackage(pkg, FILES)
      if (!('ok' in read)) return read
      const { fields, description, graph } = read.ok
      return canonicalBody(rules, { ...fields, description, graph })
    },
  })
  const judge = (body: unknown, context?: JudgeContext): Judgment => {
    const decoded = decodeWorkflowDefinition(rules, body, context)
    return 'ok' in decoded
      ? { ok: true }
      : Object.freeze({ ok: false, rejected: decoded.failure.code })
  }
  const decodedOrThrow = (body: unknown, context?: JudgeContext): WorkflowDefinition => {
    const decoded = decodeWorkflowDefinition(rules, body, context)
    if (!('ok' in decoded))
      throw new TypeError(`workflow definition body failed judgment: ${decoded.failure.code}`)
    return decoded.ok
  }
  return {
    category: 'WorkflowDefinition',
    schema,
    shape: bodyShape,
    judge,
    deriveDeclarations: () => ({ entries: [] }),
    references: () => [],
    summarize: (body, context) => summaryOf(decodedOrThrow(body, context)),
    layout,
  }
}
