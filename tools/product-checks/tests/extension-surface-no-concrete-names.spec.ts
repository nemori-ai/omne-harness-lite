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

it('reports concrete names inside the extensions prompt section of serve.distribution.json', () => {
  const makeDist = (text: string) =>
    JSON.stringify(
      {
        rows: [
          {
            id: 'agent-adoptions',
            config: {
              mappings: [
                { name: 'coding', definition: { instructions: [{ id: 'extensions', text }] } },
              ],
            },
          },
        ],
      },
      null,
      2,
    )

  expect(
    check(
      'apps/harness-server/config/serve.distribution.json',
      makeDist('Use shell.pages, skill, ports.observe, or PageColumn.'),
    ),
  ).toEqual([
    {
      rule: 'extension-surface-no-concrete-names',
      path: 'apps/harness-server/config/serve.distribution.json',
      line: 12,
      message: '系统提示词 extensions 段写了具体点名或部位名 shell.pages',
    },
    {
      rule: 'extension-surface-no-concrete-names',
      path: 'apps/harness-server/config/serve.distribution.json',
      line: 12,
      message: '系统提示词 extensions 段写了具体类别名 skill',
    },
    {
      rule: 'extension-surface-no-concrete-names',
      path: 'apps/harness-server/config/serve.distribution.json',
      line: 12,
      message: '系统提示词 extensions 段写了具体口名 ports.observe',
    },
    {
      rule: 'extension-surface-no-concrete-names',
      path: 'apps/harness-server/config/serve.distribution.json',
      line: 12,
      message: '系统提示词 extensions 段写了具体界面件名 PageColumn',
    },
  ])

  expect(
    check(
      'apps/harness-server/config/serve.distribution.json',
      makeDist(
        'Choose the carrier with OmneExtensions categories in session.working-directory and session.workspace-guidance.',
      ),
    ),
  ).toEqual([])

  expect(check('apps/harness-server/config/serve.distribution.json', '{not-json')).toEqual([])
  expect(check('apps/harness-server/config/serve.distribution.json', '{}')).toEqual([])
})
