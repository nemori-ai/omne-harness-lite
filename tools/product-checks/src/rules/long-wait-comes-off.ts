import ts from '@typescript/typescript6'
import { isTestPath, type Rule, type Violation } from '@omne-harness/repo-toolchain/core/rule'
import { lineAt } from '@omne-harness/repo-toolchain/core/source-text'
import { syntaxOf, visitSyntax } from '@omne-harness/repo-toolchain/core/syntax'

const RULE_ID = 'long-wait-comes-off'
const TEST_SUPPORT = /\/(?:testing|conformance|lab|computer-testbed)[-./]/u

/** The waits that may stay, by file and the function they stand in: `once`, one wait or a few in the life of what is waited on; `same-life`, what is waited on ends with the wait. */
export const WAITS_THAT_STAY: ReadonlyMap<
  string,
  Readonly<{ why: 'once' | 'same-life'; because: string }>
> = new Map([
  [
    'apps/harness-server/src/daemon-supervision.ts#fallen',
    { why: 'once', because: '每有一个子进程结束或启动才等一次' },
  ],
  [
    'apps/harness-server/src/daemon-supervision.ts#stopAsked',
    { why: 'once', because: '守护进程一生只在几步里等它的停止' },
  ],
  [
    'apps/harness-server/src/rows/governance/tenant-host.ts#close',
    { why: 'once', because: '一个宿主只关一次' },
  ],
  [
    'packages/execution/execution-environment-host-local/src/host-retained-processes.ts#watchClosure',
    { why: 'same-life', because: '信号就是这个作用域的关闭' },
  ],
  [
    'packages/model/model/src/receive.ts#nextRead',
    { why: 'same-life', because: '在途的那次读随流的下一帧落定' },
  ],
  [
    'packages/storage/sqlite-provider/src/close.ts#sleep',
    { why: 'same-life', because: '信号只为这一次关闭而造' },
  ],
  [
    'packages/storage/sqlite-provider/src/service.ts#serveStorage',
    { why: 'once', because: '一个进程的存储服务只挂一个' },
  ],
  [
    'packages/tool/tool-host-local/src/change-telling.ts#createChangeTelling',
    { why: 'once', because: '一个进程的告知者只挂一个' },
  ],
  [
    'packages/tool/tool-host-local/src/execution-environment.ts#resolve',
    { why: 'same-life', because: '信号就是这份账本所属准备的关闭' },
  ],
  [
    'packages/tool/tool/src/body-write-scope.ts#close',
    { why: 'once', because: '一个写入范围只关一次' },
  ],
])

/** A scan names a file from the root it was given: `packages`, `apps` or the repository. */
const isAt = (at: string, path: string): boolean => `/${at.split('#')[0]!}`.endsWith(`/${path}`)

const nameIn = (name: ts.Node | undefined): string | undefined =>
  name !== undefined && (ts.isIdentifier(name) || ts.isPrivateIdentifier(name))
    ? name.text
    : undefined

/** The nearest function that has a name: its own, or that of what it is the value of. */
function standsIn(node: ts.Node): string {
  for (let at: ts.Node | undefined = node.parent; at !== undefined; at = at.parent) {
    if (!ts.isFunctionLike(at)) continue
    const { parent } = at
    const name =
      nameIn(at.name) ??
      (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent)
        ? nameIn(parent.name)
        : undefined)
    if (name !== undefined) return name
  }
  return ''
}

const methodOf = (node: ts.CallExpression): string | undefined =>
  ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : undefined

/** What a listener is put on and taken off in: the outermost function, or the class whose methods share it. */
function unitOf(node: ts.Node): ts.Node {
  let unit: ts.Node = node.getSourceFile()
  for (let at: ts.Node | undefined = node.parent; at !== undefined; at = at.parent)
    if (ts.isFunctionLike(at) || ts.isClassLike(at)) unit = at
  return unit
}

const isOnAbort = (node: ts.CallExpression): boolean => {
  const [event] = node.arguments
  return event !== undefined && ts.isStringLiteralLike(event) && event.text === 'abort'
}

function some(root: ts.Node, holds: (node: ts.Node) => boolean): boolean {
  return holds(root) || (ts.forEachChild(root, child => some(child, holds) || undefined) ?? false)
}

