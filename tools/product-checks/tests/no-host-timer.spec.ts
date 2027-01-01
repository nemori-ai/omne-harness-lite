import { describe, expect, it } from 'vitest'
import { REPOSITORY_RULES } from '../src/repository.ts'
import { createNoHostTimer, noHostTimer } from '../src/rules/no-host-timer.ts'

const path = 'packages/goal/goal-local/src/look.ts'
const BASELINE = 'tools/product-checks/src/rules/no-host-timer.baseline.ts'
const SYSTEM_SOURCE = { path: 'packages/assembly/time-source/src/system.ts', text: '' }
const reported = (text: string, known: Readonly<Record<string, number>> = {}, at = path) =>
  createNoHostTimer(known).check([SYSTEM_SOURCE, { path: at, text }])

it('runs over the repository', () => expect(REPOSITORY_RULES).toContain(noHostTimer))

describe('a timer of the host', () => {
  it.each([
    ['called', 'setTimeout(look, 20)'],
    ['repeated', 'const rounds = setInterval(look, 20)'],
    ['of the global object', 'globalThis.setTimeout(look, 20)'],
    ['of the global object by a string', "window['setInterval'](look, 20)"],
    ['handed on', 'createLook({ schedule: setTimeout })'],
    ['handed on under its own name', 'createLook({ setTimeout })'],
    ['the default of an input', 'const make = ({ schedule = setTimeout }) => schedule'],
    [
      'imported under another name',
      "import { setTimeout as pause } from 'node:timers/promises'\nawait pause(20)",
    ],
    ['imported as a module', "import * as timers from 'node:timers'\ntimers.setTimeout(look, 20)"],
    ['of a signal', 'await ask(AbortSignal.timeout(20))'],
  ])('is reported where it is %s', (_how, text) => {
    const line = text.split('\n').length
    expect(reported(text)).toEqual([expect.objectContaining({ rule: 'no-host-timer', path, line })])
  })

  it.each([
    ['a wait of the time source', 'const cancel = time.after(20, look)'],
    ['a member of a clock', 'clock.setTimeout(look, 20)'],
    ['its type', 'let timer: ReturnType<typeof setTimeout> | undefined'],
    ['a name of the file itself', 'function start(setTimeout: Start) { setTimeout(look, 20) }'],
    [
      'the same name from elsewhere',
      "import { setTimeout } from './clock.ts'\nsetTimeout(look, 20)",
    ],
    ['words in a text or a comment', "const example = 'setTimeout(look, 20)' // setInterval(look)"],
    ['taking one down', 'clearTimeout(timer)'],
  ])('is not seen in %s', (_what, text) => expect(reported(text)).toEqual([]))

  it('is free to the system time source, to tests and to what tests are given', () => {
    for (const at of [
      SYSTEM_SOURCE.path,
      'packages/goal/goal-local/tests/look.spec.ts',
      'packages/goal/goal-local/src/testing/look.ts',
      'packages/goal/goal-local/src/testing.ts',
      'tools/perf-harness/src/run.ts',
    ])
      expect(reported('setTimeout(look, 20)', {}, at), at).toEqual([])
  })
})

describe('the list of those there are', () => {
  const two = 'setTimeout(look, 20)\nsetTimeout(look, 30)\n'

  it('lets as many stand as it says, and no more', () => {
    expect(reported(two, { [path]: 2 })).toEqual([])
    expect(reported(two, { [path]: 1 })).toEqual([expect.objectContaining({ path, line: 2 })])
  })

  it('is to be tightened once some are gone, and the entry taken out with the last one or with the file', () => {
    const tighten = (text: string, known: Readonly<Record<string, number>>, says: string) =>
      expect(reported(text, known)).toEqual([
        expect.objectContaining({ path: BASELINE, message: expect.stringContaining(says) }),
      ])
    tighten(two, { [path]: 3 }, '只剩 2 处')
    tighten('time.after(20, look)\n', { [path]: 1 }, `${path} 不再起`)
    tighten('', { 'packages/goal/gone/src/look.ts': 1 }, 'packages/goal/gone/src/look.ts 不再起')
  })

  it('is not asked of a tree without the system time source, which is another repository', () => {
    const rule = createNoHostTimer({ 'packages/goal/gone/src/look.ts': 1 })
    expect(rule.check([{ path, text: '' }])).toEqual([])
    expect(rule.check([{ path, text: 'setTimeout(look, 20)' }])).toHaveLength(1)
  })
})
