import {
  readBodyText,
  type AssetSummary,
  type SyncBodyContract,
  type JsonValue,
  type JudgeContext,
  type Judgment,
  type PackageLayout,
  type PackageReader,
} from '@omne-harness/assets'
import { succeed } from '@omne-harness/operation-result'
import type { Shape } from '@omne-harness/shape'
import { said, type Fields, type Read } from './frontmatter.ts'
import { GRAPH_BODY_LIMITS, readGraphPackage, type GraphPackageFiles } from './graph-package.ts'
import {
  LOOP_FILE,
  LOOP_GRAPH_FILE,
  decodeLoopDefinition,
  type LoopDefinition,
  type LoopPointDeclaration,
} from './loop-definition.ts'

const FILES: GraphPackageFiles = Object.freeze({
  doc: LOOP_FILE,
  graph: LOOP_GRAPH_FILE,
  what: 'a loop definition',
  fields: ['name', 'summary', 'points'],
})
const BODY_LIMITS = GRAPH_BODY_LIMITS

const TOO_LARGE = `${LOOP_FILE}: the definition is too large or too deep to keep`

/** The body kept for a definition: the decoded one, defaults filled, with no description when none was given. */
function canonicalBody(fields: Fields, description: string, graph: JsonValue): Read<JsonValue> {
  const read = readBodyText(
    JSON.stringify({ ...fields, description, graph, points: fields['points'] ?? [] }),
    BODY_LIMITS,
  )
  if (read.kind !== 'ok') return said(TOO_LARGE)
  const decoded = decodeLoopDefinition(read.value)
  if (!('ok' in decoded)) {
    const { code, reason } = decoded.failure
    return said(code === 'invalid-graph' ? reason : `${LOOP_FILE}: ${reason}`)
  }
  const { description: kept, ...rest } = decoded.ok
  const canonical = readBodyText(
    JSON.stringify(kept === '' ? rest : { ...rest, description: kept }),
    BODY_LIMITS,
  )
  return canonical.kind === 'ok' ? succeed(canonical.value) : said(TOO_LARGE)
}

async function inspect(pkg: PackageReader): Promise<Read<JsonValue>> {
  const read = await readGraphPackage(pkg, FILES)
  if (!('ok' in read)) return read
  return canonicalBody(read.ok.fields, read.ok.description, read.ok.graph)
}

export const loopDefinitionLayout: PackageLayout = Object.freeze({
  namespace: 'loops',
  limits: Object.freeze({ files: 16, fileBytes: 64 * 1024, totalBytes: 128 * 1024 }),
  inspect,
})

const schemaRead = readBodyText(
  '{"kind":"loop-definition-body","properties":{"name":"string","summary":"string","description?":"string","graph":"object","points":"[{name,side,shape,allows?,rewritable?}]"}}',
  {
    maxBytes: 1000,
    maxDepth: 8,
    maxItems: 64,
    maxMembers: 16,
    maxStringLength: 300,
    maxNumberLength: 20,
  },
)
if (schemaRead.kind !== 'ok') throw new TypeError('loop definition schema text is not a document')
const schema: JsonValue = schemaRead.value

function judge(body: unknown, context?: JudgeContext): Judgment {
  const decoded = decodeLoopDefinition(body, context)
  return 'ok' in decoded
    ? { ok: true }
    : Object.freeze({ ok: false, rejected: decoded.failure.code })
}

const ALLOW_TEXT = { rewrite: '可改写', inject: '可提醒', veto: '可否决', ask: '可问人' } as const
const MAX_FACTS = 8

function pointText(point: LoopPointDeclaration): string {
  const side = point.side === 'before' ? '前置' : '后置'
  const allows = point.allows.map(allow =>
    allow === 'rewrite'
      ? `${ALLOW_TEXT.rewrite} ${point.rewritable.map(path => path.join('.')).join('、')}`
      : ALLOW_TEXT[allow],
  )
  return [side, allows.length === 0 ? '只看' : allows.join('，')].join('；')
}

function summaryOf(definition: LoopDefinition): AssetSummary {
  const { points } = definition
  const shown = points.length > MAX_FACTS ? points.slice(0, MAX_FACTS - 1) : points
  const facts = shown.map(point => ({ name: `点 ${point.name}`, text: pointText(point) }))
  const more = points.length - shown.length
  return {
    title: definition.name,
    description: definition.summary,
    facts: more === 0 ? facts : [...facts, { name: '其余的点', text: `还有 ${String(more)} 个` }],
  }
}

function decodedOrThrow(body: unknown, context?: JudgeContext): LoopDefinition {
  const decoded = decodeLoopDefinition(body, context)
  if (!('ok' in decoded))
    throw new TypeError(`loop definition body failed judgment: ${decoded.failure.code}`)
  return decoded.ok
}

const text = { kind: 'text' } as const

/** What one loop definition looks like: the frontmatter of the doc, with the graph of the file beside it. */
const bodyShape: Shape = {
  kind: 'object',
  says: 'one loop definition',
  fields: {
    name: { shape: text, says: 'the name a session takes it by' },
    summary: { shape: text, says: 'what this way of going round is for' },
    description: { shape: text, optional: true, says: 'the body of the doc' },
    graph: { shape: { kind: 'json' }, says: `what ${LOOP_GRAPH_FILE} wrote` },
    points: {
      says: 'the places an extension may be hung, declared by this loop',
      shape: {
        kind: 'array',
        item: {
          kind: 'object',
          fields: {
            name: { shape: text },
            side: { shape: { kind: 'literal', values: ['before', 'after'] } },
            shape: {
              shape: { kind: 'record', value: { kind: 'json' } },
              says: 'the JSON Schema of the object given at this point',
            },
            allows: { shape: { kind: 'array', item: text }, optional: true },
            rewritable: {
              shape: { kind: 'array', item: { kind: 'array', item: text } },
              optional: true,
            },
          },
        },
      },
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

export function loopBodyContract(): SyncBodyContract {
  return {
    category: 'LoopDefinition',
    schema,
    shape: bodyShape,
    judge,
    deriveDeclarations: () => ({ entries: [] }),
    references: () => [],
    summarize: (body, context) => summaryOf(decodedOrThrow(body, context)),
    layout: loopDefinitionLayout,
  }
}
