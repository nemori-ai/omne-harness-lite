import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import type { SourceFile } from '@omne-harness/repo-toolchain'
import { REPOSITORY_RULES } from '../src/repository.ts'
import { officialPluginNamedOnce } from '../src/rules/official-plugin-named-once.ts'

const file = (path: string, text: string): SourceFile => ({ path, text })
const goals = [
  file(
    'packages/goal/goal-plugin/src/cordis.ts',
    "export const p = officialPlugin({ name: 'goal' })",
  ),
  file('packages/goal/goal-contract/src/index.ts', 'export type Goal = string'),
]
const check = (...files: SourceFile[]) =>
  officialPluginNamedOnce.check([...goals, ...files]).map(v => `${v.path}:${v.line}`)
const APP = 'apps/harness-server/src'

describe('official-plugin-named-once (PL-I62)', () => {
  it('is in the standing rule set', () => {
    expect(REPOSITORY_RULES).toContain(officialPluginNamedOnce)
  })

  it.each(['packages/schedule/schedule-session/src/calls.ts', `${APP}/rows/session-ad14/index.ts`])(
    'refuses an import of its packages in %s',
    path => {
      const text = "import type { Goal } from '@omne-harness/goal-contract'"
      expect(check(file(path, text)).filter(each => each === `${path}:1`)).not.toEqual([])
    },
  )

  it.each([
    'const goalHolder = 1',
    "const row = 'goal-access'",
    'export function createGoalPort() {}',
  ])('refuses its name in the code of the application: %s', line => {
    const path = `${APP}/rows/usage/index.ts`
    expect(check(file(path, `const a = 1\n${line}`))).toEqual([`${path}:2`])
  })

  it('leaves prose, comments, tests, other packages and the places that list it', () => {
    const names = 'export const goal = 1'
    const imports = "import '@omne-harness/goal-contract'"
    expect(
      check(
        file(`${APP}/a.ts`, "// the goal of a Job\nconst says = 'what the goal delivered'"),
        file('apps/harness-server/tests/rows/goal/release.spec.ts', `${imports}\n${names}`),
        file('packages/session/session/src/a.ts', names),
        file(`${APP}/official-plugins.ts`, `${imports}\n${names}`),
        file(`${APP}/official-plugins/goal.ts`, `${imports}\n${names}`),
        file(`${APP}/lab/cli.ts`, names),
        file(`${APP}/eval/goal.ts`, names),
        file('apps/desktop/src/shared/protocols.ts', `${imports}\n${names}`),
        file('packages/goal/goal-local/src/index.ts', `${imports}\n${names}`),
      ),
    ).toEqual([])
  })

  it('refuses a client that does not list the interface a Plugin names', () => {
    const text =
      "officialPlugin({ name: 'goal', ui: { module: '@omne-harness/goal-ui', protocol: 'goal/v1' } })"
    const plugin = file('packages/goal/goal-plugin/src/cordis.ts', text)
    const page = (entry: string) => file('apps/desktop/src/page/assembly.tsx', entry)
    const protocols = file(
      'apps/desktop/src/shared/protocols.ts',
      "import { goalProtocol } from '@omne-harness/goal-ui/protocol'",
    )
    const found = (entry: string) =>
      officialPluginNamedOnce.check([plugin, page(entry), protocols]).map(v => v.message)
    expect(found("import { createGoalUiModule } from '@omne-harness/goal-ui/cordis'")).toEqual([])
    expect(found('')).toEqual([expect.stringContaining('@omne-harness/goal-ui/cordis')])
  })

  it('goes by the Plugins there are: a group no Plugin brings may be named', () => {
    const named = file(`${APP}/a.ts`, 'const scheduleHolder = 1')
    expect(officialPluginNamedOnce.check([...goals, named])).toEqual([])
    const plugin = file(
      'packages/schedule/schedule-plugin/src/cordis.ts',
      "officialPlugin({ name: 'schedule' })",
    )
    expect(officialPluginNamedOnce.check([plugin, named])).toHaveLength(1)
  })
})

it('takes a name of two or three letters as a word of its own: words that begin with it are other words', () => {
  const plugin = file('packages/im/im-plugin/src/cordis.ts', "officialPlugin({ name: 'im' })")
  const found = (line: string) =>
    officialPluginNamedOnce.check([plugin, file(`${APP}/a.ts`, line)]).length
  const others = [
    'const image = importMeta.immutable',
    "const says = 'imported'",
    'const claim = 1',
  ]
  expect(others.map(found)).toEqual([0, 0, 0])
  const names = [
    'const im = 1',
    'const imHolder = 1',
    "const row = 'im-access'",
    'const allIms = 1',
  ]
  expect(names.map(found)).toEqual([1, 1, 1, 1])
})

