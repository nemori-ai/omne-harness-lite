import ts from '@typescript/typescript6'
import { isTestPath, type Rule, type Violation } from '@omne-harness/repo-toolchain/core/rule'
import { lineAt } from '@omne-harness/repo-toolchain/core/source-text'
import { syntaxOf, visitSyntax } from '@omne-harness/repo-toolchain/core/syntax'

const MEMBER = /(^|\/)session\/(?!session-adapters\/)session[^/]*\/src\//u
const DECLARER = 'mentionSourceName'
const RULE_ID = 'session-no-mention-source-names'
const BUILT =
  '会话的成员自己带了一个点名来源；来源由带来那种对象的领域登记到 session.mention-sources'
const WRITTEN =
  '会话的成员写了一个点名来源的名字；会话不认识任何一种对象，找、核与写给模型的话都交给来源'

const calls = (node: ts.Node): node is ts.CallExpression =>
  ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === DECLARER

function declaredName(node: ts.Node): string | undefined {
  const first = calls(node) ? node.arguments[0] : undefined
  return first !== undefined && ts.isStringLiteralLike(first) ? first.text : undefined
}

const isSource = (node: ts.Node | undefined): boolean =>
  node !== undefined &&
  ((ts.isIdentifier(node) && node.text === 'source') ||
    (ts.isPropertyAccessExpression(node) && node.name.text === 'source'))

/** A name of one word, as of a domain, stands for many things: it is that of a source where it is compared with one or given as one. */
function isUsedAsSource(node: ts.Node): boolean {
  const { parent } = node
  if (ts.isBinaryExpression(parent)) return isSource(parent.left) || isSource(parent.right)
  if (ts.isPropertyAssignment(parent)) return isSource(parent.name)
  return ts.isCaseClause(parent) && isSource(parent.parent.parent.expression)
}

function faultOf(node: ts.Node, names: ReadonlySet<string>): string | undefined {
  if (calls(node)) return BUILT
  if (!ts.isStringLiteralLike(node) || !names.has(node.text) || calls(node.parent)) return undefined
  return node.text.includes('.') || isUsedAsSource(node) ? WRITTEN : undefined
}

export const sessionNoMentionSourceNames: Rule = {
  id: RULE_ID,
  source: 'packages/session/docs/specs/pointing-at-things.md#不变式 · MN-10',
  description:
    '会话的成员（session-adapters 除外）的源码里不出现任何点名来源的名字，也不自己带来源',
  check(files) {
    const names = new Set<string>()
    for (const file of files)
      visitSyntax(syntaxOf(file), node => {
        const name = declaredName(node)
        if (name !== undefined) names.add(name)
      })
    const out: Violation[] = []
    for (const file of files) {
      if (!MEMBER.test(file.path) || isTestPath(file.path)) continue
      const syntax = syntaxOf(file)
      visitSyntax(syntax, node => {
        const message = faultOf(node, names)
        if (message === undefined) return
        const line = lineAt(file.text, node.getStart(syntax))
        out.push({ rule: RULE_ID, path: file.path, line, message })
      })
    }
    return out
  },
}
