import ts from '@typescript/typescript6'
import type { Rule, SourceFile, Violation } from '@omne-harness/repo-toolchain/core/rule'
import { lineAt } from '@omne-harness/repo-toolchain/core/source-text'
import { syntaxOf } from '@omne-harness/repo-toolchain/core/syntax'

const SPEC_FILE = /\.(?:spec|test)\.[cm]?[jt]sx?$/u
const SLOW_FILE = /(?:\/\/|\*)\s*@module-tag\s+slow\b/u
const CONDITIONS = new Set(['skipIf', 'runIf'])
/** Members of the chain that take arguments of their own: the call that names the test comes after. */
const INTERMEDIATE = new Set(['each', 'for', 'extend', 'scoped', 'override', ...CONDITIONS])

const TIERS = [
  { name: '快层', takes: (test: Test) => !test.slow },
  { name: '慢层', takes: (test: Test) => test.slow },
] as const

/** A test as the static reading of vitest sees it, which never evaluates a condition. */
interface Test {
  readonly slow: boolean
  readonly skipped: boolean
  /** Where `skipIf` or `runIf` stands, on the test or on a suite around it. */
  readonly condition: ts.Node | undefined
}

/** The name a chain starts from and the members after it: `it.skipIf(c).each(rows)` is `it`, skipIf, each. */
function chainOf(callee: ts.Expression): { name: string; members: string[] } | undefined {
  if (ts.isIdentifier(callee)) return { name: callee.text, members: [] }
  if (ts.isCallExpression(callee)) return chainOf(callee.expression)
  if (ts.isTaggedTemplateExpression(callee)) return chainOf(callee.tag)
  if (!ts.isPropertyAccessExpression(callee)) return undefined
  const before = chainOf(callee.expression)
  return before && { name: before.name, members: [...before.members, callee.name.text] }
}

const isSuite = (name: string) => name === 'describe' || name === 'suite'
/** `it`, `test`, or a `test.extend` of its own name: vitest goes by the name, here it takes a body too. */
const isTest = (name: string, call: ts.CallExpression) =>
  name === 'it' ||
  name === 'test' ||
  ((name.startsWith('test') || name.endsWith('Test')) &&
    call.arguments.some(argument => ts.isFunctionLike(argument)))

function optionsOf(call: ts.CallExpression): { slow: boolean; skipped: boolean } {
  const given = call.arguments[1]
  const written = new Map(
    given !== undefined && ts.isObjectLiteralExpression(given)
      ? given.properties
          .filter(ts.isPropertyAssignment)
          .map(property => [property.name.getText(), property.initializer] as const)
      : [],
  )
  const tags = written.get('tags')
  const literals =
    tags === undefined ? [] : ts.isArrayLiteralExpression(tags) ? tags.elements : [tags]
  return {
    slow: literals.some(tag => ts.isStringLiteralLike(tag) && tag.text === 'slow'),
    skipped: ['skip', 'todo'].some(key => written.get(key)?.kind === ts.SyntaxKind.TrueKeyword),
  }
}

/**
 * The call that names a test or a suite, read the way `astParseFile` of vitest reads it. One difference:
 * vitest takes any call of a name such as `testingTenant` for a test, and keeps the file by that luck.
 */
function readCall(call: ts.CallExpression, around: Test): (Test & { suite: boolean }) | undefined {
  const callee = call.expression
  const chain = chainOf(callee)
  if (chain === undefined || !(isSuite(chain.name) || isTest(chain.name, call))) return undefined
  if (call.arguments.length === 0) return undefined
  if (
    ts.isPropertyAccessExpression(callee) &&
    (INTERMEDIATE.has(callee.name.text) || ts.isCallExpression(callee.expression))
  )
    return undefined
  const options = optionsOf(call)
  const conditional = chain.members.some(member => CONDITIONS.has(member))
  return {
    suite: isSuite(chain.name),
    slow: around.slow || options.slow,
    skipped:
      around.skipped ||
      options.skipped ||
      conditional ||
      chain.members.some(member => member === 'skip' || member === 'todo'),
    condition: around.condition ?? (conditional ? call : undefined),
  }
}

function testsOf(root: ts.SourceFile): Test[] {
  const tests: Test[] = []
  const visit = (node: ts.Node, around: Test): void => {
    const read = ts.isCallExpression(node) ? readCall(node, around) : undefined
    if (read === undefined) return ts.forEachChild(node, child => visit(child, around))
    const before = tests.length
    ts.forEachChild(node, child => visit(child, read.suite ? read : around))
    // A suite whose tests come from a helper shows none here, and vitest then keeps the file for it.
    if (!read.suite || tests.length === before) tests.push(read)
  }
  visit(root, { slow: SLOW_FILE.test(root.text), skipped: false, condition: undefined })
  return tests
}

function violationsIn(file: SourceFile): Violation[] {
  const root = syntaxOf(file)
  const tests = testsOf(root)
  return TIERS.flatMap(tier => {
    const own = tests.filter(tier.takes)
    const condition = own.find(test => test.condition !== undefined)?.condition
    if (condition === undefined || !own.every(test => test.skipped)) return []
    return [
      {
        rule: 'tier-keeps-its-file',
        path: file.path,
        line: lineAt(file.text, condition.getStart(root)),
        message:
          `这份文件在${tier.name}的用例全带静态条件（skipIf 或 runIf）。按层跑时 vitest 静态预读把它们当成跳过，` +
          '整份选不中，在哪个平台上都不跑，也不报错。把条件写进选项，运行时才判：it(名字, { skip: 条件 }, 用例)',
      },
    ]
  })
}

export const tierKeepsItsFile: Rule = {
  id: 'tier-keeps-its-file',
  source:
    'docs/architecture/assurance.md「包级测试责任与边界」；tools/test-runner/SPEC.md「测试分层」',
  description: '一份用例文件在一层里的用例不许全是 skipIf 或 runIf：按层跑时整份选不中',
  check: files =>
    files
      .filter(file => SPEC_FILE.test(file.path) && /\b(?:skipIf|runIf)\b/u.test(file.text))
      .flatMap(violationsIn),
}
