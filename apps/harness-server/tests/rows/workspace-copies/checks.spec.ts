import type { MemberActed, MemberActEnd } from '@omne-harness/agent-contract'
import { expect, it } from 'vitest'
import { goOnWithCheck } from '../../../src/rows/workspace-copies/checks.ts'

const wanted = {
  id: 'run-1',
  directory: '/copies/fee',
  prepare: null,
  command: 'npm test',
  timeoutMs: 600_000,
}
const both = { ...wanted, prepare: 'npm ci' }
const ended = (code: number, more: object = {}): MemberActEnd => ({
  kind: 'ran',
  ok: true,
  text: `done process=1\ncompleted exit={"kind":"code","code":${String(code)}} duration_ms=5\n`,
  data: { exit_code: code, stdout: 'ran 3\n', stderr: 'oh\n' } as never,
  brief: null,
  ...more,
})
const did = (key: string, end: MemberActEnd): MemberActed => ({
  act: { key: `run-1/${key}`, use: 'run', tool: 'Shell', arguments: null as never },
  end,
})

it('runs the check in the copy, with its time limit', () => {
  expect(goOnWithCheck(wanted, [])).toMatchObject({
    kind: 'act',
    act: {
      key: 'run-1/check',
      use: 'run',
      tool: 'Shell',
      arguments: { command: 'execute', params: { script: 'npm test', cwd: '/copies/fee' } },
      withinMs: 600_000,
    },
  })
})

it('prepares the copy first where that is wanted, and says so with whatever came of the check', () => {
  const first = goOnWithCheck(both, [])
  expect(first).toMatchObject({
    act: { key: 'run-1/prepare', arguments: { params: { script: 'npm ci' } } },
  })
  const prepared = did('prepare', ended(0))
  expect(goOnWithCheck(both, [prepared])).toMatchObject({ act: { key: 'run-1/check' } })
  expect(goOnWithCheck(both, [prepared, did('check', ended(0))])).toEqual({
    kind: 'ended',
    end: { kind: 'passed' },
    isPrepared: true,
  })
})

it('a check that ended with another code did not pass, with its short result and the end of what it printed', () => {
  expect(goOnWithCheck(wanted, [did('check', ended(1, { brief: '2 of 3 passed' }))])).toEqual({
    kind: 'ended',
    end: { kind: 'failed', brief: '2 of 3 passed', said: 'ran 3\noh' },
    isPrepared: false,
  })
  const text = [
    'done process={"id":"6f96"} output_mode=separate stop=not-requested',
    'completed exit={"kind":"code","code":1} duration_ms=16\nresidue=none',
    'stdout observed_bytes=27 facility_discarded_bytes=0',
    'stdout facility_gaps=none discarded_observed_bytes=0\n甲 过\n4 条里 1 条没过\n\n',
  ].join('\n')
  expect(goOnWithCheck(wanted, [did('check', ended(1, { data: null, text }))])).toMatchObject({
    end: { kind: 'failed', brief: '4 条里 1 条没过', said: '甲 过\n4 条里 1 条没过' },
  })
  const [head] = text.split('stdout')
  expect(goOnWithCheck(wanted, [did('check', ended(1, { data: null, text: head }))])).toMatchObject(
    {
      end: { kind: 'failed', brief: null, said: null },
    },
  )
  const long = ended(1, {
    data: null,
    text: `${ended(1).kind === 'ran' ? 'completed exit={"kind":"code","code":1}' : ''}\n${'x'.repeat(9_000)}`,
  })
  const told = goOnWithCheck(wanted, [did('check', long)])
  expect(told).toMatchObject({ end: { kind: 'failed' } })
  expect(JSON.stringify(told).length).toBeLessThan(4_200)
})

const NOT_CHECKED: readonly (readonly [string, readonly MemberActed[], RegExp])[] = [
  [
    'was not allowed',
    [did('check', { kind: 'denied', reason: 'the gate' })],
    /^not-allowed: the gate$/u,
  ],
  [
    'ran out of time',
    [did('check', ended(0, { ok: false, withdrawn: true }))],
    /^timed-out: 600$/u,
  ],
  [
    'has no known end',
    [did('check', { kind: 'no-result', reason: 'unknown' })],
    /^end-not-known: unknown$/u,
  ],
  [
    'was ended by a signal',
    [did('check', ended(0, { data: { exit_code: null, stdout: 'cut', stderr: '' }, text: '' }))],
    /^not-run-to-its-end: cut$/u,
  ],
  ['could not be prepared', [did('prepare', ended(7))], /^prepare-exit: 7: ran 3\noh$/u],
]
it.each(NOT_CHECKED)('a check that %s tells nothing of the work', (_, acted, reason) => {
  const of = acted[0]!.act.key.endsWith('prepare') ? both : wanted
  expect(goOnWithCheck(of, acted)).toEqual({
    kind: 'ended',
    end: { kind: 'unchecked', reason: expect.stringMatching(reason) as unknown },
    isPrepared: false,
  })
})

it.each([
  [['✔ a', '✖ b', 'ℹ tests 7', 'ℹ fail 6', "  code: 'ERR',", '  operator: 6', '}'], 'ℹ fail 6'],
  [['Tests  2 failed | 376 passed (380)', 'Duration  1.2s'], 'Tests  2 failed | 376 passed (380)'],
  [['=== 1 failed, 3 passed in 0.12s ==='], '=== 1 failed, 3 passed in 0.12s ==='],
  [['Found 3 errors in 2 files.', ''], 'Found 3 errors in 2 files.'],
  [['0 failed', 'coverage is too low', '})'], 'coverage is too low'],
  [['{', '}'], null],
])('the short result of %j is a line that says something', (lines, brief) => {
  const data = { exit_code: 1, stdout: lines.join('\n'), stderr: '' }
  expect(goOnWithCheck(wanted, [did('check', ended(1, { data }))])).toMatchObject({
    end: { kind: 'failed', brief },
  })
})
