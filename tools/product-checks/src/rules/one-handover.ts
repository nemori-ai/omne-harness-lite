import ts from '@typescript/typescript6'
import { isTestPath, type Rule, type Violation } from '@omne-harness/repo-toolchain/core/rule'
import { syntaxOf } from '@omne-harness/repo-toolchain/core/syntax'

/** Whoever has things an agent and a person both use; what a view, a protocol or a test says of a hold is no rule of it. */
const USERS = /^packages\/(?:execution|computer)\/([\w-]+)\/src\//u
const TELLS = /-(?:access|protocol|ui)$/u

const isUser = (path: string): boolean => {
  const member = USERS.exec(path)?.[1]
  return (
    member !== undefined &&
    !TELLS.test(member) &&
    !isTestPath(path) &&
    !/\/testing(?:\/|\.ts$)/u.test(path)
  )
}

type Made = Readonly<{ line: number; holder?: string; moves: boolean }>
const HOLD = /(?:hold|held)$/iu

function madeIn(source: ts.SourceFile): readonly Made[] {
  const made: Made[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isObjectLiteralExpression(node)) {
      const has = new Map(
        node.properties.flatMap(one =>
          ts.isPropertyAssignment(one) ? [[one.name.getText(source), one.initializer]] : [],
        ),
      )
      const holder = has.get('holder')
      const moves =
        ['holder', 'locked', 'operating'].some(name => has.has(name)) &&
        node.properties.some(
          one => ts.isSpreadAssignment(one) && HOLD.test(one.expression.getText(source)),
        )
      const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
      if (holder !== undefined && ts.isStringLiteral(holder))
        made.push({ line, holder: holder.text, moves })
      else if (moves) made.push({ line, moves })
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return made
}

export const oneHandover: Rule = {
  id: 'one-handover',
  source: 'packages/common/SPEC.md 归属与锁',
  description: '一样东西归 agent 还是归人怎样变，只写在共用的归属状态机里；用它的领域不另写一份',
  check(files) {
    return files
      .filter(({ path }) => isUser(path))
      .flatMap(file => {
        const made = madeIn(syntaxOf(file))
        const holders = new Set(made.map(({ holder }) => holder))
        const isTable = holders.has('agent') && holders.has('person')
        return made.flatMap(({ line, holder, moves }): readonly Violation[] =>
          moves || (isTable && holder !== undefined)
            ? [
                {
                  rule: this.id,
                  path: file.path,
                  line,
                  message:
                    '在这里换了归属或锁；把这件事交给 @omne-harness/handover 的 stepHandover',
                },
              ]
            : [],
        )
      })
  },
}
