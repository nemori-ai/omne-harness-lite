import { describe, expect, it } from 'vitest'
import { REPOSITORY_RULES } from '../src/repository.ts'
import { waitNoShortLimit } from '../src/rules/wait-no-short-limit.ts'

const SPEC = 'apps/sample/tests/sample.spec.ts'
const check = (text: string, path = SPEC) => waitNoShortLimit.check([{ path, text }])

describe('wait-no-short-limit', () => {
  it('runs with the repository rules of lint:rules', () => {
    expect(REPOSITORY_RULES).toContain(waitNoShortLimit)
  })

  it.each([
    "await until(() => frames.length >= 1, 'the first frame', 10_000)",
    'await until(() => listening(port), `port ${port} to listen`, 20000)',
    "await until(\n  async () => (await quick()).status === 404,\n  'new calls to stop',\n  59_999,\n)",
    "await world.until(() => seen, 'the frame', 5_000).catch(() => undefined)",
  ])('rejects a limit below the default of the shared waits: %s', text => {
    const violations = check(text)
    expect(violations).toHaveLength(1)
    expect(violations[0]).toMatchObject({ rule: 'wait-no-short-limit', path: SPEC, line: 1 })
  })

  it('reports the line of each offending call, in a support file of the tests too', () => {
    const text = "const a = 1\nawait until(ready, 'one', 60_000)\nawait until(ready, 'two', 1_000)"
    expect(check(text, 'packages/x/y/tests/support/world.ts').map(item => item.line)).toEqual([3])
  })

  it.each([
    "await until(() => ready, 'the frame')",
    "await until(() => ready, 'the journey', 60_000)",
    "await until(() => ready, 'the journey', JOURNEY_MS)",
    'await until(() => gone(pid), 2_000)',
    "await until(async () => next(), 2, 'supervisor-pipes-deadline')",
    "// await until(() => ready, 'the frame', 10_000)",
  ])('accepts the default, a longer limit and a wait of another shape: %s', text => {
    expect(check(text)).toEqual([])
  })

  it('leaves product sources alone', () => {
    expect(check("await until(ready, 'x', 10)", 'packages/x/y/src/wait.ts')).toEqual([])
  })
})
