import ts from '@typescript/typescript6'
import { isTestPath, type Rule, type Violation } from '@omne-harness/repo-toolchain/core/rule'
import { lineAt } from '@omne-harness/repo-toolchain/core/source-text'
import { syntaxOf, visitSyntax } from '@omne-harness/repo-toolchain/core/syntax'
import { localBinding, originalName } from './local-binding.ts'
import { HOST_TIMERS } from './no-host-timer.baseline.ts'

const SCANNED = /^(?:packages\/[^/]+\/[^/]+|apps\/harness-server)\/src\//u
/** What runs in a page is given no time source. */
const PAGE = /^packages\/(?:frontend\/|[^/]+\/[^/]+-ui\/)/u
const TEST_SUPPORT = /\/src\/testing[-./]/u
const SYSTEM_SOURCE = 'packages/assembly/time-source/src/system.ts'
const BASELINE = 'tools/product-checks/src/rules/no-host-timer.baseline.ts'

const MENTIONED = /setTimeout|setInterval|AbortSignal/u
const STARTS = new Set(['setTimeout', 'setInterval'])
const GLOBALS = new Set(['globalThis', 'window', 'self', 'global'])
const TIMER_MODULES = new Set(['timers', 'timers/promises', 'node:timers', 'node:timers/promises'])

const isTimerImport = (binding: ts.Node): boolean => {
  const from = ts.findAncestor(binding, ts.isImportDeclaration)?.moduleSpecifier
  return from !== undefined && ts.isStringLiteral(from) && TIMER_MODULES.has(from.text)
}

/** The host's own `setTimeout` or `setInterval`, by its global name or as it was imported. */
function isStart(name: ts.Identifier): boolean {
  const binding = localBinding(name)
  if (binding === undefined) return STARTS.has(name.text)
  if (!ts.isImportSpecifier(binding)) return false
  return isTimerImport(binding) && STARTS.has((binding.propertyName ?? binding.name).text)
}

/** What the timers are members of: the global object, a module of timers, or a name given to one. */
function isOwner(expression: ts.Expression): boolean {
  const name = originalName(expression)
  if (name === undefined) return false
  const binding = localBinding(name)
  if (binding === undefined) return GLOBALS.has(name.text)
  return (ts.isNamespaceImport(binding) || ts.isImportClause(binding)) && isTimerImport(binding)
}

/** `const { setTimeout: later } = globalThis` */
function isTakenOut(element: ts.BindingElement): boolean {
  const { parent: pattern, propertyName, name } = element
  const taken = propertyName ?? name
  return (
    ts.isVariableDeclaration(pattern.parent) &&
    pattern.parent.initializer !== undefined &&
    ts.isIdentifier(taken) &&
    STARTS.has(taken.text) &&
    isOwner(pattern.parent.initializer)
  )
}

function isMember(node: ts.PropertyAccessExpression | ts.ElementAccessExpression): boolean {
  const member = ts.isPropertyAccessExpression(node)
    ? node.name.text
    : ts.isStringLiteralLike(node.argumentExpression)
      ? node.argumentExpression.text
      : ''
  if (STARTS.has(member)) return isOwner(node.expression)
  const { expression: owner } = node
  return member === 'timeout' && ts.isIdentifier(owner) && owner.text === 'AbortSignal'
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
  const at: number[] = []
  const isTaken = (node: ts.Node): boolean => {
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node))
      return isMember(node)
    if (ts.isBindingElement(node)) return isTakenOut(node)
    return ts.isIdentifier(node) && !isOnlyNamed(node) && isStart(node)
  }
  visitSyntax(syntax, node => {
    if (isTaken(node)) at.push(node.getStart(syntax))
  })
  return at
}

const INSTEAD =
  '改用装配交来的 TimeSource（@omne-harness/time-source）：过多久用 after 或 sleep，到几点用 at 或 waitUntil，周期用 every，到点中止的信号用 after 中止自己的 AbortController；' +
  '服务端的行从入口的时间源取，领域实现从自己的时钟端口取。' +
  `只有拿不到时间源的才进名单：跑在自己起的子进程或 Worker 里的、跑在客户端的；在 ${BASELINE} 写上路径与处数，PR 里说明是哪一种`

export function createNoHostTimer(known: Readonly<Record<string, number>>): Rule {
  return {
    id: 'no-host-timer',
    source: 'docs/architecture/runtime/time.md#和各领域的关系',
    description:
      '服务端与领域实现不直接起宿主的定时器，等待经装配交来的时间源；已有的逐份记在名单里，只减不增，拿不到时间源的除外',
    check(files) {
      const out: Violation[] = []
      const scanned = files.filter(
        ({ path }) =>
          SCANNED.test(path) && !PAGE.test(path) && !isTestPath(path) && !TEST_SUPPORT.test(path),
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
            message: `直接起了宿主的定时器，这一份共 ${String(at.length)} 处，名单 ${String(allowed)} 处。${INSTEAD}`,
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
