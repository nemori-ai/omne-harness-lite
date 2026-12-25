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
    const plugin = file('packages/schedule/x/src/cordis.ts', "officialPlugin({ name: 'schedule' })")
    expect(officialPluginNamedOnce.check([plugin, named])).toHaveLength(1)
  })
})
