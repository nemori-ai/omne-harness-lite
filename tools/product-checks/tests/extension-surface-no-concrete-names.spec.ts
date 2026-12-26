import { expect, it } from 'vitest'
import { extensionSurfaceNoConcreteNames } from '../src/rules/extension-surface-no-concrete-names.ts'

const check = (path: string, text: string) =>
  extensionSurfaceNoConcreteNames.check([{ path, text }])

it('reports concrete point, port, UI part or category names in extension tool declarations', () => {
  expect(
    check(
      'packages/assets/assets-tools/src/author.ts',
      [
        '// shell.pages in a comment is ignored',
        "import { foo } from '@omne-harness/plugin.tools'",
        'import type { X } from "./shell.pages.ts"',
        'const guide = "a member at notification.sources or shell.pages"',
      ].join('\n'),
    ),
  ).toEqual([
    {
      rule: 'extension-surface-no-concrete-names',
      path: 'packages/assets/assets-tools/src/author.ts',
      line: 4,
      message: '工具声明写了具体点名 notification.sources',
    },
    {
      rule: 'extension-surface-no-concrete-names',
      path: 'packages/assets/assets-tools/src/author.ts',
      line: 4,
      message: '工具声明写了具体点名 shell.pages',
    },
  ])

  expect(
    check(
      'packages/plugin/plugin-tools/src/author.ts',
      'const s = "use ui.CustomWidget, PageColumn, and ports.observe"',
    ),
  ).toEqual([
    {
      rule: 'extension-surface-no-concrete-names',
      path: 'packages/plugin/plugin-tools/src/author.ts',
      line: 1,
      message: '工具声明写了具体界面件名 ui.CustomWidget',
    },
    {
      rule: 'extension-surface-no-concrete-names',
      path: 'packages/plugin/plugin-tools/src/author.ts',
      line: 1,
      message: '工具声明写了具体口名 ports.observe',
    },
    {
      rule: 'extension-surface-no-concrete-names',
      path: 'packages/plugin/plugin-tools/src/author.ts',
      line: 1,
      message: '工具声明写了具体界面件名 PageColumn',
    },
  ])

  expect(
    check(
      'packages/assets/assets-tools/src/protocol.ts',
      'const s = "category: \'AgentDefinition\'"',
    ),
  ).toEqual([
    {
      rule: 'extension-surface-no-concrete-names',
      path: 'packages/assets/assets-tools/src/protocol.ts',
      line: 1,
      message: '工具声明写了具体类别名 AgentDefinition',
    },
  ])

  expect(
    check(
      'packages/assets/assets-tools/src/author.ts',
      'const s = "categories reads what exists now"',
    ),
  ).toEqual([])

  expect(check('packages/other/src/index.ts', 'const s = "shell.pages"')).toEqual([])
})

it('reports concrete names in the prompt of an official agent', () => {
  const PROMPT = 'packages/official-agents/official-agents/agents/coding/AGENT.md'
  const text = '# Role\n\nUse shell.pages, ports.observe, or PageColumn.'
  const said = (message: string) => ({
    rule: 'extension-surface-no-concrete-names',
    path: PROMPT,
    line: 3,
    message: `官方 Agent 的提示词写了具体${message}`,
  })
  expect(check(PROMPT, text)).toEqual([
    said('点名或部位名 shell.pages'),
    said('口名 ports.observe'),
    said('界面件名 PageColumn'),
  ])
  expect(check(PROMPT, 'Find a tool or a skill for it.')).toEqual([])
  expect(check('packages/agent/agent-tools/skills/AGENT.md', text)).toEqual([])
})
