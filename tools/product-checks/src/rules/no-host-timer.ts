import ts from '@typescript/typescript6'
import { isTestPath, type Rule, type Violation } from '@omne-harness/repo-toolchain/core/rule'
import { lineAt } from '@omne-harness/repo-toolchain/core/source-text'
import { syntaxOf, visitSyntax } from '@omne-harness/repo-toolchain/core/syntax'
import { HOST_TIMERS } from './no-host-timer.baseline.ts'

const SCANNED = /^(?:packages\/[^/]+\/[^/]+|apps\/[^/]+)\/src\//u
const TEST_SUPPORT = /\/src\/testing[-./]/u
const SYSTEM_SOURCE = 'packages/assembly/time-source/src/system.ts'
const BASELINE = 'tools/product-checks/src/rules/no-host-timer.baseline.ts'

const MENTIONED = /setTimeout|setInterval|AbortSignal/u
const STARTS = new Set(['setTimeout', 'setInterval'])
const GLOBALS = new Set(['globalThis', 'window', 'self', 'global'])
const TIMER_MODULES = new Set(['timers', 'timers/promises', 'node:timers', 'node:timers/promises'])

type Names = Readonly<{
  /** What starts a timer when it is used as a value. */
  starts: ReadonlySet<string>
  /** What a start is a member of. */
  owners: ReadonlySet<string>
}>

/** Takes the names a file gives the timers of the host: imported under another name, or hidden by a name of its own. */
function namesIn(syntax: ts.SourceFile): Names {
  const starts = new Set(STARTS)
  const owners = new Set(GLOBALS)
  const own = (name: ts.Node | undefined): void => {
    if (name !== undefined && ts.isIdentifier(name)) starts.delete(name.text)
  }
  visitSyntax(syntax, node => {
    if (ts.isParameter(node) || ts.isBindingElement(node) || ts.isVariableDeclaration(node))
      own(node.name)
    if (ts.isFunctionDeclaration(node)) own(node.name)
  })
  for (const statement of syntax.statements) {
    if (!ts.isImportDeclaration(statement) || statement.importClause === undefined) continue
    const isTimers =
      ts.isStringLiteral(statement.moduleSpecifier) &&
      TIMER_MODULES.has(statement.moduleSpecifier.text)
    const { name, namedBindings } = statement.importClause
    if (isTimers && name !== undefined) owners.add(name.text)
    if (namedBindings === undefined) continue
    if (ts.isNamespaceImport(namedBindings)) {
      if (isTimers) owners.add(namedBindings.name.text)
      continue
    }
    for (const { name: local, propertyName } of namedBindings.elements) {
      own(local)
      if (isTimers && STARTS.has((propertyName ?? local).text)) starts.add(local.text)
    }
  }
  return { starts, owners }
}

const memberOf = (node: ts.PropertyAccessExpression | ts.ElementAccessExpression) => {
  if (ts.isPropertyAccessExpression(node)) return node.name.text
  return ts.isStringLiteralLike(node.argumentExpression) ? node.argumentExpression.text : undefined
}

/** A name that is not a value here: a member, a key, an import, a type. */
function isOnlyNamed(node: ts.Identifier): boolean {
  const { parent } = node
  if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent)) return true
  if (ts.isTypeQueryNode(parent) || ts.isTypeOfExpression(parent)) return true
  if (ts.isBindingElement(parent)) return parent.initializer !== node
  const isNaming =
    ts.isPropertyAccessExpression(parent) ||
    ts.isPropertyAssignment(parent) ||
    ts.isTypeElement(parent) ||
    ts.isClassElement(parent)
  return isNaming && parent.name === node
}

/** Where a file takes a timer of the host: each use of one as a value, called there or handed on. */
export function hostTimers(syntax: ts.SourceFile): readonly number[] {
  const { starts, owners } = namesIn(syntax)
  const at: number[] = []
  visitSyntax(syntax, node => {
    const isStart =
      ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)
        ? ts.isIdentifier(node.expression) &&
          ((owners.has(node.expression.text) && STARTS.has(memberOf(node) ?? '')) ||
            (node.expression.text === 'AbortSignal' && memberOf(node) === 'timeout'))
        : ts.isIdentifier(node) && starts.has(node.text) && !isOnlyNamed(node)
    if (isStart) at.push(node.getStart(syntax))
  })
  return at
}

export function createNoHostTimer(known: Readonly<Record<string, number>>): Rule {
  return {
    id: 'no-host-timer',
    source: 'docs/architecture/runtime/time.md#和各领域的关系',
    description:
      '产品源码不直接起宿主的定时器，等待经装配交来的时间源；已有的逐份记在名单里，只减不增',
    check(files) {
      const out: Violation[] = []
      const scanned = files.filter(
        ({ path }) => SCANNED.test(path) && !isTestPath(path) && !TEST_SUPPORT.test(path),
      )
      const standing = new Set<string>()
      for (const file of scanned) {
        if (file.path === SYSTEM_SOURCE) continue
        const at = MENTIONED.test(file.text) ? hostTimers(syntaxOf(file)) : []
        if (at.length > 0) standing.add(file.path)
        const allowed = Object.hasOwn(known, file.path) ? (known[file.path] ?? 0) : 0
        for (const index of at.slice(allowed))
          out.push({
            rule: this.id,
            path: file.path,
            line: lineAt(file.text, index),
            message: `直接起了宿主的定时器，这一份共 ${String(at.length)} 处，名单 ${String(allowed)} 处；等待经时间源的 after 或 at，模拟时间才带得动它`,
          })
        if (at.length > 0 && at.length < allowed)
          out.push({
            rule: this.id,
            path: BASELINE,
            line: 1,
            message: `${file.path} 只剩 ${String(at.length)} 处，把名单里的 ${String(allowed)} 收紧到它`,
          })
      }
      // The list is of the repository that has the system time source: a part of it, or another one, is not asked for it.
      const isWhole = scanned.some(({ path }) => path === SYSTEM_SOURCE)
      for (const path of isWhole ? Object.keys(known) : [])
        if (!standing.has(path))
          out.push({
            rule: this.id,
            path: BASELINE,
            line: 1,
            message: `${path} 不再起宿主的定时器，从名单里删掉它`,
          })
      return out
    },
  }
}

export const noHostTimer: Rule = createNoHostTimer(HOST_TIMERS)
