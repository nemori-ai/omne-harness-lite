import {
  readBodyText,
  type AssetSummary,
  type SyncBodyContract,
  type JsonValue,
  type JudgeContext,
  type Judgment,
  type PackageLayout,
  type PackageManifestEntry,
  type PackageReader,
} from '@omne-harness/assets'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  entryText,
  frontmatterFields,
  said,
  splitFrontmatter,
  type Fields,
  type Read,
} from './frontmatter.ts'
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

const TOO_LARGE = `${LOOP_FILE}: the definition is too large or too deep to keep`

/** The two files a loop definition is, and nothing else. */
function filesOf(
  entries: readonly PackageManifestEntry[],
): Read<readonly [PackageManifestEntry, PackageManifestEntry]> {
  const declared = entries.find(each => each.path === LOOP_FILE)
  const script = entries.find(each => each.path === LOOP_SCRIPT)
  if (declared === undefined) return said(`the directory has no ${LOOP_FILE} at its root`)
  if (script === undefined) return said(`the directory has no ${LOOP_SCRIPT} at its root`)
  const other = entries.find(each => each !== declared && each !== script)
  return other === undefined
    ? succeed([declared, script])
    : said(
        `a loop definition is ${LOOP_FILE} and ${LOOP_SCRIPT}; the directory also has ${other.path}`,
      )
}

/** The body kept for a definition: the decoded one, defaults filled, with no description when none was given. */
function canonicalBody(fields: Fields, description: string, source: string): Read<JsonValue> {
  const read = readBodyText(
    JSON.stringify({ ...fields, description, source, points: fields['points'] ?? [] }),
    BODY_LIMITS,
  )
  if (read.kind !== 'ok') return said(TOO_LARGE)
  const decoded = decodeLoopDefinition(read.value)
  if (!('ok' in decoded)) {
    const { code, reason } = decoded.failure
    return said(code === 'invalid-source' ? reason : `${LOOP_FILE}: ${reason}`)
  }
  const { description: kept, ...rest } = decoded.ok
  const canonical = readBodyText(
    JSON.stringify(kept === '' ? rest : { ...rest, description: kept }),
    BODY_LIMITS,
  )
  return canonical.kind === 'ok' ? succeed(canonical.value) : said(TOO_LARGE)
}

async function inspect(pkg: PackageReader): Promise<Read<JsonValue>> {
  const manifest = await pkg.manifest()
  if (!('ok' in manifest)) return fail({ kind: 'source-failed', failure: manifest.failure })
  const files = filesOf(manifest.ok.entries)
  if (!('ok' in files)) return files
  const [declared, script] = files.ok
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
  return 'ok' in fields ? canonicalBody(fields.ok, parts.rest.trim(), source.ok) : fields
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

export function loopBodyContract(): SyncBodyContract {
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
