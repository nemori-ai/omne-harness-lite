import { isTestPath, type Rule, type Violation } from '@omne-harness/repo-toolchain/core/rule'
import ts from '@typescript/typescript6'
import { COMMIT_KIND_ONLY } from './commit-answer-told-apart.baseline.ts'
import { localValue } from './local-binding.ts'

type Known = Readonly<Record<string, number>>

function unwrapped(expression: ts.Expression): ts.Expression {
  return ts.isParenthesizedExpression(expression) ||
    ts.isAwaitExpression(expression) ||
    ts.isAsExpression(expression)
    ? unwrapped(expression.expression)
    : expression
}

function lastName(expression: ts.Expression): string {
  const named = unwrapped(expression)
  if (ts.isIdentifier(named)) return named.text
  return ts.isPropertyAccessExpression(named) ? named.name.text : ''
}

/** `storage.commit(…)`, whatever holds the storage. */
function isStorageCommit(expression: ts.Expression): boolean {
  const call = unwrapped(expression)
  return (
    ts.isCallExpression(call) &&
    ts.isPropertyAccessExpression(call.expression) &&
    call.expression.name.text === 'commit' &&
    /storage$/i.test(lastName(call.expression.expression))
  )
}

function isRawAnswer(expression: ts.Expression): boolean {
  const target = unwrapped(expression)
  if (isStorageCommit(target)) return true
  const value = localValue(target)
  return value !== undefined && isStorageCommit(value)
}

const EQUALITIES = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
])

const isKindOf = (node: ts.Node, name: string): boolean =>
  ts.isPropertyAccessExpression(node) &&
  node.name.text === 'kind' &&
  ts.isIdentifier(node.expression) &&
  node.expression.text === name

/** Handed to a function, switched on, or asked whether it was refused: then the five answers are told apart there. */
function tellsApart(node: ts.Node, name: string): boolean {
  if (ts.isCallExpression(node))
    return node.arguments.some(argument => ts.isIdentifier(argument) && argument.text === name)
  if (ts.isSwitchStatement(node)) return isKindOf(node.expression, name)
  return (
    ts.isBinaryExpression(node) &&
    ts.isStringLiteral(node.right) &&
    node.right.text === 'rejected_before_accept' &&
    isKindOf(node.left, name)
  )
}

function isToldApart(answer: ts.Expression): boolean {
  const target = unwrapped(answer)
  if (!ts.isIdentifier(target)) return false
  const within = ts.findAncestor(target, ts.isFunctionLike)
  const found = (node: ts.Node): boolean =>
    tellsApart(node, target.text) || ts.forEachChild(node, found) === true
  return within !== undefined && found(within)
}

/** `answer.kind !== 'committed'` on what a storage commit answered: five answers told in two. */
function isKindOnly(node: ts.Node): node is ts.BinaryExpression {
  return (
    ts.isBinaryExpression(node) &&
    EQUALITIES.has(node.operatorToken.kind) &&
    ts.isStringLiteral(node.right) &&
    node.right.text === 'committed' &&
    ts.isPropertyAccessExpression(node.left) &&
    node.left.name.text === 'kind' &&
    isRawAnswer(node.left.expression) &&
    !isToldApart(node.left.expression)
  )
}

export function kindOnlyLines(path: string, text: string): readonly number[] {
  if (!text.includes("'committed'") || !text.includes('.commit(')) return []
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)
  const lines: number[] = []
  const visit = (node: ts.Node): void => {
    if (isKindOnly(node))
      lines.push(source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1)
    ts.forEachChild(node, visit)
  }
  visit(source)
  return lines
}

export function createCommitAnswerToldApart(known: Known): Rule {
  return {
    id: 'commit-answer-told-apart',
    source: 'packages/storage/SPEC.md「拒绝的定性」：适配成员按契约的定性翻译，不另行判断（#2880）',
    description:
      '存储一次提交的答复不只问成没成：经 sql-contract 的 commitAnswer 或 soleReply，或写穷尽的 switch，让没做、过会儿再做、再做也一样与不知道分得开。已有的写法记在基线里，只许减少',
    check(files) {
      const out: Violation[] = []
      for (const { path, text } of files) {
        if (isTestPath(path) || path.includes('/src/testing/') || !path.endsWith('.ts')) continue
        const lines = kindOnlyLines(path, text)
        const allowed = known[path] ?? 0
        if (lines.length > allowed)
          for (const line of lines.slice(allowed))
            out.push({
              rule: this.id,
              path,
              line,
              message:
                "只问了答复是不是 'committed'，没做与不知道混在一起：改用 commitAnswer 或 soleReply，或穷尽的 switch",
            })
        else if (lines.length < allowed)
          out.push({
            rule: this.id,
            path,
            line: 1,
            message: `基线过宽：这里只剩 ${String(lines.length)} 处，把 commit-answer-told-apart.baseline.ts 收紧到它`,
          })
      }
      return out
    },
  }
}

export const commitAnswerToldApart: Rule = createCommitAnswerToldApart(COMMIT_KIND_ONLY)
