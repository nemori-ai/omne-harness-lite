import ts from '@typescript/typescript6'
import { isTestPath, type Rule, type Violation } from '@omne-harness/repo-toolchain/core/rule'
import { lineAt } from '@omne-harness/repo-toolchain/core/source-text'
import { syntaxOf, visitSyntax } from '@omne-harness/repo-toolchain/core/syntax'
import { callName } from './local-binding.ts'

/** The default of the shared waits. */
const DEFAULT_LIMIT_MS = 60_000

function shortLimit({ arguments: [, what, limit] }: ts.CallExpression): boolean {
  if (what === undefined || limit === undefined) return false
  const named = ts.isStringLiteralLike(what) || ts.isTemplateExpression(what)
  return named && ts.isNumericLiteral(limit) && Number(limit.text) < DEFAULT_LIMIT_MS
}

export const waitNoShortLimit: Rule = {
  id: 'wait-no-short-limit',
  source: 'Issue #2870；docs/architecture/assurance.md「包级测试责任与边界」',
  description: '测试里等一件一定会来的事（until 写明等的是什么），不另设比公用等待缺省更短的上限',
  check(files) {
    const violations: Violation[] = []
    for (const file of files) {
      if (!isTestPath(file.path) || !file.text.includes('until(')) continue
      const syntax = syntaxOf(file)
      visitSyntax(syntax, node => {
        if (!ts.isCallExpression(node) || callName(node.expression) !== 'until') return
        if (!shortLimit(node)) return
        violations.push({
          rule: this.id,
          path: file.path,
          line: lineAt(file.text, node.getStart(syntax)),
          message:
            '等一定会来的事不另设短上限：机器忙时它把「还没来」说成「没有来」。去掉这个上限，由缺省与用例的时限兜底；' +
            '要断言多久之内必须来，另写一条对用时的断言',
        })
      })
    }
    return violations
  },
}
