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
    /not allowed: the gate/u,
  ],
  [
    'ran out of time',
    [did('check', ended(0, { ok: false, withdrawn: true }))],
    /within 600 seconds/u,
  ],
  [
    'has no known end',
    [did('check', { kind: 'no-result', reason: 'unknown' })],
    /not known: unknown/u,
  ],
  [
    'was ended by a signal',
    [did('check', ended(0, { data: { exit_code: null, stdout: 'cut', stderr: '' }, text: '' }))],
    /could not be run to its end/u,
  ],
  ['could not be prepared', [did('prepare', ended(7))], /`npm ci` .* exit code 7: ran 3\noh/su],
]
it.each(NOT_CHECKED)('a check that %s tells nothing of the work', (_, acted, reason) => {
  const of = acted[0]!.act.key.endsWith('prepare') ? both : wanted
  expect(goOnWithCheck(of, acted)).toEqual({
    kind: 'ended',
    end: { kind: 'unchecked', reason: expect.stringMatching(reason) as unknown },
    isPrepared: false,
  })
})