describe('what brings an official Plugin, and what is its own', () => {
  const messages = (plugin: SourceFile, path: string, text: string) =>
    officialPluginNamedOnce.check([plugin, file(path, text)]).map(({ message }) => message)
  const definition = (name: string) => `officialPlugin({ name: '${name}' })`

  it('is a definition in the member that is called after it, in whatever group: one in a test brings none', () => {
    for (const path of [
      'packages/goal/goal-plugin/tests/a.spec.ts',
      'packages/goal/goal-plugin/src/a.test.ts',
    ])
      expect(messages(file(path, definition('goal')), `${APP}/a.ts`, 'const goal = 1')).toEqual([])
    const grouped = file('packages/agents/drawing-plugin/src/cordis.ts', definition('drawing'))
    expect(messages(grouped, `${APP}/a.ts`, 'const drawing = 1')).toEqual([
      expect.stringContaining('「drawing」的名'),
    ])
    expect(
      messages(grouped, `${APP}/a.ts`, "import '@omne-harness/drawing-plugin/cordis'"),
    ).toEqual([expect.stringContaining('导入了官方 Plugin「drawing」的包')])
  })

  it('refuses a definition in a member that is not called after it, which nothing would know as its own', () => {
    for (const path of [
      'packages/goal/x/src/cordis.ts',
      'packages/plugin/plugin-official/src/a.ts',
    ])
      expect(messages(file(path, definition('goal')), `${APP}/a.ts`, '')).toEqual([
        expect.stringContaining('goal-plugin'),
      ])
  })

  it('does not take the other Plugins of its group for its own', () => {
    const grouped = file('packages/agents/drawing-plugin/src/cordis.ts', definition('drawing'))
    const beside = 'packages/agents/writing-plugin/src/cordis.ts'
    const imports = "import '@omne-harness/drawing-plugin/cordis'"
    expect(messages(grouped, beside, imports)).toHaveLength(1)
    expect(messages(grouped, 'packages/agents/drawing-plugin/src/a.ts', imports)).toEqual([])
  })

  it('is told once where a package is imported, and not for a package whose name only begins alike', () => {
    const path = `${APP}/a.ts`
    expect(messages(goals[0]!, path, "import '@omne-harness/goal-contract'")).toEqual([
      expect.stringContaining('导入了官方 Plugin「goal」的包'),
    ])
    const alike = 'packages/session/session/src/a.ts'
    expect(messages(goals[0]!, alike, "import '@omne-harness/goalkeeper'")).toEqual([])
  })

  it.each(['ownWork', 'own_work', 'own-work'])(
    'is named however its words are joined: %s',
    name => {
      const plugin = file('packages/agents/own-work-plugin/src/cordis.ts', definition('own-work'))
      expect(messages(plugin, `${APP}/a.ts`, `const row = '${name}'`)).toHaveLength(1)
    },
  )

  it.each([
    ['const codingRow = 1', 1],
    ['const theCoding = 1', 1],
    ["const row = 'coding'", 1],
    ['const encoding = 1', 0],
    ['const textEncoding = 1', 0],
    ['const DECODING = 1', 0],
  ])('is named by whole words: %s', (line, found) => {
    const plugin = file('packages/agents/coding-plugin/src/cordis.ts', definition('coding'))
    expect(messages(plugin, `${APP}/a.ts`, line)).toHaveLength(found)
  })
})

describe('a Plugin called by a word that the source uses for something else', () => {
  const plugin = file(
    'packages/official-plugins/work-plugin/src/cordis.ts',
    "officialPlugin({ name: 'work' })",
  )
  const found = (text: string) =>
    officialPluginNamedOnce.check([plugin, ...goals, file(`${APP}/a.ts`, text)]).length

  it('is told by an import of its packages, and not by the word', () => {
    expect(found("const kind = 'work'\nconst workHolder = workspaces")).toBe(0)
    expect(found("import '@omne-harness/work-plugin/cordis'")).toBe(1)
  })

  it('takes nothing from the check of the others', () =>
    expect(found("const row = 'goal'")).toBe(1))
})

describe('the dependency rule one-place-lists-official-plugins', () => {
  type Side = Readonly<{ path: string; pathNot: string }>
  const { forbidden } = createRequire(import.meta.url)('../../../.dependency-cruiser.cjs') as {
    forbidden: readonly Readonly<{ name: string; from: Side; to: Side }>[]
  }
  const rule = forbidden.find(({ name }) => name === 'one-place-lists-official-plugins')!
  /** As the tool reads a rule: a group of `from` stands in `to` as $1, $2. */
  const refused = (from: string, to: string): boolean => {
    const at = new RegExp(rule.from.path, 'u').exec(from)
    if (at === null || new RegExp(rule.from.pathNot, 'u').test(from)) return false
    const own = rule.to.pathNot.replace(/\$(\d)/gu, (_, group: string) => at[Number(group)] ?? '')
    return new RegExp(rule.to.path, 'u').test(to) && !new RegExp(own, 'u').test(to)
  }
  const PLUGIN = 'packages/goal/goal-plugin/dist/cordis.js'

  it('refuses the package of an official Plugin anywhere but in the places that list it', () => {
    expect(refused(`${APP}/rows/usage/index.ts`, PLUGIN)).toBe(true)
    expect(refused('packages/schedule/schedule-session/src/calls.ts', PLUGIN)).toBe(true)
    expect(refused(`${APP}/official-plugins.ts`, PLUGIN)).toBe(false)
    expect(refused(`${APP}/official-plugins/goal.ts`, PLUGIN)).toBe(false)
    expect(refused('packages/goal/goal-plugin/src/a.ts', PLUGIN)).toBe(false)
  })
})
