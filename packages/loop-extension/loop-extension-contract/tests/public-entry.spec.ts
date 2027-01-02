import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/loop-extension-contract')

it('exports the category, the package format, the block and the command protocol', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'COMMAND_OUTPUT_LIMIT_BYTES',
    'COMMAND_PROTOCOL',
    'DECLARATION_PATH',
    'ENABLED_EXTENSIONS_BLOCK',
    'ENABLED_EXTENSIONS_REQUEST',
    'LOOP_EXTENSION_CATEGORY',
    'LOOP_EXTENSION_PACKAGE_LIMITS',
    'MODEL_CALL_NEED',
    'RUN_SETTING',
    'UNUSABLE_EXTENSION',
    'commandRequest',
    'commandTimeoutMs',
    'declarationOf',
    'enabledExtensionsDescriptor',
    'loopExtensionBodyContract',
    'loopExtensionCategoryDisplay',
  ])
})
