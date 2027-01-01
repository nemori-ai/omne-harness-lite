import ts from '@typescript/typescript6'
import {
  isTestPath,
  type Rule,
  type SourceFile,
  type Violation,
} from '@omne-harness/repo-toolchain/core/rule'
import { importsOf, lineAt } from '@omne-harness/repo-toolchain/core/source-text'
import { nodeName, syntaxOf, visitSyntax } from '@omne-harness/repo-toolchain/core/syntax'

const RULE_ID = 'official-plugin-named-once'
/** Where the official Plugins are listed: the release, the evaluation and the lab assemblies, and the client. */
const LISTED =
  /(^|\/)(harness-server\/src\/(official-plugins\.ts$|official-plugins\/|eval\/|lab\/)|desktop\/src\/(page\/assembly\.tsx|shared\/protocols\.ts)$)/u
const CLIENT = [
  { file: 'desktop/src/page/assembly.tsx', entry: 'cordis' },
  { file: 'desktop/src/shared/protocols.ts', entry: 'protocol' },
] as const
const APPLICATION = /(^|\/)(harness-server|desktop)\/src\//u

const ALSO_NAMES_SOMETHING_ELSE: ReadonlySet<string> = new Set(['work'])

/** An official Plugin: the packages it brings are called by its name, alone or with more after it. */
type Owned = Readonly<{
  name: string
  path: string
  home: string | undefined
  named(text: string): boolean
  brings(specifier: string): boolean
  ui: string | undefined
}>

const placeOf = (path: string): Readonly<{ group?: string; member?: string }> => {
  const [, group, member] = /^(?:packages\/)?([^/]+)\/([^/]+)\/src\//u.exec(path) ?? []
  return group === undefined || member === undefined ? {} : { group, member }
}

/** The member that holds the definition of a Plugin is called after it: that is how its packages are known. */
const memberOf = (name: string) => `${name}-plugin`

const wordsOf = (text: string): readonly string[] =>
  text
    .split(/[^A-Za-z0-9]+|(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/u)
    .map(word => word.toLowerCase())

/** Whether a text names it: its words one after another, the last one perhaps with an ending. So short a name that other words begin with it takes no ending but that of many. */
function namedAs(name: string): (text: string) => boolean {
  const own = wordsOf(name)
  const last = own.length - 1
  const ends = (written: string | undefined, word: string): boolean =>
    name.length < 4
      ? written === word || written === `${word}s`
      : written?.startsWith(word) === true
  const perhaps = new RegExp(own.join('[^A-Za-z0-9]*'), 'iu')
  return text => {
    if (!perhaps.test(text)) return false
    const words = wordsOf(text)
    return words.some((_, start) =>
      own.every((word, at) => {
        const written = words[start + at]
        return at === last ? ends(written, word) : written === word
      }),
    )
  }
}

function definitionOf(node: ts.Node): ts.ObjectLiteralExpression | undefined {
  if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression)) return undefined
  const [given] = node.arguments
  return node.expression.text === 'officialPlugin' &&
    given !== undefined &&
    ts.isObjectLiteralExpression(given)
    ? given
    : undefined
}

function fieldOf(given: ts.ObjectLiteralExpression, name: string): ts.Expression | undefined {
  const written = given.properties.find(each => nodeName(each.name) === name)
  return written !== undefined && ts.isPropertyAssignment(written) ? written.initializer : undefined
}

function textOf(given: ts.ObjectLiteralExpression, name: string): string | undefined {
  const value = fieldOf(given, name)
  return value !== undefined && ts.isStringLiteralLike(value) ? value.text : undefined
}

function ownedBy(files: readonly SourceFile[]): readonly Owned[] {
  const owned = new Map<string, Owned>()
  for (const file of files) {
    if (isTestPath(file.path) || !file.text.includes('officialPlugin(')) continue
    visitSyntax(syntaxOf(file), node => {
      const given = definitionOf(node)
      const name = given === undefined ? undefined : textOf(given, 'name')
      if (given === undefined || name === undefined) return
      const own = `@omne-harness/${name}`
      const ui = fieldOf(given, 'ui')
      owned.set(name, {
        name,
        path: file.path,
        home: placeOf(file.path).member,
        named: namedAs(name),
        brings: specifier => specifier === own || /^[/-]/u.test(specifier.split(own)[1] ?? ''),
        ui: ui !== undefined && ts.isObjectLiteralExpression(ui) ? textOf(ui, 'module') : undefined,
      })
    })
  }
  return [...owned.values()]
}

function misplaced({ name, path, home }: Owned): Violation[] {
  const member = memberOf(name)
  const message = `官方 Plugin「${name}」的定义要写在名叫 ${member} 的成员里；名字对不上，检查就认不出哪些包归它`
  return home === member ? [] : [{ rule: RULE_ID, path, line: 1, message }]
}

/** The client lists the interface a Plugin names: its module in the page, its protocol among those of the client. */
function unlistedInterface({ name, path, ui }: Owned, files: readonly SourceFile[]): Violation[] {
  if (ui === undefined) return []
  return CLIENT.flatMap(({ file, entry }) => {
    const listing = files.find(each => each.path.endsWith(file))
    const listed =
      listing === undefined ||
      importsOf(listing).some(({ specifier }) => specifier === `${ui}/${entry}`)
    const message = `官方 Plugin「${name}」写明的界面 ${ui}/${entry} 没有列在 ${file}`
    return listed ? [] : [{ rule: RULE_ID, path, line: 1, message }]
  })
}

/** A name in code: an identifier, or a text that is one word; prose may use the word as any other. */
function writtenName(node: ts.Node): string | undefined {
  if (ts.isIdentifier(node)) return node.text
  return ts.isStringLiteralLike(node) && !/\s/u.test(node.text) ? node.text : undefined
}

export const officialPluginNamedOnce: Rule = {
  id: RULE_ID,
  source: 'packages/plugin/docs/specs/official-plugins.md · PL-I62',
  description:
    '一份官方 Plugin 的包只由列出它的地方导入，应用与桌面的其他源码不点它的名：去掉它只改那一处',
  check(files) {
    const owned = ownedBy(files)
    const out: Violation[] = owned.flatMap(each => [
      ...misplaced(each),
      ...unlistedInterface(each, files),
    ])
    for (const file of files) {
      if (LISTED.test(file.path) || isTestPath(file.path)) continue
      const { group, member } = placeOf(file.path)
      const application = APPLICATION.test(file.path)
      for (const { name, named, brings } of owned) {
        if (group === name || member === memberOf(name)) continue
        const report = (index: number, message: string) =>
          out.push({ rule: RULE_ID, path: file.path, line: lineAt(file.text, index), message })
        for (const { specifier, index } of importsOf(file))
          if (specifier !== undefined && brings(specifier))
            report(
              index,
              `导入了官方 Plugin「${name}」的包；要它的事实经 Runtime Context，要它做事经自己的点`,
            )
        if (!application || ALSO_NAMES_SOMETHING_ELSE.has(name) || !named(file.text)) continue
        const syntax = syntaxOf(file)
        visitSyntax(syntax, node => {
          const written = writtenName(node)
          if (written === undefined || !named(written) || brings(written)) return
          report(node.getStart(syntax), `点了官方 Plugin「${name}」的名；只有列出它的那一处写它`)
        })
      }
    }
    return out
  },
}
