import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import ts from '@typescript/typescript6'
import {
  isTestPath,
  type Rule,
  type SourceFile,
  type Violation,
} from '@omne-harness/repo-toolchain/core/rule'
import { lineAt } from '@omne-harness/repo-toolchain/core/source-text'
import { syntaxOf } from '@omne-harness/repo-toolchain/core/syntax'

export const HELD_LIMITS_REGISTRY = 'apps/harness-server/src/local/held-limits.json'
const OPERATOR_DEFAULTS = 'apps/harness-server/src/local/operator-defaults.ts'
const DISTRIBUTION = 'apps/harness-server/config/serve.distribution.json'
const ROW_SOURCE = /^apps\/harness-server\/src\/rows\/.+\.ts$/u
const RULE = 'held-limits-registered'
const RULE_TEXT = '规则见 docs/architecture/cross-cutting-concepts.md「上限与占用」'

const HELD_WORDS = new Set([
  'admission',
  'bindings',
  'capacity',
  'claims',
  'concurrency',
  'concurrent',
  'connections',
  'global',
  'lease',
  'leases',
  'observers',
  'pending',
  'processes',
  'queue',
  'queued',
  'records',
  'requests',
  'retained',
  'slots',
  'total',
  'unacknowledged',
  'workers',
])
const HELD_PAIRS = [
  ['in', 'flight'],
  ['max', 'open'],
  ['per', 'tenant'],
  ['per', 'login'],
  ['per', 'instance'],
] as const
const TIME_UNITS = new Set(['ms', 'seconds', 'minutes'])
const FIVE_THINGS = ['holds', 'taken', 'returned', 'whenFull', 'guard'] as const
const PLACED = new Set<string>(['taken', 'returned', 'guard'])
const PLACE = /`([^`#\s]+)#([^`]+)`/gu

type Field = Readonly<{ file: string; field: string; line: number; roots: readonly string[] }>
type Entry = Readonly<Record<string, unknown>>

function words(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/gu, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/gu, '$1 $2')
    .toLowerCase()
    .split(/[\s_-]+/u)
    .filter(word => word !== '')
}

/** A count or byte budget whose name says it bounds something held; a duration never is one. */
export function looksHeld(name: string): boolean {
  const parts = words(name)
  if (parts.length === 0 || TIME_UNITS.has(parts.at(-1)!)) return false
  if (parts.some(word => HELD_WORDS.has(word))) return true
  return parts.some((word, at) =>
    HELD_PAIRS.some(([first, second]) => word === first && parts[at + 1] === second),
  )
}

function nameOf(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name))
    return name.text
  return undefined
}

/** The dotted path of a property: the enclosing properties, a `['row', {...}]` pair, then the declaration. */
function pathOf(node: ts.Node, name: string): string {
  const names = [name]
  for (let at: ts.Node = node.parent; !ts.isSourceFile(at); at = at.parent) {
    if (ts.isPropertyAssignment(at)) {
      const outer = nameOf(at.name)
      if (outer !== undefined) names.unshift(outer)
    } else if (
      ts.isArrayLiteralExpression(at) &&
      at.elements.length === 2 &&
      ts.isStringLiteral(at.elements[0]!)
    ) {
      names.unshift(at.elements[0].text)
    } else if (ts.isVariableDeclaration(at) && ts.isIdentifier(at.name)) {
      names.unshift(at.name.text)
      break
    } else if (ts.isFunctionDeclaration(at) && at.name !== undefined) {
      names.unshift(at.name.text)
      break
    }
  }
  return names.join('.')
}

function isNumeric(expr: ts.Expression): boolean {
  if (
    ts.isParenthesizedExpression(expr) ||
    ts.isAsExpression(expr) ||
    ts.isSatisfiesExpression(expr)
  )
    return isNumeric(expr.expression)
  if (ts.isNumericLiteral(expr) || ts.isIdentifier(expr) || ts.isPropertyAccessExpression(expr))
    return true
  if (ts.isPrefixUnaryExpression(expr)) return isNumeric(expr.operand)
  if (ts.isBinaryExpression(expr)) return isNumeric(expr.left) && isNumeric(expr.right)
  return (
    ts.isCallExpression(expr) &&
    ts.isPropertyAccessExpression(expr.expression) &&
    ts.isIdentifier(expr.expression.expression) &&
    expr.expression.expression.text === 'Math'
  )
}

