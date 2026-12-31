import { describe, expect, it } from 'vitest'
import { commandStandingOf } from '@omne-harness/tool-contract'
import { createShellAuthor } from '@omne-harness/tool-definitions'
import { shellFixture } from './fixtures/shell.ts'
import { failureOf, run, runRaw, value } from './run-author.ts'

const SANDBOX = 'stateless_sandbox'
const HOST = 'host_machine'
const made = () => value(createShellAuthor(shellFixture().config))

const called = (command: string, params: object) =>
  JSON.stringify({ command, intent: 'look', params })

function standing(command: string, params: object, given: readonly string[]) {
  const text = called(command, params)
  const found = commandStandingOf(made().facts.implements, command, [], text, given)
  if (found === 'nowhere') return found
  if (found.gate.kind === 'ungated') throw new Error('Shell has no ungated command')
  return [found.gate.gate.id, ...(found.layers ?? [])].join(' ')
}

describe('which gate a Shell call comes to, and where it runs', () => {
  const terminal = { terminal: { id: 't', generation: 'g' } }
  it.each([
    ['execute', { script: 'ls' }, 'run', 'run', 'host'],
    ['execute', { script: 'ls', ...terminal }, 'run', 'run', 'host'],
    ['execute', { script: 'ls', outside: 'host' }, 'host', 'nowhere', 'host'],
    ['execute', { script: 'ls', outside: 'example.com:443' }, 'network', 'network', 'host'],
    ['execute', { script: 'ls', outside: 'localhost:5432' }, 'network', 'network', 'host'],
    ['create_session', {}, 'run', 'run', 'host'],
    ['close_session', terminal, 'run', 'run', 'host'],
  ] as const)('%s %j', (command, params, both, sandboxOnly, hostOnly) => {
    const on = (gate: string) =>
      gate === 'nowhere' ? gate : `${gate} ${gate === 'host' ? HOST : SANDBOX}`
    expect(standing(command, params, [SANDBOX, HOST])).toBe(on(both))
    expect(standing(command, params, [SANDBOX])).toBe(on(sandboxOnly))
    expect(standing(command, params, [HOST])).toBe(on(hostOnly))
    expect(standing(command, params, [])).toBe('nowhere')
  })

  it('looks under the gate that is free, wherever that is', () => {
    expect(standing('info', {}, [SANDBOX, HOST])).toBe(`read ${SANDBOX}`)
    expect(standing('help', {}, [HOST])).toBe(`read ${HOST}`)
  })
})

describe('what execute takes as outside', () => {
  it.each([
    'Host',
    'example.com',
    'https://example.com',
    '*.example.com:443',
    'me@example.com:443',
  ])('refuses %j before anything starts, and says how to write it', async outside => {
    const fixture = shellFixture()
    const failure = await failureOf(() =>
      runRaw(made(), 'execute', { script: 'ls', outside }, fixture.environment),
    )
    expect(JSON.stringify(failure)).toContain('host:port')
    expect(fixture.starts).toEqual([])
  })

  it('does not go with a terminal, which stands where it was opened', async () => {
    const fixture = shellFixture()
    const opened = await run(made(), 'create_session', {}, fixture.environment)
    const terminal = JSON.parse(opened.slice(opened.indexOf('terminal=') + 9).split('\n')[0]!)
    const params = { script: 'ls', outside: 'host', terminal }
    expect(
      await failureOf(() => runRaw(made(), 'execute', params, fixture.environment)),
    ).toMatchObject({ kind: 'invalid', problems: [{ at: 'outside' }] })
    expect(fixture.executions).toEqual([])
  })

  it('runs with either thing it may say', async () => {
    const fixture = shellFixture()
    for (const outside of ['host', 'example.com:443'])
      await run(made(), 'execute', { script: 'ls', outside }, fixture.environment)
    expect(fixture.starts).toHaveLength(2)
  })
})
