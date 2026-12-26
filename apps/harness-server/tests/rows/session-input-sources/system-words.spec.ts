import { sessionWorkPrincipalsKey } from '@omne-harness/session-cordis-contract/cordis'
import {
  inputSourceName,
  sourceRequestIdentities,
  type RoutedInput,
  type SessionFailure,
  type SessionId,
} from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import {
  systemWordDepsOf,
  systemWords,
  type SystemWord,
  type SystemWordDeps,
} from '../../../src/rows/session-input-sources/system-words.ts'
import { fixtureTenant } from '../../entry/support.ts'

const tenant = fixtureTenant('a')
const session = 's-1' as SessionId
const SOURCE = inputSourceName('browser.notice')
const word = (wakes: boolean): SystemWord => ({
  scope: 'scope-1',
  name: 'notice-1',
  source: SOURCE,
  wakes,
  input: input => ({ kind: 'ordinary', input }) as Extract<RoutedInput, { kind: 'ordinary' }>,
})
const { accept: OPERATION } = sourceRequestIdentities({
  tenant,
  source: SOURCE,
  request: 'notice-1',
  session,
})
type Answer = Readonly<{ ok: unknown }> | Readonly<{ failure: SessionFailure }>
const failed = (failure: object): Answer => ({ failure: failure as SessionFailure })

function world(running: string | null | undefined, answer: Answer = { ok: {} }) {
  const sent: (readonly string[])[] = []
  const deps: SystemWordDeps = {
    owners: () =>
      ({ lookup: async () => ({ kind: 'bound', tenant, session, generation: '1' }) }) as never,
    running: async () => running,
    accept: async ({ operation }) => (sent.push(['accept', operation]), answer),
    interrupt: async ({ operation, run }) => (sent.push([run, operation]), answer),
  }
  return { words: systemWords(deps), sent }
}

describe('a word of the system to the session of a scope', () => {
  it('that wakes is accepted, whatever the session does', async () => {
    const { words, sent } = world(undefined)
    expect(await words.tell(tenant, word(true))).toBe('woken')
    expect(sent).toEqual([['accept', OPERATION]])
  })

  it('that does not wake goes into the Run at work, and finds a session at rest idle', async () => {
    const { words, sent } = world('run-1')
    expect(await words.tell(tenant, word(false))).toBe('interrupted')
    expect(sent).toEqual([['run-1', OPERATION]])
    const resting = world(null)
    expect(await resting.words.tell(tenant, word(false))).toBe('idle')
    expect(resting.sent).toEqual([])
  })

  it.each<[string, SessionFailure['kind'], string]>([
    ['the Run ended since it was read', 'terminal', 'idle'],
    ['the word was taken before and its answer was lost', 'conflict', 'interrupted'],
    ['the session cannot answer', 'unavailable', 'not-told'],
  ])('that does not wake, while %s', async (_why, kind, heard) => {
    const { words } = world('run-1', failed({ kind }))
    expect(await words.tell(tenant, word(false))).toBe(heard)
  })

  it('is not told while the session cannot be read', async () => {
    expect(await world(undefined).words.tell(tenant, word(false))).toBe('not-told')
  })
})

describe('the Run a word names', () => {
  const at = async (work: object) => {
    const service = { work: { readWork: async () => ({ ok: work }) } }
    const principals = { forSession: async () => ({ ok: 'coordinator' }) }
    const scope = {
      get: (key: unknown) => (key === sessionWorkPrincipalsKey ? principals : service),
    }
    const ctx = Object.assign(scope, { root: scope, intercept: () => scope })
    return systemWordDepsOf(ctx as never, 'system').running({
      tenant,
      session,
    })
  }
  const TERMINAL = { kind: 'terminal', terminal: { run: 'run-1' } }

  it('is the one at work, or the last one while its work waits to go on', async () => {
    expect(await at({ run: { kind: 'active', run: 'run-2' } })).toBe('run-2')
    expect(await at({ run: TERMINAL })).toBeNull()
    expect(await at({ run: TERMINAL, goingOn: { runs: ['run-0', 'run-1'] } })).toBe('run-1')
  })
})