/** The names a value is computed from: the leftmost identifier of each access, `Math` aside. */
function rootsOf(expr: ts.Expression): string[] {
  const roots = new Set<string>()
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node)) {
      visit(node.expression)
      return
    }
    if (ts.isIdentifier(node)) {
      if (node.text !== 'Math') roots.add(node.text)
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(expr)
  return [...roots]
}

function zodDefault(expr: ts.Expression): ts.Expression | undefined {
  if (
    ts.isCallExpression(expr) &&
    ts.isPropertyAccessExpression(expr.expression) &&
    expr.expression.name.text === 'default' &&
    expr.arguments.length === 1
  )
    return expr.arguments[0]
  return undefined
}

function sourceFields(file: SourceFile, zod: boolean): Field[] {
  const syntax = syntaxOf(file)
  const found: Field[] = []
  const visit = (node: ts.Node): void => {
    let name: string | undefined
    let value: ts.Expression | undefined
    if (ts.isPropertyAssignment(node)) {
      name = nameOf(node.name)
      value = zod ? zodDefault(node.initializer) : node.initializer
    } else if (ts.isShorthandPropertyAssignment(node) && !zod) {
      name = node.name.text
      value = node.name
    }
    if (name !== undefined && value !== undefined && isNumeric(value)) {
      found.push({
        file: file.path,
        field: pathOf(node, name),
        line: lineAt(file.text, node.getStart(syntax)),
        roots: rootsOf(value),
      })
    }
    ts.forEachChild(node, visit)
  }
  visit(syntax)
  return found
}

function distributionFields(text: string): Field[] | string {
  let rows: unknown
  try {
    rows = (JSON.parse(text) as { rows?: unknown }).rows
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  if (!Array.isArray(rows)) return '没有 rows 列表'
  const found: Field[] = []
  const visit = (value: unknown, path: string): void => {
    if (typeof value === 'number') {
      const at = text.indexOf(`"${path.slice(path.lastIndexOf('.') + 1)}"`)
      found.push({
        file: DISTRIBUTION,
        field: path,
        line: at < 0 ? 1 : lineAt(text, at),
        roots: [],
      })
    } else if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      for (const [key, inner] of Object.entries(value)) visit(inner, `${path}.${key}`)
    }
  }
  for (const row of rows as { id?: unknown; config?: unknown }[])
    if (typeof row?.id === 'string') visit(row.config, row.id)
  return found
}

function said(entry: Entry, key: string): string {
  const value = entry[key]
  return typeof value === 'string' ? value.trim() : ''
}

