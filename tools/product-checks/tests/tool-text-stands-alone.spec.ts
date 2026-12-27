import { expect, test } from 'vitest'
import { REPOSITORY_RULES } from '../src/repository.ts'
import { toolTextStandsAlone } from '../src/rules/tool-text-stands-alone.ts'

const MANIFEST = {
  path: 'apps/harness-server/src/entry/tool-release-manifest.ts',
  text: `const DEFINED_PACKAGE = '@omne-harness/tool-definitions'
const USAGE_PACKAGE = '@omne-harness/usage-tools'
const tools = [
  { name: 'Shell', package: DEFINED_PACKAGE },
  { name: 'Tools', package: DEFINED_PACKAGE },
  { name: 'Usage', package: USAGE_PACKAGE },
  { name: 'DRB', package: USAGE_PACKAGE },
]`,
}
const SHELL = 'packages/tool/tool-definitions/src/shell.ts'
const check = (path: string, text: string) => toolTextStandsAlone.check([MANIFEST, { path, text }])

test.each([
  ['a description', SHELL, "createAuthor<Env>(\n  'Shell',\n  'Runs commands. Prefer Tools.',"],
  ['a summary', SHELL, "summary: 'Run a script, or search with Tools first.'"],
  [
    'a summary that says when, for it is always shown',
    SHELL,
    "summary: 'With Tools among your tools, search.'",
  ],
  ['a guide that does not say when', SHELL, "const guide = 'Search with Tools first.'"],
  ['a template', SHELL, 'const guide = `Read ${name} with Tools.`'],
  [
    'another member',
    'packages/usage/usage-tools/src/author.ts',
    "const advice = 'run Shell first'",
  ],
])('%s that names another tool is reported', (_, path, text) => {
  expect(check(path, text)).toMatchObject([{ rule: 'tool-text-stands-alone', path }])
})

test.each([
  ['its own name', SHELL, "summary: 'Shell runs a script.'"],
  ['a guide that says when', SHELL, "const guide = 'With Tools among your tools, search first.'"],
  ['a name that is no prose', SHELL, "const TARGET = 'Tools'"],
  ['a comment', SHELL, "// 'the words with Tools in it'"],
  ['the thing a tool is named after', SHELL, "const guide = 'a member of a DRB is a directory'"],
  [
    'a file that writes no tool text',
    'packages/tool/tool/src/tool.ts',
    "const t = 'see Tools now'",
  ],
])('%s is not', (_, path, text) => {
  expect(check(path, text)).toEqual([])
})

test('a tool an official Plugin brings is one of them: another that names it is reported, its own text is not', () => {
  const declares = {
    path: 'packages/goal/goal-plugin/src/declares.ts',
    text: "tools: [\n    {\n      name: 'Goal',\n      package: '@omne-harness/goal-tools',\n    },\n  ],",
  }
  const by = (path: string) => {
    const text = "summary: 'Set one with Goal first.'"
    return toolTextStandsAlone.check([MANIFEST, declares, { path, text }])
  }
  expect(by(SHELL)).toMatchObject([{ rule: 'tool-text-stands-alone', path: SHELL }])
  for (const own of ['goal-tools', 'goal-contract'])
    expect(by(`packages/goal/${own}/src/author.ts`)).toEqual([])
})

test('a manifest it cannot read is reported, not taken as no tools', () => {
  expect(toolTextStandsAlone.check([{ ...MANIFEST, text: '' }])).toHaveLength(1)
})

test('lint:rules runs it over the repository', () => {
  expect(REPOSITORY_RULES).toContain(toolTextStandsAlone)
})
