import { isTestPath, type Rule, type SourceFile } from '@omne-harness/repo-toolchain/core/rule'

const RULE_ID = 'tool-text-stands-alone'
const RELEASE_MANIFEST = 'apps/harness-server/src/entry/tool-release-manifest.ts'
const PLUGIN_DECLARES = /^packages\/[\w-]+\/[\w-]+-plugin\/src\/declares\.ts$/u

/** Where the texts a model reads of an official tool are written: the members that define tools, and what they take their guides from. */
const TEXT_SOURCES =
  /^packages\/(?:[\w-]+\/[\w-]+-tools|tool\/tool-definitions|goal\/goal-contract)\/src\/[\w-]+\.ts$/u

/** Read by a person on the asset page, not by a model. */
const FOR_A_PERSON: ReadonlySet<string> = new Set([
  'packages/tool/tool-definitions/src/tool-portrait.ts',
])

/** The tools a file of tool-definitions writes the texts of, by how its name begins. */
const DEFINED: Readonly<Record<string, readonly string[]>> = {
  ask: ['Ask'],
  'background-calls': ['BkgToolCalls'],
  code: ['Code'],
  commands: ['Files', 'Shell'],
  files: ['Files'],
  program: ['Code'],
  protocol: ['Files', 'Shell'],
  returns: ['Files', 'Shell'],
  screen: ['Screen'],
  script: ['Code'],
  shell: ['Shell'],
  skills: ['Skills'],
  todo: ['TodoItems'],
  tools: ['Tools'],
  web: ['Web'],
}

/** Words that are also the name of a tool, where they are not one. */
const NOT_A_TOOL =
  /Visual Studio Code|Screen Recording|\b(?:a|the) DRB\b|\bAsk (?:about|for|the)\b|Tools is not defined/gu
/** What makes a text hold for an agent that does not have the tool it names. */
const CONDITION = /\bamong (?:your|its) tools\b/u
const STRING = /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/gu
const DECLARED = /(?:\bsummary:|createAuthor(?:<[^(]*>)?\(\s*'\w+',|\bdescription:)\s*$/u

type Released = ReadonlyMap<string, string>

/** The names of the official tools, each with the member that defines it, as the release lists them. */
function listedIn(text: string): Released {
  const packages = new Map(
    [...text.matchAll(/const (\w+_PACKAGE) = '@omne-harness\/([\w-]+)'/gu)].map(
      ([, name = '', member = '']) => [name, member] as const,
    ),
  )
  return new Map(
    [...text.matchAll(/\bname: '(\w+)',\s*package: (\w+)/gu)].map(
      ([, tool = '', member = '']) => [tool, packages.get(member) ?? ''] as const,
    ),
  )
}

const declaredByPlugin = (text: string): Released =>
  new Map(
    [...text.matchAll(/\bname: '(\w+)',\s*package: '@omne-harness\/([\w-]+)'/gu)].map(
      ([, tool = '', member = '']) => [tool, member] as const,
    ),
  )

function ownTools(path: string, released: Released): readonly string[] {
  const [, , member = '', , file = ''] = path.split('/')
  if (member === 'goal-contract') return ['Goal']
  if (member !== 'tool-definitions')
    return [...released].flatMap(([tool, by]) => (by === member ? [tool] : []))
  return Object.entries(DEFINED).flatMap(([start, tools]) => (file.startsWith(start) ? tools : []))
}

const blankComments = (text: string): string =>
  text.replace(/^[ \t]*(?:\/\/|\/?\*).*$/gmu, line => ' '.repeat(line.length))

function violationsIn(file: SourceFile, released: Released) {
  const own = ownTools(file.path, released)
  const others = [...released.keys()].filter(tool => !own.includes(tool))
  const named = new RegExp(`(?<![\\w.$<])(${others.join('|')})(?!\\w)`, 'u')
  const code = blankComments(file.text)
  return [...code.matchAll(STRING)].flatMap(match => {
    const text = match[1] ?? match[2] ?? match[3] ?? ''
    const tool = text.includes(' ') ? named.exec(text.replace(NOT_A_TOOL, ''))?.[1] : undefined
    if (tool === undefined) return []
    const before = code.slice(0, match.index)
    const always = DECLARED.test(before)
    if (!always && CONDITION.test(text)) return []
    const message = always
      ? `常驻的说明里点了别的工具 ${tool}：不是每个 Agent 都有它，挪进用法里并写成「有它时怎样」`
      : `说明里点了别的工具 ${tool}，没写「有它时」：写成 With ${tool} among your tools, …，并给出没有它时的做法`
    return [{ rule: RULE_ID, path: file.path, line: before.split('\n').length, message }]
  })
}

export const toolTextStandsAlone: Rule = {
  id: RULE_ID,
  source: '.meta_harness/design/product/official-tools/design.md 常驻与命令可用性',
  description:
    '官方工具给模型的文本不假定别的工具在场：常驻的说明一个都不提，用法、出错与结果里提到时写成有条件的话',
  check(files) {
    const manifest = files.find(file => file.path === RELEASE_MANIFEST)
    if (manifest === undefined) return []
    const listed = listedIn(manifest.text)
    if (listed.size === 0)
      return [{ rule: RULE_ID, path: RELEASE_MANIFEST, line: 1, message: '读不出官方工具的清单' }]
    const declared = files.filter(({ path }) => PLUGIN_DECLARES.test(path))
    const released = new Map([
      ...listed,
      ...declared.flatMap(({ text }) => [...declaredByPlugin(text)]),
    ])
    return files
      .filter(({ path }) => TEXT_SOURCES.test(path) && !isTestPath(path) && !FOR_A_PERSON.has(path))
      .flatMap(file => violationsIn(file, released))
  },
}
