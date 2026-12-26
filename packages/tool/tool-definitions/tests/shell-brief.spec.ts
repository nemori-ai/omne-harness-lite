import type { CommandOutcome } from '@omne-harness/execution-environment-contract'
import { describe, expect, it } from 'vitest'
import { createShellAuthor } from '@omne-harness/tool-definitions'
import { shellFixture } from './fixtures/shell.ts'
import { runRaw, value } from './run-author.ts'

type Exit = Extract<CommandOutcome, { kind: 'completed' }>['exit']
const code = (exit: number): Exit => ({ kind: 'code', code: exit })

/** Runs each of the test programs there is a brief of. */
const SCRIPT = 'npx vitest run; npx jest; pytest; cargo test; node --test'

/** What a command that printed this and ended so gives. */
async function shown(
  printed: string,
  exit: Exit = code(0),
  {
    discarded = 0,
    stderr = '',
    script = SCRIPT,
    shell = '/bin/bash',
  }: Readonly<{ discarded?: number; stderr?: string; script?: string; shell?: string }> = {},
) {
  const fixture = shellFixture(printed)
  const { command } = fixture.environment
  const environment = {
    ...fixture.environment,
    command: {
      ...command,
      start: async (request: Parameters<typeof command.start>[0]) => {
        const started = await command.start(request)
        if (started.kind !== 'done') return started
        const result = started.value.result.then(outcome => {
          if (outcome.kind !== 'completed' || outcome.output.mode !== 'separate') return outcome
          const { output } = outcome
          const stdout = { ...output.stdout, discardedBytes: discarded }
          return { ...outcome, exit, output: { ...output, stdout } }
        })
        const { output } = started.value
        const both = {
          async *[Symbol.asyncIterator]() {
            yield* output
            if (stderr !== '')
              yield {
                stream: 'stderr' as const,
                observedOffset: 0,
                data: new TextEncoder().encode(stderr),
              }
          },
        }
        return { ...started, value: { ...started.value, result, output: both } }
      },
    },
  }
  const config = JSON.parse(
    JSON.stringify(fixture.config).replaceAll('/explicit-shell', shell),
  ) as typeof fixture.config
  const given = await runRaw(value(createShellAuthor(config)), 'execute', { script }, environment)
  return given as { text: string; brief?: string }
}
const briefOf = async (...given: Parameters<typeof shown>) => (await shown(...given)).brief

const vitest = (tests: string) =>
  `\n ✓ tests/a.spec.ts (12 tests) 4ms\n\n Test Files  1 passed (1)\n      Tests  ${tests}\n   Start at  09:00:48\n   Duration  24.84s (transform 6.97s)\n\n`
const jest = (tests: string) =>
  `Test Suites: 1 passed, 1 total\nTests:       ${tests}\nSnapshots:   0 total\nTime:        0.5 s\nRan all test suites.\n`
const cargo = (counts: string, is = 'ok') =>
  `\nrunning 12 tests\ntest result: ${is}. ${counts}; 0 ignored; 0 measured; 0 filtered out; finished in 0.01s\n\n`
const node = (pass: number, fail: number, cancelled = 0, mark = 'ℹ') =>
  [
    `tests ${pass + fail + cancelled}`,
    'suites 1',
    `pass ${pass}`,
    `fail ${fail}`,
    `cancelled ${cancelled}`,
    'skipped 0',
    'todo 0',
    'duration_ms 41.2',
  ]
    .map(line => `${mark} ${line}\n`)
    .join('')

const RUNNERS = {
  vitest: [
    vitest('\u001b[1m\u001b[32m12 passed\u001b[39m\u001b[22m\u001b[90m (12)\u001b[39m'),
    vitest('2 failed | 10 passed | 1 skipped (13)'),
  ],
  jest: [jest('12 passed, 12 total'), jest('2 failed, 1 skipped, 10 passed, 13 total')],
  pytest: [
    '..........\n============ 12 passed, 1 warning in 0.12s ============\n',
    'FAILED test_a.py::test_b\n2 failed, 10 passed in 61.02s (0:01:01)\n',
  ],
  cargo: [cargo('12 passed; 0 failed'), cargo('10 passed; 2 failed', 'FAILED')],
  'node:test': [node(12, 0), node(10, 2, 0, '#')],
} as const

describe.each(Object.entries(RUNNERS))('the tests of %s', (_, [passing, failing]) => {
  it('are told as all passed, or as how many did not', async () => {
    expect(await briefOf(passing)).toBe('12 条都过')
    expect(await briefOf(failing, code(1))).toBe('12 条里 2 条没过')
  })

  it('are not told where the exit says something else', async () => {
    expect(await briefOf(passing, code(1))).toBeUndefined()
    expect(await briefOf(failing)).toBeUndefined()
    expect(await briefOf(passing, { kind: 'signal', signal: 'SIGTERM' } as Exit)).toBeUndefined()
  })

  it('add nothing to what the model reads', async () => {
    const { text, brief } = await shown(passing)
    expect(brief).toBe('12 条都过')
    expect(text).not.toContain('条都过')
  })
})

