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

const RULE = 'experiments-reviewed'
const RULE_TEXT = '规则见 packages/assets/docs/specs/experimental-settings.md'
const RELEASE = 'apps/harness-server/package.json'
const VERSION = /^\d+\.\d+\.\d+$/u

type Reviewed = Readonly<{ line: number; review: string | null }>

const named = (node: ts.ObjectLiteralElementLike, name: string): node is ts.PropertyAssignment =>
  ts.isPropertyAssignment(node) &&
  (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) &&
  node.name.text === name

/** A declaration names its owner; a protocol or a view that carries what one may lead to does not. */
const declares = ({ properties }: ts.ObjectLiteralExpression): boolean =>
  properties.some(each => named(each, 'owner') || named(each, 'review'))

/** The release that looks again at each experiment a file declares; null where it is not written out there. */
function reviewsIn(file: SourceFile): readonly Reviewed[] {
  if (!file.text.includes('experiment')) return []
  const found: Reviewed[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isObjectLiteralExpression(node))
      for (const property of node.properties)
        if (
          named(property, 'experiment') &&
          ts.isObjectLiteralExpression(property.initializer) &&
          declares(property.initializer)
        ) {
          const review = property.initializer.properties.find(each => named(each, 'review'))
          const value = review !== undefined && named(review, 'review') ? review.initializer : null
          const line = lineAt(file.text, property.getStart())
          found.push({ line, review: value && ts.isStringLiteral(value) ? value.text : null })
        }
    ts.forEachChild(node, visit)
  }
  visit(syntaxOf(file))
  return found
}

function reached(release: string, review: string): boolean {
  const [now, due] = [release, review].map(text => text.split('.').map(Number))
  const at = now!.findIndex((part, index) => part !== due![index])
  return at === -1 || now![at]! > due![at]!
}

export function checkExperiments(files: readonly SourceFile[], release: string): Violation[] {
  return files
    .filter(({ path }) => /^(?:packages|apps)\/.+\/src\/.+\.tsx?$/u.test(path) && !isTestPath(path))
    .flatMap(file =>
      reviewsIn(file).flatMap(({ line, review }) => {
        const says =
          review === null || !VERSION.test(review)
            ? '实验项的复核版本要就地写成 x.y.z'
            : reached(release, review)
              ? `发行版本 ${release} 到了实验项的复核版本 ${review}：去掉实验面，撤掉这一项，或写明理由换一个更晚的版本`
              : null
        return says === null
          ? []
          : [{ rule: RULE, path: file.path, line, message: `${says}。${RULE_TEXT}` }]
      }),
    )
}

function releaseOf(files: readonly SourceFile[]): string | undefined {
  const given = files.find(({ path }) => path === RELEASE)?.text
  let root = resolve(process.env['OMNE_SUBJECT_ROOT'] ?? '.')
  while (given === undefined && !existsSync(join(root, RELEASE))) {
    const parent = dirname(root)
    if (parent === root) return undefined
    root = parent
  }
  const { version } = JSON.parse(given ?? readFileSync(join(root, RELEASE), 'utf8')) as {
    version?: unknown
  }
  return typeof version === 'string' && VERSION.test(version) ? version : undefined
}

export const experimentsReviewed: Rule = {
  id: RULE,
  source: 'packages/assets/docs/specs/experimental-settings.md',
  description: '每个实验项写明复核版本；发行版本到了复核版本，声明要么转正，要么撤掉，要么改期',
  check(files) {
    if (!files.some(file => reviewsIn(file).length > 0)) return []
    const release = releaseOf(files)
    if (release !== undefined) return checkExperiments(files, release)
    const message = `读不出发行版本，实验项的复核版本没有对照。${RULE_TEXT}`
    return [{ rule: RULE, path: RELEASE, line: 1, message }]
  },
}
