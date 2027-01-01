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
    ['taken out of the global object', 'const { setTimeout } = globalThis'],
    ['taken out under another name', 'const { setInterval: again } = window as unknown as Timers'],
    ['of another name of the global object', 'const host = globalThis\nhost.setTimeout(look, 20)'],
    [
      'of the global object seen as something else',
      '(globalThis as unknown as Timers).setTimeout(look, 20)',
    ],
    [
      'called outside the function that has the name for itself',
      'const start = (setTimeout: Start) => setTimeout(look, 20)\nsetTimeout(look, 20)',
    ],
    [
      'called where a name of an inner block is gone',
      'if (isQuick) { const setTimeout = quick; setTimeout(look, 1) }\nsetTimeout(look, 20)',
    ],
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
    [
      'a name the function around it gives',
      'const start = (setTimeout: Start) => () => setTimeout(look, 20)',
    ],
    ['names given to each other', 'var a = b\nvar b = a\na.setTimeout(look, 20)'],
    ['what a clock gives', 'const { setTimeout } = clock\nsetTimeout(look, 20)'],
    ['what a caller gives', 'const make = ({ setTimeout }: Clock) => setTimeout(look, 20)'],
    [
      'a function of the file',
      'setTimeout(look, 20)\nfunction setTimeout(run: Run, ms: number) {}',
    ],
  ])('is not seen in %s', (_what, text) => expect(reported(text)).toEqual([]))

  it('is free to the system time source, to tests and what they are given, and to what runs where no time source is', () => {
    for (const at of [
      SYSTEM_SOURCE.path,
      'packages/goal/goal-local/tests/look.spec.ts',
      'packages/goal/goal-local/src/testing/look.ts',
      'packages/goal/goal-local/src/testing.ts',
      'tools/perf-harness/src/run.ts',
      'packages/goal/goal-ui/src/view/goal.tsx',
      'packages/frontend/ui-kit/src/live/again.ts',
      'apps/desktop/src/main/window.ts',
      'apps/cli/src/mcp-command.ts',
    ])
      expect(reported('setTimeout(look, 20)', {}, at), at).toEqual([])
  })
})

it('says what to use instead, where the list is, and who may be added to it', () => {
  const [found] = reported('setTimeout(look, 20)', {}, 'apps/harness-server/src/rows/a/index.ts')
  for (const said of ['TimeSource', 'after', 'waitUntil', BASELINE, '子进程'])
    expect(found?.message).toContain(said)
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