describe('the tests a command ran', () => {
  const passing = RUNNERS.vitest[0]
  const told = (script: string, shell?: string) =>
    briefOf(passing, code(0), { script, ...(shell === undefined ? {} : { shell }) })

  it.each([
    'vitest run',
    'cd shop && CI=1 pnpm exec vitest run --mode fast tests/a.spec.ts 2>&1 | tail -n 20',
    'pnpm -C shop vitest run | grep -E "Tests|FAIL"',
    './node_modules/.bin/vitest run --reporter=dot > /dev/null; npx -y vitest run | tee out.log',
    'timeout 60 yarn vitest run || true',
  ])('are told of where it runs their program: %s', async script => {
    expect(await told(script)).toBe('12 条都过')
  })

  it.each([
    'cat vitest.log',
    'tail -20 vitest.log',
    'grep vitest vitest.log',
    'vitest run > vitest.log; cat vitest.log',
    'cat vitest.log && vitest run',
    'git log && npx vitest run',
    'pnpm test',
    'pnpm run vitest',
    'npx jest',
    'eval "vitest run"',
    '$RUNNER vitest',
    'vitest run "$(cat vitest.log)"',
    'vitest run | grep -r Tests logs',
    'vitest run | grep 5 old.log',
    'vitest run | grep --regexp=Tests old.log',
    'vitest run | grep -eTests old.log',
    'vitest run | grep -R Tests',
    'vitest run | head -5 vitest.log',
    'constructor',
    '',
  ])('are not where that is not so, or cannot be told: %s', async script => {
    expect(await told(script)).toBeUndefined()
  })

  it('are not told of by a shell this does not read', async () => {
    expect(await told('vitest run', 'C:/Windows/powershell.exe')).toBeUndefined()
  })

  it.each([
    [RUNNERS.jest[0], 'npm exec jest', undefined],
    [RUNNERS.jest[0], 'npx jest', '12 条都过'],
    [RUNNERS.pytest[0], 'uv run pytest -q', '12 条都过'],
    [RUNNERS.pytest[0], 'python3 -m pytest', '12 条都过'],
    [RUNNERS.pytest[0], 'python3 -m http.server', undefined],
    [RUNNERS.cargo[0], 'cargo +nightly test --release', '12 条都过'],
    [RUNNERS.cargo[0], 'cargo build', undefined],
    [RUNNERS['node:test'][0], 'node --import tsx --test', undefined],
    [RUNNERS['node:test'][0], 'node --import=tsx --test a.ts', '12 条都过'],
    [RUNNERS['node:test'][0], 'node print.mjs --test', undefined],
  ])('are those of the program it runs: %j by %s', async (printed, script, brief) => {
    expect(await briefOf(printed, code(0), { script })).toBe(brief)
  })
})

describe('a command', () => {
  it.each([
    ['prints no totals', 'all good\n12 tests passed\n'],
    ['prints something that looks like them', '3 packages in 1.2s\nTests: none\n'],
    ['ran no test', vitest('1 skipped (1)')],
    ['had an error beside its tests', '12 passed, 1 error in 0.12s\n'],
    ['had a test cut short', node(12, 0, 1)],
  ])('that %s has no brief', async (_, printed) => {
    expect(await briefOf(printed)).toBeUndefined()
    expect(await briefOf(printed, code(1))).toBeUndefined()
  })

  it('that ran several says what all came to, and nothing when one failed and the exit hides it', async () => {
    expect(await briefOf(cargo('10 passed; 0 failed') + cargo('2 passed; 0 failed'))).toBe(
      '12 条都过',
    )
    const hidden = cargo('1 passed; 1 failed', 'FAILED') + cargo('2 passed; 0 failed')
    expect(await briefOf(hidden)).toBeUndefined()
  })

  it('that printed more than is shown is told by all it printed', async () => {
    const long = `${'a line of output\n'.repeat(4_000)}${vitest('12 passed (12)')}`
    expect(await briefOf(long)).toBe('12 条都过')
    const early = `${vitest('1 failed (1)')}${long}`
    expect(await briefOf(early)).toBeUndefined()
  })

  it('has no brief when part of its output was lost, or both streams tell of tests', async () => {
    expect(await briefOf(vitest('12 passed (12)'), code(0), { discarded: 9 })).toBeUndefined()
    const stderr = jest('1 passed, 1 total')
    expect(await briefOf('', code(0), { stderr })).toBe('1 条都过')
    expect(await briefOf(vitest('12 passed (12)'), code(0), { stderr })).toBeUndefined()
  })
})
