import ts from '@typescript/typescript6'
import {
  isTestPath,
  type Rule,
  type SourceFile,
  type Violation,
} from '@omne-harness/repo-toolchain/core/rule'
import { nodeName, syntaxOf, visitSyntax } from '@omne-harness/repo-toolchain/core/syntax'

const HOST = 'packages/execution/execution-environment-host-local/src/'
export const PLATFORM_TABLE = `${HOST}host-platform.ts`
const SHARED_SOURCES = [
  HOST,
  'packages/execution/execution-environment-contract/src/',
  'packages/execution/execution-environment-program/src/',
] as const
const PLATFORM_DIRECTORY = /^(?:linux|macos|windows)-[a-z]+\//u
const SYSTEM_NAME = /^(?:linux|mac|macos|darwin|win|win32|windows)(?:[A-Z]|$)/u
const SYSTEMS = new Set(['linux', 'darwin', 'win32'])
/** Options of `node:child_process`, named by Node. */
const NODE_OPTIONS = new Set(['windowsHide', 'windowsVerbatimArguments'])

const isShared = (path: string): boolean =>
  !isTestPath(path) &&
  SHARED_SOURCES.some(source => path.startsWith(source)) &&
  !(path.startsWith(HOST) && PLATFORM_DIRECTORY.test(path.slice(HOST.length)))

const isProcess = (node: ts.Node): boolean =>
  (ts.isIdentifier(node) && node.text === 'process') ||
  (ts.isPropertyAccessExpression(node) && node.name.text === 'process')

const isOsModule = (node: ts.Expression): boolean =>
  ts.isStringLiteralLike(node) && (node.text === 'node:os' || node.text === 'os')

const takesPlatform = (names: ts.ObjectBindingPattern): boolean =>
  names.elements.some(each => nodeName(each.propertyName ?? each.name) === 'platform')

/** Where a file asks which system it runs on. */
function readsSystem(node: ts.Node): boolean {
  if (ts.isPropertyAccessExpression(node))
    return (
      node.name.text === 'platform' &&
      (isProcess(node.expression) || node.expression.getText() === 'os')
    )
  if (ts.isElementAccessExpression(node))
    return (
      ts.isStringLiteralLike(node.argumentExpression) &&
      node.argumentExpression.text === 'platform' &&
      isProcess(node.expression)
    )
  if (ts.isVariableDeclaration(node))
    return (
      ts.isObjectBindingPattern(node.name) &&
      node.initializer !== undefined &&
      isProcess(node.initializer) &&
      takesPlatform(node.name)
    )
  if (ts.isImportDeclaration(node) && isOsModule(node.moduleSpecifier)) {
    const named = node.importClause?.namedBindings
    return (
      named !== undefined &&
      ts.isNamedImports(named) &&
      named.elements.some(each =>
        ['platform', 'type'].includes((each.propertyName ?? each.name).text),
      )
    )
  }
  return false
}

/** A row of the table: a key of the object a constant of the table file is set to. */
const isRow = (member: ts.Node, path: string, name: string): boolean =>
  path === PLATFORM_TABLE &&
  SYSTEMS.has(name) &&
  ts.isObjectLiteralExpression(member.parent) &&
  (ts.isVariableDeclaration(member.parent.parent) ||
    ts.isVariableDeclaration(member.parent.parent.parent))

function shapeName(node: ts.Node): string | undefined {
  if (
    ts.isPropertySignature(node) ||
    ts.isMethodSignature(node) ||
    ts.isPropertyAssignment(node) ||
    ts.isShorthandPropertyAssignment(node) ||
    (ts.isMethodDeclaration(node) && ts.isObjectLiteralExpression(node.parent)) ||
    (ts.isGetAccessorDeclaration(node) && ts.isObjectLiteralExpression(node.parent))
  )
    return nodeName(node.name)
  return undefined
}

function checkFile(id: string, file: SourceFile): Violation[] {
  const syntax = syntaxOf(file)
  const out: Violation[] = []
  visitSyntax(syntax, node => {
    const at = (message: string) => {
      const start = node.getStart(syntax)
      const line = syntax.getLineAndCharacterOfPosition(start).line + 1
      out.push({ rule: id, path: file.path, line, message })
    }
    if (file.path !== PLATFORM_TABLE && readsSystem(node))
      at('共用的文件认了系统；系统只由 host-platform.ts 那张表认，这里从选好的那一行取')
    const name = shapeName(node)
    if (name === undefined || !SYSTEM_NAME.test(name) || NODE_OPTIONS.has(name)) return
    if (!isRow(node, file.path, name))
      at(`形状里有带系统名的字段 ${name}；各系统交出同一种形状，用它的一方不按系统分支`)
  })
  return out
}

export const onePlatformTable: Rule = {
  id: 'one-platform-table',
  source: 'packages/execution/SPEC.md 「宿主提供者」的后端一条',
  description:
    '执行环境的契约、宿主提供者与受限执行域里，认系统的只有平台目录与 host-platform.ts 那张表，交出的形状里没有系统名',
  check: files =>
    files
      .filter(file => isShared(file.path))
      .flatMap(file => checkFile('one-platform-table', file)),
}
