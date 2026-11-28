import {
  readBodyText,
  type AssetSummary,
  type BodyContract,
  type JsonValue,
  type JudgeContext,
  type Judgment,
  type PackageLayout,
  type PackageReader,
} from '@omne-harness/assets'
import { fail, succeed } from '@omne-harness/operation-result'
import { entryText, frontmatterFields, said, splitFrontmatter, type Read } from './frontmatter.ts'
import {
  LOOP_FILE,
  LOOP_SCRIPT,
  decodeLoopDefinition,
  type LoopDefinition,
  type LoopPointDeclaration,
} from './loop-definition.ts'

const FIELDS = ['name', 'summary', 'points']
const BODY_LIMITS = Object.freeze({
  maxBytes: 512 * 1024,
  maxDepth: 32,
  maxItems: 4096,
  maxMembers: 256,
  maxStringLength: 65_536,
  maxNumberLength: 32,
})

async function inspect(pkg: PackageReader): Promise<Read<JsonValue>> {
  const manifest = await pkg.manifest()
  if (!('ok' in manifest)) return fail({ kind: 'source-failed', failure: manifest.failure })
  const { entries } = manifest.ok
  const declared = entries.find(each => each.path === LOOP_FILE)
  const script = entries.find(each => each.path === LOOP_SCRIPT)
  if (declared === undefined) return said(`the directory has no ${LOOP_FILE} at its root`)
  if (script === undefined) return said(`the directory has no ${LOOP_SCRIPT} at its root`)
  const other = entries.find(each => each !== declared && each !== script)
  if (other !== undefined)
    return said(
      `a loop definition is ${LOOP_FILE} and ${LOOP_SCRIPT}; the directory also has ${other.path}`,
    )
  const text = await entryText(pkg, declared)
  if (!('ok' in text)) return text
  const source = await entryText(pkg, script)
  if (!('ok' in source)) return source
  const parts = splitFrontmatter(text.ok)
  if (parts === undefined)
    return said(
      `${LOOP_FILE} has no frontmatter: it starts with a line of three dashes, then the fields, then a line of three dashes`,
    )
  const fields = frontmatterFields(LOOP_FILE, parts.yaml, FIELDS)
  if (!('ok' in fields)) return fields
  const description = parts.rest.trim()
  const body = readBodyText(
    JSON.stringify({
      name: fields.ok['name'],
      summary: fields.ok['summary'],
      ...(description === '' ? {} : { description }),
      source: source.ok,
      points: fields.ok['points'] ?? [],
    }),
    BODY_LIMITS,
  )
  if (body.kind !== 'ok')
    return said(`${LOOP_FILE}: the definition is too large or too deep to keep`)
  const decoded = decodeLoopDefinition(body.value)
  if (!('ok' in decoded)) {
    const { code, reason } = decoded.failure
    return said(code === 'invalid-source' ? reason : `${LOOP_FILE}: ${reason}`)
  }
  const { description: kept, ...rest } = decoded.ok
  const canonical = readBodyText(
    JSON.stringify(kept === '' ? rest : { ...rest, description: kept }),
    BODY_LIMITS,
  )
  return canonical.kind === 'ok'
    ? succeed(canonical.value)
    : said(`${LOOP_FILE}: the definition is too large or too deep to keep`)
}

export const loopDefinitionLayout: PackageLayout = Object.freeze({
  namespace: 'loops',
  limits: Object.freeze({ files: 16, fileBytes: 64 * 1024, totalBytes: 128 * 1024 }),
  inspect,
})

const schemaRead = readBodyText(
  '{"kind":"loop-definition-body","properties":{"name":"string","summary":"string","description?":"string","source":"string","points":"[{name,side,shape,allows?,rewritable?}]"}}',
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

const ALLOW_TEXT = { rewrite: '可改写', veto: '可否决', ask: '可问人' } as const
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

export function loopBodyContract(): BodyContract {
  return {
    category: 'LoopDefinition',
    schema,
    judge,
    deriveDeclarations: () => ({ entries: [] }),
    references: () => [],
    summarize: (body, context) => summaryOf(decodedOrThrow(body, context)),
    layout: loopDefinitionLayout,
  }
}
