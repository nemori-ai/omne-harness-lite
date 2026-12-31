import { describe, expect, it } from 'vitest'
import { REPOSITORY_RULES } from '../src/repository.ts'
import { tierKeepsItsFile } from '../src/rules/tier-keeps-its-file.ts'

/** Written apart: vitest reads the tag from the text of this file too. */
const MODULE_TAG = ['@module', 'tag'].join('-')
const check = (text: string, path = 'packages/a/b/tests/x.spec.ts') =>
  tierKeepsItsFile.check([{ path, text }])

describe('tier-keeps-its-file', () => {
  it('runs with the repository rules of lint:rules', () => {
    expect(REPOSITORY_RULES).toContain(tierKeepsItsFile)
  })

  it.each([
    ["it.skipIf(mac)('a', () => {})", '快层'],
    ["describe('s', () => {\n  it.runIf(mac)('a', () => {})\n})", '快层'],
    ["describe.skipIf(mac)('s', () => { it('a', run); it('b', run) })", '快层'],
    ["it.skipIf(mac).each(rows)('a %s', () => {})", '快层'],
    ["test.runIf(mac)('a', () => {})\nit.skip('b', () => {})", '快层'],
    ["it.skipIf(mac)('a', () => {})\nit('b', { skip: true }, () => {})", '快层'],
    ["it('a', run)\nit.runIf(mac)('b', { tags: ['slow'] }, run)", '慢层'],
    ["it('a', run)\ndescribe.skipIf(mac)('s', { tags: 'slow' }, () => { it('b', run) })", '慢层'],
    ["it.skipIf(mac)('a', () => {})\nconst tenant = testingTenant('org', 'acc')", '快层'],
    ["it.skipIf(mac)('a', run)\nit.each([1])('b %s', { skip: true }, run)", '快层'],
    ["it.skipIf(mac)('a', run)\nit.todo('b')\nit('c', { todo: true }, run)", '快层'],
    ["suite.skipIf(mac)('s', () => { test('a', run) })", '快层'],
    ["it.skipIf(mac)('a', run)\nit('b', { tags: ['slow', 'other'] }, run)", '快层'],
    [`// ${MODULE_TAG} slow\ndescribe.skipIf(mac)('s', () => { it('a', run) })`, '慢层'],
  ])('reports a file a tier cannot select: %s', (text, tier) => {
    const violations = check(text)
    expect(violations).toHaveLength(1)
    expect(violations[0]).toMatchObject({
      rule: 'tier-keeps-its-file',
      path: 'packages/a/b/tests/x.spec.ts',
    })
    expect(violations[0]?.message).toContain(`在${tier}的用例`)
    expect(violations[0]?.message).toContain('{ skip: 条件 }')
  })

  it('reports each tier on its own, at the first condition of that tier', () => {
    const text = [
      "it.skipIf(mac)('a', run)",
      "it.skipIf(mac)('b', { tags: ['slow'] }, run)",
      "it.skipIf(mac)('c', run)",
    ].join('\n')
    expect(check(text).map(violation => violation.line)).toEqual([1, 2])
  })

  it.each([
    "it.skipIf(mac)('a', run)\nit('b', run)",
    "it('a', { skip: mac }, run)",
    "describe('s', { skip: mac }, () => { it('a', run) })",
    "describe.skipIf(mac)('s', () => { it('a', run) })\ndescribe('t', () => { it('b', run) })",
    "it.skip('a', run)",
    "describe.skipIf(mac)('s', () => { it('a', run) })\ndescribe('made elsewhere', () => conformance())",
    "it('a', run)\nit.runIf(mac)('b', run)\nit('c', { tags: ['slow'] }, run)",
    "it.skipIf(mac)('a', run)\nserverTest('b', () => {})",
    "it.skipIf(mac)('a', run)\nit('b', { tags: ['other'], timeout: 1 }, run)",
    "it.skipIf(mac)('a', run)\ntestServer('b', () => {})",
    "it.skipIf(mac)('a', run)\ntest('b', run)",
    "it.skipIf(mac)('a', run)\ntest.each`x`('b', run)",
    "// it.skipIf(mac)('a', run)\nconst text = 'skipIf'",
  ])('leaves alone a file every tier selects, or that is skipped on purpose: %s', text => {
    expect(check(text)).toEqual([])
  })

  it('reads test files only', () => {
    const text = "it.skipIf(mac)('a', run)"
    expect(check(text, 'packages/a/b/tests/x.test.tsx')).toHaveLength(1)
    expect(check(text, 'packages/a/b/tests/x.spec.mts')).toHaveLength(1)
    expect(check(text, 'packages/a/b/tests/support.ts')).toEqual([])
    expect(check(text, 'packages/a/b/tests/x.spec.json')).toEqual([])
  })
})