const comesOff = (unit: ts.Node): boolean =>
  some(
    unit,
    node =>
      ts.isCallExpression(node) && methodOf(node) === 'removeEventListener' && isOnAbort(node),
  )

/** `made.signal` of an AbortController this very unit makes. */
function isOfItsOwn(node: ts.CallExpression, unit: ts.Node): boolean {
  const target = (node.expression as ts.PropertyAccessExpression).expression
  if (!ts.isPropertyAccessExpression(target) || target.name.text !== 'signal') return false
  const maker = target.expression
  return (
    ts.isIdentifier(maker) &&
    some(
      unit,
      at =>
        ts.isVariableDeclaration(at) &&
        ts.isIdentifier(at.name) &&
        at.name.text === maker.text &&
        at.initializer !== undefined &&
        ts.isNewExpression(at.initializer) &&
        at.initializer.expression.getText() === 'AbortController',
    )
  )
}

const rootOf = (node: ts.Expression): ts.Expression =>
  ts.isPropertyAccessExpression(node) || ts.isNonNullExpression(node)
    ? rootOf(node.expression)
    : node

function nearestFunction(node: ts.Node): ts.Node {
  for (let at: ts.Node | undefined = node.parent; at !== undefined; at = at.parent)
    if (ts.isFunctionLike(at)) return at
  return node.getSourceFile()
}

/** A promise given by name that the function the race stands in neither made nor was given. */
function isFromOutside(entrant: ts.Expression, race: ts.Node): boolean {
  const root = rootOf(entrant)
  if (root.kind === ts.SyntaxKind.ThisKeyword) return true
  if (!ts.isIdentifier(root)) return false
  const name = root.text
  return !some(
    nearestFunction(race),
    at =>
      (ts.isVariableDeclaration(at) || ts.isParameter(at) || ts.isBindingElement(at)) &&
      some(at.name, part => ts.isIdentifier(part) && part.text === name),
  )
}

function faultOf(node: ts.CallExpression): string | undefined {
  const method = methodOf(node)
  if (method === 'addEventListener' && isOnAbort(node)) {
    const unit = unitOf(node)
    return comesOff(unit) || isOfItsOwn(node, unit)
      ? undefined
      : '挂在取消信号上的监听没有摘下来的地方；等到了也要摘，用 time-source 的 sleep、waitUntil、unlessAborted，或在同一个函数、同一个类里 removeEventListener'
  }
  if (node.expression.getText() !== 'Promise.race') return undefined
  const [entrants] = node.arguments
  return entrants !== undefined &&
    ts.isArrayLiteralExpression(entrants) &&
    entrants.elements.some(entrant => isFromOutside(entrant, node))
    ? '与函数外面的承诺赛跑：它不落定，每次的结果就都留着；把它换成取消信号，用 time-source 的 unlessAborted'
    : undefined
}

export const longWaitComesOff: Rule = {
  id: RULE_ID,
  source: 'docs/architecture/cross-cutting-concepts.md#进程替工作持有的东西',
  description:
    '挂在取消信号上的监听要有摘下来的地方，短的等待不与活得更久的承诺反复赛跑；只等一次或同寿的登记在 WAITS_THAT_STAY',
  check(files) {
    const out: Violation[] = []
    for (const file of files) {
      if (isTestPath(file.path) || TEST_SUPPORT.test(file.path)) continue
      const registered = [...WAITS_THAT_STAY.keys()].filter(at => isAt(at, file.path))
      if (registered.length === 0 && !/addEventListener|Promise\.race/u.test(file.text)) continue
      const syntax = syntaxOf(file)
      const used = new Set<string>()
      visitSyntax(syntax, node => {
        if (!ts.isCallExpression(node)) return
        const message = faultOf(node)
        if (message === undefined) return
        const name = standsIn(node)
        const entry = registered.find(at => at.endsWith(`#${name}`))
        if (entry !== undefined) return void used.add(entry)
        const line = lineAt(file.text, node.getStart(syntax))
        out.push({ rule: RULE_ID, path: file.path, line, message })
      })
      for (const at of registered)
        if (!used.has(at))
          out.push({
            rule: RULE_ID,
            path: file.path,
            line: 1,
            message: `WAITS_THAT_STAY 里的 ${at} 已经没有这样的等待，删掉这条登记`,
          })
    }
    return out
  },
}