function readEntries(registry: string | undefined): Entry[] | string {
  try {
    const parsed = JSON.parse(registry ?? '') as { limits?: unknown }
    if (!Array.isArray(parsed.limits)) return '没有 limits 列表'
    return parsed.limits as Entry[]
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

function entryFindings(
  entry: Entry,
  field: Field,
  byPath: ReadonlyMap<string, SourceFile>,
): string[] {
  const name = field.field
  const found: string[] = []
  for (const thing of FIVE_THINGS) {
    const text = said(entry, thing)
    if (text === '') {
      found.push(
        `${name} 的登记缺「${thing}」；占用上限要写明占什么、在哪里占、在哪里还、满了怎样答复、哪条用例守它`,
      )
      continue
    }
    if (!PLACED.has(thing)) continue
    const places = [...text.matchAll(PLACE)]
    if (places.length === 0)
      found.push(`${name} 的「${thing}」没有点名代码位置；写成 \`<路径>#<文件里的原文>\``)
    for (const [, path, quoted] of places) {
      const target = byPath.get(path!)
      if (target === undefined) found.push(`${name} 的「${thing}」点名的 ${path} 不存在`)
      else if (thing === 'guard' && !isTestPath(path!))
        found.push(`${name} 的「guard」点名的 ${path} 不是用例文件`)
      else if (!target.text.includes(quoted!))
        found.push(`${name} 的「${thing}」：${path} 里没有「${quoted}」`)
    }
  }
  if (field.roots.length > 0) {
    const derived = said(entry, 'derivedFrom')
    if (derived === '')
      found.push(`${name} 由 ${field.roots.join('、')} 算出，登记的「derivedFrom」要写明推出关系`)
    else
      for (const root of field.roots)
        if (!derived.includes(root)) found.push(`${name} 的「derivedFrom」没有提到 ${root}`)
  }
  return found
}

export function checkHeldLimits(
  files: readonly SourceFile[],
  registry: string | undefined,
  distribution: string | undefined,
): Violation[] {
  const out: Violation[] = []
  const report = (path: string, line: number, message: string): void => {
    out.push({ rule: RULE, path, line, message })
  }
  const entries = readEntries(registry)
  if (typeof entries === 'string') {
    report(
      HELD_LIMITS_REGISTRY,
      1,
      `占用上限的登记读不出（${entries}）；它是一份 { "limits": [...] } 的 JSON。${RULE_TEXT}`,
    )
    return out
  }
  const fields: Field[] = []
  for (const file of files) {
    if (file.path === OPERATOR_DEFAULTS) fields.push(...sourceFields(file, false))
    else if (ROW_SOURCE.test(file.path) && !isTestPath(file.path))
      fields.push(...sourceFields(file, true))
  }
  if (distribution !== undefined) {
    const given = distributionFields(distribution)
    if (typeof given === 'string')
      report(DISTRIBUTION, 1, `发行配置读不出（${given}），其中的占用上限没有核。${RULE_TEXT}`)
    else fields.push(...given)
  }
  const key = (file: string, field: string): string => `${file} ${field}`
  const known = new Map(fields.map(field => [key(field.file, field.field), field]))
  const byPath = new Map(files.map(file => [file.path, file]))
  const registryText = registry ?? ''
  const registered = new Set<string>()

  for (const entry of entries) {
    const file = said(entry, 'file')
    const name = said(entry, 'field')
    const at = registryText.indexOf(`"${name}"`)
    const fail = (message: string): void =>
      report(HELD_LIMITS_REGISTRY, at < 0 ? 1 : lineAt(registryText, at), message)
    if (registered.has(key(file, name))) fail(`${name} 登记了两次；一个字段只登记一条`)
    registered.add(key(file, name))
    const card = said(entry, 'card')
    if (card !== '' && !/^#\d+$/u.test(card)) fail(`${name} 的「card」要写成 #<卡号>`)
    if (card !== '' && said(entry, 'onClose') === '')
      fail(`${name} 写了卡号，没写卡关闭时这条登记怎样处理（「onClose」）`)
    const field = known.get(key(file, name))
    if (field === undefined) {
      if (card === '')
        fail(`${name} 登记了，发行缺省里已没有这个字段（${file}）；字段删了，登记一并删掉`)
    } else if ('notHeld' in entry) {
      if (said(entry, 'notHeld') === '') fail(`${name} 的「notHeld」要写明为什么它不是占用上限`)
    } else {
      for (const message of entryFindings(entry, field, byPath)) fail(message)
    }
  }

  for (const field of fields) {
    const name = field.field.slice(field.field.lastIndexOf('.') + 1)
    if (looksHeld(name) && !registered.has(key(field.file, field.field)))
      report(
        field.file,
        field.line,
        `${field.field} 像一个占用上限，没有登记；在 ${HELD_LIMITS_REGISTRY} 写明占什么、在哪里占、在哪里还、满了怎样答复、哪条用例守它，不是占用上限的写「notHeld」与理由。${RULE_TEXT}`,
      )
  }
  return out
}

function subjectRoot(): string | undefined {
  let root = resolve(process.env['OMNE_SUBJECT_ROOT'] ?? '.')
  while (!existsSync(join(root, OPERATOR_DEFAULTS))) {
    const parent = dirname(root)
    if (parent === root) return undefined
    root = parent
  }
  return root
}

function readOptional(root: string, path: string): string | undefined {
  const full = join(root, path)
  return existsSync(full) ? readFileSync(full, 'utf8') : undefined
}

export const heldLimitsRegistered: Rule = {
  id: RULE,
  source: 'docs/architecture/cross-cutting-concepts.md#上限与占用',
  description:
    '发行缺省里名字像占用上限的数值字段都登记了占什么、在哪里占、在哪里还、满了怎样答复与守它的用例；由别的数算出的写明推出关系',
  check(files) {
    if (!files.some(file => file.path === OPERATOR_DEFAULTS)) return []
    const inMemory = files.find(file => file.path === HELD_LIMITS_REGISTRY)
    if (inMemory !== undefined)
      return checkHeldLimits(
        files,
        inMemory.text,
        files.find(file => file.path === DISTRIBUTION)?.text,
      )
    const root = subjectRoot()
    if (root === undefined) return []
    return checkHeldLimits(
      files,
      readOptional(root, HELD_LIMITS_REGISTRY),
      readOptional(root, DISTRIBUTION),
    )
  },
}
