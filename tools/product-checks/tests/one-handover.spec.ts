import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { collectRepositorySources, REPOSITORY_RULES } from '../src/repository.ts'
import { oneHandover } from '../src/rules/one-handover.ts'

const check = (path: string, text: string) => oneHandover.check([{ path, text }])
const TABLE =
  "const a = { holder: 'agent', locked: false }\nconst b = { holder: 'person', token: null }"
const MOVES = 'const next = { ...state.hold, locked: true }'

test.each([
  ['packages/computer/computer/src/sides.ts', TABLE, [1, 2]],
  ['packages/execution/browser/src/tab.ts', TABLE, [1, 2]],
  ['packages/execution/browser-host-local/src/pages.ts', MOVES, [1]],
  ['packages/computer/computer/src/sides.ts', "f({ ...held, holder: 'agent' })", [1]],
  ['packages/computer/computer/src/sides.ts', 'f({ ...AGENT_HOLD, locked: hold.locked })', [1]],
])('a rule of its own in %s is reported', (path, text, lines) => {
  expect(check(path, text)).toMatchObject(lines.map(line => ({ rule: 'one-handover', path, line })))
})

test.each([
  ['the one there is', 'packages/common/handover/src/handover.ts', TABLE],
  ['what a client is told', 'packages/execution/browser-access/src/views.ts', TABLE],
  ['what a page shows', 'packages/computer/computer-ui/src/model/windows.ts', TABLE],
  ['a test', 'packages/computer/computer/tests/person.spec.ts', TABLE],
  ['a stand-in for tests', 'packages/computer/computer/src/testing.ts', TABLE],
  ['another domain', 'packages/session/session/src/x.ts', TABLE],
  [
    'a type',
    'packages/computer/computer/src/x.ts',
    "type A = { holder: 'agent' } | { holder: 'person' }",
  ],
  [
    'what it begins with',
    'packages/execution/browser/src/x.ts',
    "const b = { holder: 'person', locked: false }",
  ],
  [
    'a lock of something else',
    'packages/computer/computer/src/x.ts',
    'const v = { ...view, locked: true }',
  ],
])('%s is not', (_, path, text) => {
  expect(check(path, text)).toEqual([])
})

test('the repository has one today', () => {
  const sources = collectRepositorySources(fileURLToPath(new URL('../../../', import.meta.url)))
  expect(sources.some(({ path }) => path === 'packages/computer/computer/src/sides.ts')).toBe(true)
  expect(REPOSITORY_RULES).toContain(oneHandover)
  expect(oneHandover.check(sources)).toEqual([])
}, 60_000)
